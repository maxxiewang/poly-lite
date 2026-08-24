import { weatherCityRepository, type WeatherCityWithTradingLogs } from '@/database/repositories/weather-city-repository'
import type { City } from '@/app/weatherlist/types'
import WebSocket from 'ws'
import type { MetarMarketLine } from './metar-market-candidates'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CLOB_MARKET_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'
const DISCOVERY_INTERVAL_MS = Number(process.env.METAR_TRADER_DISCOVERY_INTERVAL_MS ?? 2 * 60_000)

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
  endDate?: string
  endDateIso?: string
}

type GammaEvent = { id?: string; slug?: string; title?: string; markets?: GammaMarket[] }
type MarketGroup = { city: City; eventId: number; eventSlug: string; eventTitle: string; lines: Array<Omit<MetarMarketLine, 'noBestAsk'>> }
type Quote = { bestBid: number | null; bestAsk: number | null; updatedAt: number | null }
export type MetarMarketFeedStatus = {
  connected: boolean
  subscribedAssetCount: number
  lastOpenAt: string | null
  lastMessageAt: string | null
  lastCloseAt: string | null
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

function parseNumber(value: unknown) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : null
}

function bestPrice(levels: unknown, direction: 'bid' | 'ask') {
  if (!Array.isArray(levels)) return null
  const prices = levels
    .map((level) => level && typeof level === 'object' ? parseNumber((level as Record<string, unknown>).price) : null)
    .filter((price): price is number => price != null)
  if (!prices.length) return null
  return direction === 'bid' ? Math.max(...prices) : Math.min(...prices)
}

function labelFor(market: GammaMarket) {
  return (market.groupItemTitle || market.question || '')
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}(?:,\s*\d{4})?$/i, '')
}

