import WebSocket from 'ws'
import { weatherCityRepository, type WeatherCityWithTradingLogs } from '@/database/repositories/weather-city-repository'
import { REPORT_WINDOW_BY_ICAO } from '@/services/market-data/report-window-config'
import {
  reportWindowCaptureRepository,
  type PendingReportWindowCaptureEvent,
  type ReportWindowCaptureSessionRow,
} from '@/database/repositories/report-window-capture-repository'
import type { City } from '@/app/weatherlist/types'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CLOB_MARKET_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'
const DISCOVERY_INTERVAL_MS = Number(process.env.REPORT_WINDOW_CAPTURE_DISCOVERY_INTERVAL_MS ?? 2 * 60_000)
const FLUSH_INTERVAL_MS = Number(process.env.REPORT_WINDOW_CAPTURE_FLUSH_INTERVAL_MS ?? 1_000)
const MAX_EVENTS_PER_SESSION = Number(process.env.REPORT_WINDOW_CAPTURE_MAX_EVENTS_PER_SESSION ?? 5_000)
const RETENTION_DAYS = Number(process.env.REPORT_WINDOW_CAPTURE_RETENTION_DAYS ?? 30)
const MIN_NO_PRICE = Number(process.env.REPORT_WINDOW_CAPTURE_MIN_NO_PRICE ?? 0.8)
const MAX_NO_PRICE = Number(process.env.REPORT_WINDOW_CAPTURE_MAX_NO_PRICE ?? 0.9995)
const CAPTURE_BEFORE_REPORT_MS = 5 * 60_000
const CAPTURE_AFTER_REPORT_MS = 5 * 60_000

type GammaMarket = {
  id?: string
  question?: string
  groupItemTitle?: string
  outcomes?: string | unknown[]
  clobTokenIds?: string | unknown[]
  active?: boolean
  closed?: boolean
  archived?: boolean
  acceptingOrders?: boolean
}

type GammaEvent = { id?: string; slug?: string; title?: string; markets?: GammaMarket[] }
type CaptureLine = {
  city: City
  cityId: number
  eventSlug: string
  eventTitle: string
  bucketLabel: string
  noAssetId: string
}
type Quote = { bestBid: number | null; bestAsk: number | null }
type CaptureWindow = { key: string; startsAt: Date; endsAt: Date }
export type ReportWindowCaptureFeedStatus = {
  connected: boolean
  subscribedAssetCount: number
  trackedBucketCount: number
  liveSessionCount: number
  pendingEventCount: number
  recordedEventCount: number
  droppedEventCount: number
  lastMessageAt: string | null
  lastOpenAt: string | null
  lastError: string | null
  reconnectCount: number
}

function mapCity(row: WeatherCityWithTradingLogs): City {
  return {
    id: row.legacy_id ?? row.id,
    dbId: row.id,
    nameEn: row.name_en,
    nameCn: row.name_cn,
    country: row.country,
    countryEn: row.country_en,
    timezone: row.timezone,
    utcOffset: row.utc_offset ?? '',
    airportName: row.airport_name ?? undefined,
    airportCode: row.airport_code ?? undefined,
  }
}

function parseNumber(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function parseArray(value: unknown) {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function localDateSlug(city: City, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: city.timezone, month: 'long', day: 'numeric', year: 'numeric' }).formatToParts(date)
  const month = parts.find((part) => part.type === 'month')?.value.toLowerCase()
  const day = parts.find((part) => part.type === 'day')?.value
  const year = parts.find((part) => part.type === 'year')?.value
  return month && day && year ? `${month}-${day}-${year}` : ''
}

function eventSlug(city: City) {
  return `highest-temperature-in-${city.nameEn.toLowerCase().replace(/\s+/g, '-')}-on-${localDateSlug(city)}`
}

function bucketLabel(market: GammaMarket) {
  return (market.groupItemTitle || market.question || '')
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}(?:,\s*\d{4})?$/i, '')
}

function lineForMarket(market: GammaMarket, input: Omit<CaptureLine, 'bucketLabel' | 'noAssetId'>): CaptureLine | null {
  if (!market.id || !market.active || market.closed || market.archived || market.acceptingOrders === false) return null
  const outcomes = parseArray(market.outcomes).map((value) => String(value).toLowerCase())
  const tokens = parseArray(market.clobTokenIds).map(String)
  const noIndex = outcomes.findIndex((outcome) => outcome === 'no')
  const noAssetId = tokens[noIndex]
  const label = bucketLabel(market)
  if (noIndex < 0 || !noAssetId || !label) return null
  return { ...input, bucketLabel: label, noAssetId }
}

