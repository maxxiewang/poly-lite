import WebSocket from 'ws'
import { weatherCityRepository, type WeatherCityWithTradingLogs } from '@/database/repositories/weather-city-repository'
import { REPORT_WINDOW_BY_ICAO } from '@/services/market-data/report-window-config'
import {
  reportWindowCaptureRepository,
  type PendingReportWindowCaptureEvent,
  type ReportWindowCaptureSessionRow,
} from '@/database/repositories/report-window-capture-repository'
import {
  executeReportWindowTradeFollow,
  isReportWindowTradeFollowCandidate,
} from '@/services/report-window-capture/report-window-trade-follow-executor'
import type { City } from '@/app/weatherlist/types'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CLOB_MARKET_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'
const DISCOVERY_INTERVAL_MS = Number(process.env.REPORT_WINDOW_CAPTURE_DISCOVERY_INTERVAL_MS ?? 2 * 60_000)
const FLUSH_INTERVAL_MS = Number(process.env.REPORT_WINDOW_CAPTURE_FLUSH_INTERVAL_MS ?? 1_000)
const MAX_EVENTS_PER_SESSION = Number(process.env.REPORT_WINDOW_CAPTURE_MAX_EVENTS_PER_SESSION ?? 5_000)
const RETENTION_DAYS = Number(process.env.REPORT_WINDOW_CAPTURE_RETENTION_DAYS ?? 30)
const MIN_NO_PRICE = Number(process.env.REPORT_WINDOW_CAPTURE_MIN_NO_PRICE ?? 0.8)
const MAX_NO_PRICE = Number(process.env.REPORT_WINDOW_CAPTURE_MAX_NO_PRICE ?? 0.98)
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
  marketId: string
  bucketLabel: string
  bucketOrder: number
  yesAssetId: string
  noAssetId: string
}
type Quote = {
  bestBid: number | null
  bestAsk: number | null
  // Only a full `book` snapshot may declare an empty ask side. Incremental
  // messages can omit or use 1.0 for best_ask without proving the book is empty.
  noAskState: 'unknown' | 'present' | 'empty'
}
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

function bucketOrder(label: string) {
  const match = label.match(/-?\d+(?:\.\d+)?/)
  return match ? Number(match[0]) : null
}

