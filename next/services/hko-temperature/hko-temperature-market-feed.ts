import WebSocket from 'ws'
import { hkoTemperatureRepository } from '@/database/repositories/hko-temperature-repository'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CLOB_MARKET_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'

export type HkoMarketKind = 'highest' | 'lowest'
export type HkoTemperatureMarketLine = {
  marketKind: HkoMarketKind
  bucket: number
  label: string
  eventSlug: string
  eventTitle: string
  conditionId: string | null
  noAssetId: string
}

type GammaMarket = { id?: string; question?: string; groupItemTitle?: string; outcomes?: unknown; clobTokenIds?: unknown; conditionId?: string; active?: boolean; closed?: boolean; archived?: boolean; acceptingOrders?: boolean }
type GammaEvent = { slug?: string; title?: string; markets?: GammaMarket[] }
type Quote = { bestAsk: number | null }
export type HkoTemperatureMarketFeedStatus = {
  connected: boolean
  subscribedAssetCount: number
  lastOpenAt: string | null
  lastMessageAt: string | null
  lastError: string | null
  reconnectCount: number
  highestMarketLoaded: boolean
  lowestMarketLoaded: boolean
  highestEventSlug: string | null
  lowestEventSlug: string | null
}

function hkoDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return `${value('year')}-${value('month')}-${value('day')}`
}

function dateSlug(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Hong_Kong', month: 'long', day: 'numeric', year: 'numeric' }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('month').toLowerCase()}-${part('day')}-${part('year')}`
}

function eventSlug(kind: HkoMarketKind, date = new Date()) { return `${kind}-temperature-in-hong-kong-on-${dateSlug(date)}` }
function parseArray(value: unknown): unknown[] { if (Array.isArray(value)) return value; if (typeof value !== 'string') return []; try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : [] } catch { return [] } }
function number(value: unknown) { const parsed = typeof value === 'number' ? value : Number(value); return Number.isFinite(parsed) ? parsed : null }
function label(market: GammaMarket) { return (market.groupItemTitle || market.question || '').replace(/^Will the (highest|lowest) temperature in Hong Kong be /i, '').replace(/\?$/, '').trim() }
function exactBucket(value: string) { if (/below|above|higher|lower|less|more|or/i.test(value)) return null; const match = /^(\d+)\s*(?:°\s*C|C)$/i.exec(value); return match ? Number(match[1]) : null }
function bestAsk(levels: unknown) { if (!Array.isArray(levels)) return null; const values = levels.map((row) => row && typeof row === 'object' ? number((row as Record<string, unknown>).price) : null).filter((value): value is number => value != null); return values.length ? Math.min(...values) : null }

export class HkoTemperatureMarketFeed {
  private lines: HkoTemperatureMarketLine[] = []
  private quotes = new Map<string, Quote>()
  private ws: WebSocket | null = null
  private discoveryTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private stopped = true
  private subscriptionKey = ''
  private status: HkoTemperatureMarketFeedStatus = {
    connected: false,
    subscribedAssetCount: 0,
    lastOpenAt: null,
    lastMessageAt: null,
    lastError: null,
    reconnectCount: 0,
    highestMarketLoaded: false,
    lowestMarketLoaded: false,
    highestEventSlug: null,
    lowestEventSlug: null,
  }

  constructor(private readonly onError: (error: string | null) => void, private readonly onStatus?: (status: HkoTemperatureMarketFeedStatus) => void) {}

  async start() { this.stopped = false; await this.discover(); this.scheduleDiscovery() }
  stop() { this.stopped = true; if (this.discoveryTimer) clearTimeout(this.discoveryTimer); if (this.reconnectTimer) clearTimeout(this.reconnectTimer); this.ws?.close(); this.ws = null; this.status.connected = false; this.publish() }
  getNoBestAsk(tokenId: string) { return this.quotes.get(tokenId)?.bestAsk ?? null }
  getLine(kind: HkoMarketKind, bucket: number) { return this.lines.find((line) => line.marketKind === kind && line.bucket === bucket) ?? null }
  getStatus() { return { ...this.status } }