function bestPrice(levels: unknown, side: 'bid' | 'ask') {
  if (!Array.isArray(levels)) return null
  const values = levels
    .map((level) => level && typeof level === 'object' ? parseNumber((level as Record<string, unknown>).price) : null)
    .filter((value): value is number => value != null)
  if (!values.length) return null
  return side === 'bid' ? Math.max(...values) : Math.min(...values)
}

function eventTimestamp(value: unknown) {
  const timestamp = parseNumber(value)
  if (timestamp == null) return null
  return new Date(timestamp < 10_000_000_000 ? timestamp * 1_000 : timestamp).toISOString()
}

function captureWindow(city: City, date: Date): CaptureWindow | null {
  const airportCode = city.airportCode?.toUpperCase()
  const rule = airportCode ? REPORT_WINDOW_BY_ICAO[airportCode] : null
  if (!airportCode || !rule) return null
  for (const hourOffset of [-1, 0, 1]) {
    for (const reportMinute of rule.reportMinutes) {
      const reportAt = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours() + hourOffset, reportMinute))
      const delta = date.getTime() - reportAt.getTime()
      if (delta >= -CAPTURE_BEFORE_REPORT_MS && delta <= CAPTURE_AFTER_REPORT_MS) {
        return {
          key: `${airportCode}:${reportAt.toISOString()}`,
          startsAt: new Date(reportAt.getTime() - CAPTURE_BEFORE_REPORT_MS),
          endsAt: new Date(reportAt.getTime() + CAPTURE_AFTER_REPORT_MS),
        }
      }
    }
  }
  return null
}

function isQualifiedQuote(quote: Quote) {
  return quote.bestBid != null && quote.bestAsk != null && quote.bestBid > MIN_NO_PRICE && quote.bestBid < MAX_NO_PRICE && quote.bestAsk > MIN_NO_PRICE && quote.bestAsk < MAX_NO_PRICE
}

export class ReportWindowCaptureWorker {
  private linesByAsset = new Map<string, CaptureLine>()
  private quotes = new Map<string, Quote>()
  private sessions = new Map<string, ReportWindowCaptureSessionRow>()
  private pendingEvents: PendingReportWindowCaptureEvent[] = []
  private ws: WebSocket | null = null
  private stopped = true
  private discoveryTimer: ReturnType<typeof setTimeout> | null = null
  private flushTimer: ReturnType<typeof setInterval> | null = null
  private sweepTimer: ReturnType<typeof setInterval> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private assetKey = ''
  private lastPruneDate = ''
  private status: ReportWindowCaptureFeedStatus = {
    connected: false,
    subscribedAssetCount: 0,
    trackedBucketCount: 0,
    liveSessionCount: 0,
    pendingEventCount: 0,
    recordedEventCount: 0,
    droppedEventCount: 0,
    lastMessageAt: null,
    lastOpenAt: null,
    lastError: null,
    reconnectCount: 0,
  }

  constructor(
    private readonly onStatus: (status: ReportWindowCaptureFeedStatus) => void,
    private readonly onError: (error: string | null) => void,
  ) {}

  async start() {
    this.stopped = false
    await this.discover()
    this.scheduleDiscovery()
    this.flushTimer = setInterval(() => this.flush(), FLUSH_INTERVAL_MS)
    this.sweepTimer = setInterval(() => this.sweep(), 1_000)
    this.prune()
  }

  stop() {
    this.stopped = true
    if (this.discoveryTimer) clearTimeout(this.discoveryTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.flushTimer) clearInterval(this.flushTimer)
    if (this.sweepTimer) clearInterval(this.sweepTimer)
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.discoveryTimer = null
    this.reconnectTimer = null
    this.flushTimer = null
    this.sweepTimer = null
    this.heartbeatTimer = null
    this.ws?.close()
    this.ws = null
    this.flush()
    reportWindowCaptureRepository.closeExpiredSessions(new Date().toISOString())
    this.sessions.clear()
    this.status.connected = false
    this.status.liveSessionCount = 0
    this.publishStatus()
  }

  private scheduleDiscovery() {
    if (this.stopped) return
    this.discoveryTimer = setTimeout(() => {
      void this.discover().finally(() => this.scheduleDiscovery())
    }, DISCOVERY_INTERVAL_MS)
  }