function marketEndAt(market: GammaMarket) {
  const value = market.endDateIso ?? market.endDate
  if (!value) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

function lineFor(market: GammaMarket, group: Pick<MarketGroup, 'eventSlug' | 'eventTitle'>): Omit<MetarMarketLine, 'noBestAsk'> | null {
  if (!market.id || !market.active || market.archived || market.closed || market.acceptingOrders === false) return null
  const outcomes = parseArray(market.outcomes).map((value) => String(value).toLowerCase())
  const tokens = parseArray(market.clobTokenIds).map(String)
  const yesIndex = outcomes.findIndex((value) => value === 'yes')
  const noIndex = outcomes.findIndex((value) => value === 'no')
  if (yesIndex < 0 || noIndex < 0 || !tokens[yesIndex] || !tokens[noIndex]) return null
  const label = labelFor(market)
  if (!label) return null
  return { label, marketId: market.id, eventSlug: group.eventSlug, eventTitle: group.eventTitle, marketEndAt: marketEndAt(market), yesAssetId: tokens[yesIndex], noAssetId: tokens[noIndex] }
}

function assetIds(groups: MarketGroup[]) {
  return Array.from(new Set(groups.flatMap((group) => group.lines.flatMap((line) => [line.yesAssetId, line.noAssetId])))).sort()
}

export class MetarMarketFeed {
  private groups: MarketGroup[] = []
  private quotes = new Map<string, Quote>()
  private ws: WebSocket | null = null
  private discoveryTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private stopped = true
  private lastAssetKey = ''
  private status: MetarMarketFeedStatus = {
    connected: false,
    subscribedAssetCount: 0,
    lastOpenAt: null,
    lastMessageAt: null,
    lastCloseAt: null,
    lastError: null,
    reconnectCount: 0,
  }

  constructor(
    private readonly onError: (error: string | null) => void,
    private readonly onStatus?: (status: MetarMarketFeedStatus) => void,
  ) {}

  async start() {
    this.stopped = false
    await this.discover()
    this.scheduleDiscovery()
  }

  stop() {
    this.stopped = true
    if (this.discoveryTimer) clearTimeout(this.discoveryTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.discoveryTimer = null
    this.reconnectTimer = null
    this.ws?.close()
    this.ws = null
    this.status.connected = false
    this.publishStatus()
  }

  getSnapshots() {
    return this.groups.map((group) => ({
      city: { ...group.city },
      eventId: group.eventId,
      eventSlug: group.eventSlug,
      eventTitle: group.eventTitle,
      lines: group.lines.map((line) => ({ ...line, noBestAsk: this.quotes.get(line.noAssetId)?.bestAsk ?? null })),
    }))
  }

  getNoBestAsk(assetId: string) {
    return this.quotes.get(assetId)?.bestAsk ?? null
  }

  getQuote(assetId: string) {
    const quote = this.quotes.get(assetId)
    return quote ? { ...quote, connected: this.status.connected } : { bestBid: null, bestAsk: null, updatedAt: null, connected: this.status.connected }
  }

  private scheduleDiscovery() {
    if (this.stopped) return
    this.discoveryTimer = setTimeout(() => {
      void this.discover().finally(() => this.scheduleDiscovery())
    }, DISCOVERY_INTERVAL_MS)
  }

  private async discover() {
    const groups: MarketGroup[] = []
    for (const city of weatherCityRepository.listActive().map(mapCity)) {
      const slug = eventSlug(city)
      if (!slug) continue
      try {
        const response = await fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, { cache: 'no-store', headers: { 'User-Agent': 'poly-lite-metar-trader/1.0' } })
        if (!response.ok) continue
        const event = ((await response.json()) as GammaEvent[])[0]
        const eventId = Number(event?.id)
        if (!Number.isInteger(eventId) || eventId <= 0) continue
        const group = { city, eventId, eventSlug: slug, eventTitle: event?.title ?? slug, lines: [] as MarketGroup['lines'] }
        group.lines = (event.markets ?? []).map((market) => lineFor(market, group)).filter((line): line is MarketGroup['lines'][number] => line != null)
        if (group.lines.length) groups.push(group)
      } catch (error) {
        this.onError(`METAR market discovery failed for ${city.nameEn}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    this.groups = groups
    const ids = assetIds(groups)
    const key = ids.join(',')
    if (ids.length && key !== this.lastAssetKey) {
      this.lastAssetKey = key
      this.connect(ids)
    }
    this.publishStatus()
  }

  private connect(ids: string[]) {
    this.ws?.close()
    // A new connection has no guarantee that the old book remains valid. Do not
    // let a reconnect (or a changed subscription) trade on an old quote.
    this.quotes.clear()
    const socket = new WebSocket(CLOB_MARKET_WS)
    this.ws = socket
    this.status.connected = false
    this.status.subscribedAssetCount = ids.length
    this.publishStatus()
    socket.on('open', () => {
      if (this.ws !== socket || this.stopped) return
      this.status.connected = true
      this.status.lastOpenAt = new Date().toISOString()
      this.status.lastError = null
      this.status.subscribedAssetCount = ids.length
      this.publishStatus()
      this.onError(null)
      socket.send(JSON.stringify({ assets_ids: ids, type: 'market', custom_feature_enabled: true }))
    })
    socket.on('message', (data) => {
      if (this.ws !== socket || this.stopped) return
      this.status.lastMessageAt = new Date().toISOString()
      this.publishStatus()
      this.handleMessage(data.toString())
    })
    socket.on('error', (error) => {
      if (this.ws !== socket || this.stopped) return
      const message = `METAR Polymarket market WebSocket error: ${error.message}`
      this.status.lastError = message
      this.publishStatus()
      this.onError(message)
    })
    socket.on('close', (code, reason) => {
      if (this.ws !== socket || this.stopped) return
      const reasonText = reason.toString()
      const message = reasonText || `METAR Polymarket market WebSocket closed (${code})`
      this.status.connected = false
      this.status.lastCloseAt = new Date().toISOString()
      this.status.lastError = code === 1000 ? null : message
      this.status.reconnectCount += 1
      this.publishStatus()
      if (code !== 1000) this.onError(message)
      this.reconnectTimer = setTimeout(() => this.connect(assetIds(this.groups)), 5_000)
    })
  }

  private quote(assetId: string) {
    const current = this.quotes.get(assetId) ?? { bestBid: null, bestAsk: null, updatedAt: null }
    this.quotes.set(assetId, current)
    return current
  }

  private handleMessage(raw: string) {
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return }
    for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
      if (!message || typeof message !== 'object') continue
      const record = message as Record<string, unknown>
      const type = String(record.event_type || record.type || '')
      if (type === 'book') {
        const assetId = String(record.asset_id || record.assetId || '')
        if (!assetId) continue
        const quote = this.quote(assetId)
        const bid = bestPrice(record.bids, 'bid')
        const ask = bestPrice(record.asks, 'ask')
        // A book event is a snapshot. Empty sides must clear the prior value.
        quote.bestBid = bid
        quote.bestAsk = ask
        quote.updatedAt = Date.now()
      } else if (type === 'price_change') {
        const changes = Array.isArray(record.price_changes) ? record.price_changes : []
        for (const change of changes) {
          if (!change || typeof change !== 'object') continue
          const item = change as Record<string, unknown>
          const assetId = String(item.asset_id || item.assetId || '')
          if (!assetId) continue
          const quote = this.quote(assetId)
          const ask = parseNumber(item.best_ask)
          const bid = parseNumber(item.best_bid)
          if (Object.hasOwn(item, 'best_ask')) quote.bestAsk = ask
          if (Object.hasOwn(item, 'best_bid')) quote.bestBid = bid
          quote.updatedAt = Date.now()
        }
      } else if (type === 'best_bid_ask') {
        const assetId = String(record.asset_id || record.assetId || '')
        if (!assetId) continue
        const quote = this.quote(assetId)
        const ask = parseNumber(record.best_ask)
        const bid = parseNumber(record.best_bid)
        if (Object.hasOwn(record, 'best_ask')) quote.bestAsk = ask
        if (Object.hasOwn(record, 'best_bid')) quote.bestBid = bid
        quote.updatedAt = Date.now()
      }
    }
  }

  private publishStatus() {
    this.onStatus?.({ ...this.status })
  }
}