  private scheduleDiscovery() { if (this.stopped) return; this.discoveryTimer = setTimeout(() => void this.discover().finally(() => this.scheduleDiscovery()), 60_000) }
  private async discover() {
    const date = hkoDate()
    const groups = await Promise.all((['highest', 'lowest'] as const).map(async (kind) => ({ kind, event: await this.fetchEvent(kind).catch((error) => { this.onError(`HKO ${kind} 市场发现失败: ${error instanceof Error ? error.message : String(error)}`); return null }) })))
    this.lines = groups.flatMap(({ kind, event }) => event ? this.extractLines(kind, event) : [])
    this.status.highestMarketLoaded = this.lines.some((line) => line.marketKind === 'highest')
    this.status.lowestMarketLoaded = this.lines.some((line) => line.marketKind === 'lowest')
    this.status.highestEventSlug = groups.find((group) => group.kind === 'highest')?.event?.slug ?? null
    this.status.lowestEventSlug = groups.find((group) => group.kind === 'lowest')?.event?.slug ?? null
    const assetIds = Array.from(new Set(this.lines.map((line) => line.noAssetId))).sort()
    const key = assetIds.join(',')
    if (assetIds.length && key !== this.subscriptionKey) { this.subscriptionKey = key; this.connect(assetIds) }
    this.publish()
    for (const { kind, event } of groups) if (event) hkoTemperatureRepository.upsertMarketCache({ marketDateHkt: date, marketKind: kind, eventSlug: eventSlug(kind), conditionId: this.lines.find((line) => line.marketKind === kind)?.conditionId ?? null, payload: event })
  }

  private async fetchEvent(kind: HkoMarketKind) {
    const slug = eventSlug(kind)
    const response = await fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, { cache: 'no-store', headers: { 'User-Agent': 'poly-lite-hko-temperature/1.0' } })
    if (!response.ok) throw new Error(`Gamma HTTP ${response.status}`)
    return ((await response.json()) as GammaEvent[])[0] ?? null
  }

  private extractLines(kind: HkoMarketKind, event: GammaEvent) {
    return (event.markets ?? []).flatMap((market): HkoTemperatureMarketLine[] => {
      if (!market.active || market.closed || market.archived || market.acceptingOrders === false) return []
      const bucketLabel = label(market)
      const bucket = exactBucket(bucketLabel)
      const outcomes = parseArray(market.outcomes).map((value) => String(value).toLowerCase())
      const noIndex = outcomes.findIndex((value) => value === 'no')
      const tokens = parseArray(market.clobTokenIds).map(String)
      if (bucket == null || noIndex < 0 || !tokens[noIndex]) return []
      return [{ marketKind: kind, bucket, label: bucketLabel, eventSlug: event.slug ?? eventSlug(kind), eventTitle: event.title ?? eventSlug(kind), conditionId: market.conditionId ?? null, noAssetId: tokens[noIndex] }]
    })
  }

  private connect(assetIds: string[]) {
    this.ws?.close()
    const socket = new WebSocket(CLOB_MARKET_WS)
    this.ws = socket
    this.status.connected = false; this.status.subscribedAssetCount = assetIds.length; this.publish()
    socket.on('open', () => { if (this.ws !== socket || this.stopped) return; this.status.connected = true; this.status.lastOpenAt = new Date().toISOString(); this.status.lastError = null; this.onError(null); socket.send(JSON.stringify({ assets_ids: assetIds, type: 'market', custom_feature_enabled: true })); this.publish() })
    socket.on('message', (data) => { if (this.ws !== socket || this.stopped) return; this.status.lastMessageAt = new Date().toISOString(); this.consume(data.toString()); this.publish() })
    socket.on('error', (error) => { if (this.ws !== socket || this.stopped) return; this.status.lastError = `HKO Polymarket WS error: ${error.message}`; this.onError(this.status.lastError); this.publish() })
    socket.on('close', (code, reason) => { if (this.ws !== socket || this.stopped) return; this.status.connected = false; this.status.reconnectCount += 1; const message = reason.toString() || `HKO Polymarket WS closed (${code})`; this.status.lastError = code === 1000 ? null : message; if (code !== 1000) this.onError(message); this.publish(); this.reconnectTimer = setTimeout(() => this.connect(assetIds), 5_000) })
  }

  private quote(assetId: string) { const quote = this.quotes.get(assetId) ?? { bestAsk: null }; this.quotes.set(assetId, quote); return quote }
  private consume(raw: string) {
    let parsed: unknown; try { parsed = JSON.parse(raw) } catch { return }
    for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
      if (!message || typeof message !== 'object') continue
      const record = message as Record<string, unknown>; const type = String(record.event_type || record.type || '')
      if (type === 'book') { const assetId = String(record.asset_id || record.assetId || ''); if (assetId) { const ask = bestAsk(record.asks); if (ask != null) this.quote(assetId).bestAsk = ask } }
      if (type === 'best_bid_ask') { const assetId = String(record.asset_id || record.assetId || ''); const ask = number(record.best_ask); if (assetId && ask != null) this.quote(assetId).bestAsk = ask }
      if (type === 'price_change') for (const change of Array.isArray(record.price_changes) ? record.price_changes : []) { if (!change || typeof change !== 'object') continue; const row = change as Record<string, unknown>; const assetId = String(row.asset_id || row.assetId || ''); const ask = number(row.best_ask); if (assetId && ask != null) this.quote(assetId).bestAsk = ask }
    }
  }
  private publish() { this.onStatus?.(this.getStatus()) }
}