  private async discover() {
    const lines: CaptureLine[] = []
    const cities = weatherCityRepository.listActive().map(mapCity)
    for (let index = 0; index < cities.length; index += 8) {
      const rows = await Promise.all(cities.slice(index, index + 8).map(async (city) => {
        const slug = eventSlug(city)
        if (!slug) return [] as CaptureLine[]
        try {
          const response = await fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, { cache: 'no-store', headers: { 'User-Agent': 'poly-lite-report-window-capture/1.0' } })
          if (!response.ok) return [] as CaptureLine[]
          const event = ((await response.json()) as GammaEvent[])[0]
          if (!event?.id) return [] as CaptureLine[]
          const base = { city, cityId: city.dbId ?? city.id, eventSlug: slug, eventTitle: event.title ?? slug }
          return (event.markets ?? []).map((market) => lineForMarket(market, base)).filter((line): line is CaptureLine => line != null)
        } catch (error) {
          this.onError(`盘口录制市场发现失败 ${city.nameEn}: ${error instanceof Error ? error.message : String(error)}`)
          return [] as CaptureLine[]
        }
      }))
      lines.push(...rows.flat())
    }
    this.linesByAsset = new Map(lines.map((line) => [line.noAssetId, line]))
    const assetIds = Array.from(this.linesByAsset.keys()).sort()
    const nextKey = assetIds.join(',')
    this.status.trackedBucketCount = lines.length
    if (assetIds.length && nextKey !== this.assetKey) {
      this.assetKey = nextKey
      this.connect(assetIds)
    }
    this.publishStatus()
  }

  private connect(assetIds: string[]) {
    this.ws?.close()
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    const socket = new WebSocket(CLOB_MARKET_WS)
    this.ws = socket
    this.status.connected = false
    this.status.subscribedAssetCount = assetIds.length
    this.publishStatus()
    socket.on('open', () => {
      if (this.ws !== socket || this.stopped) return
      this.status.connected = true
      this.status.lastOpenAt = new Date().toISOString()
      this.status.lastError = null
      this.onError(null)
      socket.send(JSON.stringify({ assets_ids: assetIds, type: 'market', custom_feature_enabled: true }))
      this.heartbeatTimer = setInterval(() => {
        // ws exposes the numeric ready state in this project's type version; 1 means OPEN.
        if (this.ws === socket && (socket as unknown as { readyState: number }).readyState === 1) socket.send('PING')
      }, 10_000)
      this.publishStatus()
    })
    socket.on('message', (data) => {
      if (this.ws !== socket || this.stopped) return
      this.status.lastMessageAt = new Date().toISOString()
      this.handleMessage(data.toString())
      this.publishStatus()
    })
    socket.on('error', (error) => {
      if (this.ws !== socket || this.stopped) return
      const message = `盘口录制 Polymarket WS error: ${error.message}`
      this.status.lastError = message
      this.onError(message)
      this.publishStatus()
    })
    socket.on('close', (code, reason) => {
      if (this.ws !== socket || this.stopped) return
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
      this.status.connected = false
      this.status.reconnectCount += 1
      const message = reason.toString() || `盘口录制 Polymarket WS closed (${code})`
      this.status.lastError = code === 1000 ? null : message
      if (code !== 1000) this.onError(message)
      this.publishStatus()
      this.reconnectTimer = setTimeout(() => this.connect(Array.from(this.linesByAsset.keys())), 5_000)
    })
  }

  private handleMessage(raw: string) {
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return }
    for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      const type = String(record.event_type || record.type || '')
      if (type === 'book') {
        const assetId = String(record.asset_id || '')
        const quote = this.quote(assetId)
        const bid = bestPrice(record.bids, 'bid')
        const ask = bestPrice(record.asks, 'ask')
        if (bid != null) quote.bestBid = bid
        if (ask != null) quote.bestAsk = ask
        this.openSessionIfQualified(assetId)
      } else if (type === 'price_change') {
        for (const value of Array.isArray(record.price_changes) ? record.price_changes : []) {
          if (!value || typeof value !== 'object') continue
          const change = value as Record<string, unknown>
          const assetId = String(change.asset_id || '')
          const quote = this.quote(assetId)
          const bid = parseNumber(change.best_bid)
          const ask = parseNumber(change.best_ask)
          if (bid != null) quote.bestBid = bid
          if (ask != null) quote.bestAsk = ask
          this.openSessionIfQualified(assetId)
        }
      } else if (type === 'best_bid_ask') {
        const assetId = String(record.asset_id || '')
        const quote = this.quote(assetId)
        const bid = parseNumber(record.best_bid)
        const ask = parseNumber(record.best_ask)
        if (bid != null) quote.bestBid = bid
        if (ask != null) quote.bestAsk = ask
        this.openSessionIfQualified(assetId)
      } else if (type === 'last_trade_price') {
        this.recordTrade(record, JSON.stringify(record))
      }
    }
  }

  private quote(assetId: string) {
    const quote = this.quotes.get(assetId) ?? { bestBid: null, bestAsk: null }
    if (assetId) this.quotes.set(assetId, quote)
    return quote
  }

  private openSessionIfQualified(assetId: string) {
    const line = this.linesByAsset.get(assetId)
    if (!line) return
    const now = new Date()
    const window = captureWindow(line.city, now)
    const quote = this.quotes.get(assetId)
    if (!window || !quote || !isQualifiedQuote(quote)) return
    const key = `${assetId}:${window.key}`
    if (this.sessions.has(key)) return
    const session = reportWindowCaptureRepository.openSession({
      city_id: line.cityId,
      city_name: line.city.nameEn,
      airport_code: line.city.airportCode?.toUpperCase() ?? null,
      event_slug: line.eventSlug,
      event_title: line.eventTitle,
      bucket_label: line.bucketLabel,
      no_asset_id: line.noAssetId,
      window_key: window.key,
      window_starts_at: window.startsAt.toISOString(),
      window_ends_at: window.endsAt.toISOString(),
      trigger_bid: quote.bestBid!,
      trigger_ask: quote.bestAsk!,
      trigger_at: now.toISOString(),
      started_at: now.toISOString(),
    })
    this.sessions.set(key, session)
    this.status.liveSessionCount = this.sessions.size
  }

  private recordTrade(record: Record<string, unknown>, raw: string) {
    const assetId = String(record.asset_id || '')
    const line = this.linesByAsset.get(assetId)
    if (!line) return
    const window = captureWindow(line.city, new Date())
    if (!window) return
    const session = this.sessions.get(`${assetId}:${window.key}`)
    const price = parseNumber(record.price)
    const size = parseNumber(record.size)
    if (!session || price == null || size == null || size <= 0) return
    const quote = this.quotes.get(assetId)
    this.pendingEvents.push({
      session_id: session.id,
      event_type: 'last_trade_price',
      asset_id: assetId,
      trade_side: typeof record.side === 'string' ? record.side : null,
      price,
      size,
      no_best_bid: quote?.bestBid ?? null,
      no_best_ask: quote?.bestAsk ?? null,
      event_timestamp: eventTimestamp(record.timestamp),
      received_at: new Date().toISOString(),
      raw_json: raw,
    })
    this.status.pendingEventCount = this.pendingEvents.length
    if (this.pendingEvents.length >= 100) this.flush()
  }

  private flush() {
    const batch = this.pendingEvents.splice(0)
    this.status.pendingEventCount = 0
    if (!batch.length) return
    try {
      const result = reportWindowCaptureRepository.insertEvents(batch, MAX_EVENTS_PER_SESSION)
      this.status.recordedEventCount += result.inserted
      this.status.droppedEventCount += result.dropped
    } catch (error) {
      this.onError(`盘口录制写库失败: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.publishStatus()
  }

  private sweep() {
    const now = new Date()
    reportWindowCaptureRepository.closeExpiredSessions(now.toISOString())
    for (const [key, session] of Array.from(this.sessions.entries())) {
      if (new Date(session.window_ends_at).getTime() <= now.getTime()) this.sessions.delete(key)
    }
    this.status.liveSessionCount = this.sessions.size
    this.prune()
    this.publishStatus()
  }

  private prune() {
    const dateKey = new Date().toISOString().slice(0, 10)
    if (dateKey === this.lastPruneDate) return
    this.lastPruneDate = dateKey
    const cutoff = new Date(Date.now() - Math.max(1, RETENTION_DAYS) * 24 * 60 * 60_000).toISOString()
    reportWindowCaptureRepository.pruneOlderThan(cutoff)
  }

  private publishStatus() { this.onStatus({ ...this.status }) }
}