function lineForMarket(market: GammaMarket, input: Omit<CaptureLine, 'marketId' | 'bucketLabel' | 'bucketOrder' | 'yesAssetId' | 'noAssetId'>): CaptureLine | null {
  if (!market.id || !market.active || market.closed || market.archived || market.acceptingOrders === false) return null
  const outcomes = parseArray(market.outcomes).map((value) => String(value).toLowerCase())
  const tokens = parseArray(market.clobTokenIds).map(String)
  const noIndex = outcomes.findIndex((outcome) => outcome === 'no')
  const yesIndex = outcomes.findIndex((outcome) => outcome === 'yes')
  const yesAssetId = tokens[yesIndex]
  const noAssetId = tokens[noIndex]
  const label = bucketLabel(market)
  const order = bucketOrder(label)
  if (noIndex < 0 || yesIndex < 0 || !yesAssetId || !noAssetId || !label || order == null) return null
  return { ...input, marketId: market.id, bucketLabel: label, bucketOrder: order, yesAssetId, noAssetId }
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

function postReportWindow(city: City, date: Date) {
  const window = captureWindow(city, date)
  if (!window) return null
  const reportAtMs = window.startsAt.getTime() + CAPTURE_BEFORE_REPORT_MS
  return date.getTime() >= reportAtMs ? window : null
}

function isQualifiedQuote(quote: Quote) {
  return quote.bestBid != null && quote.bestAsk != null && quote.bestBid > MIN_NO_PRICE && quote.bestBid < MAX_NO_PRICE && quote.bestAsk > MIN_NO_PRICE && quote.bestAsk < MAX_NO_PRICE
}

function isLockedDatabaseError(error: unknown) {
  return error instanceof Error && /database is locked|SQLITE_BUSY/i.test(error.message)
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

export class ReportWindowCaptureWorker {
  private linesByAsset = new Map<string, CaptureLine>()
  private linesByMarket = new Map<string, CaptureLine[]>()
  private quotes = new Map<string, Quote>()
  private sessions = new Map<string, ReportWindowCaptureSessionRow>()
  private finishedSessionKeys = new Set<string>()
  private pendingEvents: PendingReportWindowCaptureEvent[] = []
  private ws: WebSocket | null = null
  private stopped = true
  private discoveryTimer: ReturnType<typeof setTimeout> | null = null
  private flushTimer: ReturnType<typeof setInterval> | null = null
  private sweepTimer: ReturnType<typeof setInterval> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private writeRetryTimer: ReturnType<typeof setTimeout> | null = null
  private writeRetryDelayMs = 1_000
  private writeWasBlocked = false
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

  async stop() {
    this.stopped = true
    if (this.discoveryTimer) clearTimeout(this.discoveryTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.flushTimer) clearInterval(this.flushTimer)
    if (this.sweepTimer) clearInterval(this.sweepTimer)
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    if (this.writeRetryTimer) clearTimeout(this.writeRetryTimer)
    this.discoveryTimer = null
    this.reconnectTimer = null
    this.flushTimer = null
    this.sweepTimer = null
    this.heartbeatTimer = null
    this.writeRetryTimer = null
    this.ws?.close()
    this.ws = null
    await this.flushBeforeShutdown()
    try {
      reportWindowCaptureRepository.closeExpiredSessions(new Date().toISOString())
    } catch (error) {
      this.onError(`盘口录制关闭 Session 失败: ${error instanceof Error ? error.message : String(error)}`)
    }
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
    this.linesByAsset = new Map(lines.flatMap((line) => [[line.yesAssetId, line], [line.noAssetId, line]] as const))
    this.linesByMarket = new Map()
    for (const line of lines) {
      const marketKey = `${line.cityId}:${line.eventSlug}`
      const marketLines = this.linesByMarket.get(marketKey) ?? []
      marketLines.push(line)
      this.linesByMarket.set(marketKey, marketLines)
    }
    for (const marketLines of Array.from(this.linesByMarket.values())) marketLines.sort((left, right) => left.bucketOrder - right.bucketOrder)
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
    // Do not carry a prior socket's full-book conclusion into a new subscription.
    this.quotes.clear()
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
        if (Array.isArray(record.bids)) quote.bestBid = bestPrice(record.bids, 'bid')
        if (Array.isArray(record.asks)) {
          quote.bestAsk = bestPrice(record.asks, 'ask')
          quote.noAskState = quote.bestAsk == null ? 'empty' : 'present'
        }
        this.refreshSessionForNoAsset(assetId)
      } else if (type === 'price_change') {
        for (const value of Array.isArray(record.price_changes) ? record.price_changes : []) {
          if (!value || typeof value !== 'object') continue
          const change = value as Record<string, unknown>
          const assetId = String(change.asset_id || '')
          const quote = this.quote(assetId)
          const bid = parseNumber(change.best_bid)
          const ask = parseNumber(change.best_ask)
          if (bid != null) quote.bestBid = bid
          if (ask != null) {
            quote.bestAsk = ask
            // A finite sub-$1 ask proves liquidity exists. `1` remains ambiguous
            // until a full book snapshot confirms whether there are actual asks.
            if (ask < 1) quote.noAskState = 'present'
          }
          this.refreshSessionForNoAsset(assetId)
        }
      } else if (type === 'best_bid_ask') {
        const assetId = String(record.asset_id || '')
        const quote = this.quote(assetId)
        const bid = parseNumber(record.best_bid)
        const ask = parseNumber(record.best_ask)
        if (bid != null) quote.bestBid = bid
        if (ask != null) {
          quote.bestAsk = ask
          if (ask < 1) quote.noAskState = 'present'
        }
        this.refreshSessionForNoAsset(assetId)
      } else if (type === 'last_trade_price') {
        this.recordTrade(record, JSON.stringify(record))
      }
    }
  }

  private quote(assetId: string) {
    const quote = this.quotes.get(assetId) ?? { bestBid: null, bestAsk: null, noAskState: 'unknown' as const }
    if (assetId) this.quotes.set(assetId, quote)
    return quote
  }

  private refreshSessionForNoAsset(assetId: string) {
    const line = this.linesByAsset.get(assetId)
    if (line?.noAssetId !== assetId) return
    if (!line) return
    const now = new Date()
    const window = captureWindow(line.city, now)
    const quote = this.quotes.get(line.noAssetId)
    if (!window || !quote) return
    const key = `${line.noAssetId}:${window.key}`
    const runningSession = this.sessions.get(key)
    if (runningSession) return
    const effectiveLowestLine = this.effectiveLowestLine(line)
    if (!effectiveLowestLine || effectiveLowestLine.noAssetId !== line.noAssetId) return
    if (!isQualifiedQuote(quote) || this.finishedSessionKeys.has(key)) return
    if (this.sessions.has(key)) return
    try {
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
      if (session.status !== 'running') {
        this.finishedSessionKeys.add(key)
        return
      }
      this.sessions.set(key, session)
      this.status.liveSessionCount = this.sessions.size
    } catch (error) {
      this.onError(`盘口录制创建 Session 失败: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private effectiveLowestLine(line: CaptureLine) {
    const marketLines = this.linesByMarket.get(`${line.cityId}:${line.eventSlug}`) ?? []
    for (const candidate of marketLines) {
      const quote = this.quotes.get(candidate.noAssetId)
      if (!quote || quote.noAskState === 'unknown') return null
      // CLOB's explicit full-book `asks: []` means this bucket is no longer
      // actionable; the next higher temperature bucket becomes the candidate.
      if (quote.noAskState === 'empty') continue
      return candidate
    }
    return null
  }

  private recordTrade(record: Record<string, unknown>, raw: string) {
    const assetId = String(record.asset_id || '')
    const line = this.linesByAsset.get(assetId)
    if (!line) return
    const price = parseNumber(record.price)
    const size = parseNumber(record.size)
    if (price == null || size == null || size <= 0) return
    const now = new Date()
    this.maybeExecuteTradeFollow(line, assetId, record, price, size, now)
    const window = captureWindow(line.city, now)
    if (!window) return
    const session = this.sessions.get(`${line.noAssetId}:${window.key}`)
    if (!session) return
    const quote = this.quotes.get(line.noAssetId)
    this.pendingEvents.push({
      session_id: session.id,
      event_type: 'last_trade_price',
      asset_id: assetId,
      token_side: assetId === line.yesAssetId ? 'YES' : 'NO',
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

  private maybeExecuteTradeFollow(line: CaptureLine, assetId: string, record: Record<string, unknown>, price: number, size: number, now: Date) {
    if (assetId !== line.noAssetId || String(record.side ?? '').toUpperCase() !== 'BUY') return
    const window = postReportWindow(line.city, now)
    if (!window) return
    const effectiveLowestLine = this.effectiveLowestLine(line)
    if (!effectiveLowestLine || effectiveLowestLine.noAssetId !== line.noAssetId) return
    const quote = this.quotes.get(line.noAssetId)
    const observedNoBid = quote?.bestBid ?? null
    const observedNoAsk = quote?.bestAsk ?? null
    if (!isReportWindowTradeFollowCandidate({ tradePrice: price, tradeSize: size })) return

    // FAK execution is intentionally detached from the CLOB callback. The candidate is
    // synchronously deduplicated in SQLite before the network order request is sent.
    void executeReportWindowTradeFollow({
      cityId: line.cityId,
      cityName: line.city.nameEn,
      airportCode: line.city.airportCode?.toUpperCase() ?? null,
      eventSlug: line.eventSlug,
      bucketLabel: line.bucketLabel,
      noAssetId: line.noAssetId,
      windowKey: window.key,
      reportAt: new Date(window.startsAt.getTime() + CAPTURE_BEFORE_REPORT_MS).toISOString(),
      tradePrice: price,
      tradeSize: size,
      observedNoBid,
      observedNoAsk,
      attemptedAt: now.toISOString(),
    }).catch((error) => {
      this.onError(`报时成交跟随执行失败: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  private flush() {
    const batch = this.pendingEvents.splice(0)
    this.status.pendingEventCount = 0
    if (!batch.length) return
    try {
      const result = reportWindowCaptureRepository.insertEvents(batch, MAX_EVENTS_PER_SESSION)
      this.status.recordedEventCount += result.inserted
      this.status.droppedEventCount += result.dropped
      this.writeRetryDelayMs = 1_000
      if (this.writeWasBlocked) {
        this.writeWasBlocked = false
        this.onError(null)
      }
    } catch (error) {
      // Never drop a captured trade because another PM2 worker temporarily owns SQLite's write lock.
      this.pendingEvents.unshift(...batch)
      this.status.pendingEventCount = this.pendingEvents.length
      this.writeWasBlocked = true
      this.onError(`盘口录制写库失败: ${error instanceof Error ? error.message : String(error)}`)
      if (!this.stopped) this.scheduleWriteRetry()
    }
    this.publishStatus()
  }

  private scheduleWriteRetry() {
    if (this.writeRetryTimer) return
    const retryAfter = this.writeRetryDelayMs
    this.writeRetryDelayMs = Math.min(this.writeRetryDelayMs * 2, 8_000)
    this.writeRetryTimer = setTimeout(() => {
      this.writeRetryTimer = null
      this.flush()
    }, retryAfter)
  }

  private async flushBeforeShutdown() {
    const deadline = Date.now() + 5_000
    while (this.pendingEvents.length && Date.now() < deadline) {
      this.flush()
      if (this.pendingEvents.length) await delay(Math.min(this.writeRetryDelayMs, 1_000))
    }
    if (this.pendingEvents.length) {
      this.onError(`盘口录制关闭时仍有 ${this.pendingEvents.length} 笔待写成交，SQLite 持续被锁定`)
    }
  }

  private sweep() {
    const now = new Date()
    try {
      reportWindowCaptureRepository.closeExpiredSessions(now.toISOString())
    } catch (error) {
      this.onError(`盘口录制关闭过期 Session 失败: ${error instanceof Error ? error.message : String(error)}`)
    }
    for (const [key, session] of Array.from(this.sessions.entries())) {
      if (new Date(session.window_ends_at).getTime() <= now.getTime()) {
        this.sessions.delete(key)
        this.finishedSessionKeys.add(key)
      }
    }
    // A previous Session insert can have lost a short SQLite lock race. Retry only from
    // already-received quotes, so no additional network work is introduced.
    for (const assetId of Array.from(this.quotes.keys())) this.refreshSessionForNoAsset(assetId)
    this.status.liveSessionCount = this.sessions.size
    this.prune()
    this.publishStatus()
  }

  private prune() {
    const dateKey = new Date().toISOString().slice(0, 10)
    if (dateKey === this.lastPruneDate) return
    this.lastPruneDate = dateKey
    const cutoff = new Date(Date.now() - Math.max(1, RETENTION_DAYS) * 24 * 60 * 60_000).toISOString()
    try {
      reportWindowCaptureRepository.pruneOlderThan(cutoff)
    } catch (error) {
      this.lastPruneDate = ''
      if (!isLockedDatabaseError(error)) this.onError(`盘口录制清理过期数据失败: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private publishStatus() { this.onStatus({ ...this.status }) }
}
