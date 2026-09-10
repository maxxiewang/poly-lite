import WebSocket from 'ws'

import { cryptoFifteenMinuteThresholdRepository } from '@/database/repositories/crypto-15m-threshold-repository'
import { placePolymarketFakOrder, warmPolymarketV2Execution } from '@/services/polymarket/fak-order-client'
import { TradingEligibilityCache } from '@/services/polymarket/trading-eligibility-cache'
import {
  CryptoFifteenMinuteAdditiveThresholdEngine,
  CryptoFifteenMinuteThresholdEngine,
  type CryptoFifteenMinuteAsset,
  type CryptoFifteenMinuteMarket,
  type CryptoFifteenMinuteOutcome,
  type FifteenMinuteThresholdEntry,
  type FifteenMinuteThresholdStatus,
  type FifteenMinuteAdditiveEntry,
  type FifteenMinuteAdditiveSnapshot,
} from './threshold-engine'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CLOB_BOOK_API = 'https://clob.polymarket.com/book'
const CLOB_MARKET_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'
const FIFTEEN_MINUTE_SERIES_IDS: Record<CryptoFifteenMinuteAsset, string> = { BTC: '10192', ETH: '10191' }
const WINDOW_MS = 15 * 60_000

type GammaMarket = { conditionId?: string; endDate?: string; active?: boolean; closed?: boolean; acceptingOrders?: boolean; outcomes?: string | unknown[]; clobTokenIds?: string | unknown[] }
type GammaEvent = { slug?: string; endDate?: string; active?: boolean; closed?: boolean; markets?: GammaMarket[] }
type BookLevel = { price?: number | string }

export type CryptoFifteenMinuteThresholdServiceConfig = {
  asset: CryptoFifteenMinuteAsset
  strategyKey: string
  prewarmMinute: number
  takeoverMinutes: number[]
  /** Independent late checkpoints, in addition to the base skip-only fallback. */
  additiveTakeoverMinutes: number[]
  targetPrice: number
  /** Total all-in USD budget for one BUY FAK, including fees. */
  orderAmountUsd: number
  maxSpendUsd: number
  realOrdersEnabled: boolean
  /** One bounded retry after a definite CLOB rejection, never after uncertainty. */
  retryOnRejectedEnabled: boolean
  retryMinPrice: number
  retryMaxPrice: number
  pulseIntervalMs: number
  maxSnapshotDelayMs: number
  maxSnapshotQuoteAgeMs: number
}

export type CryptoFifteenMinuteSessionStatus = {
  asset: CryptoFifteenMinuteAsset
  strategyKey: string
  eventSlug: string
  conditionId: string
  windowStartAt: string
  windowEndAt: string
  engineStatus: FifteenMinuteThresholdStatus
  snapshots: FifteenMinuteAdditiveSnapshot[]
  upAsk: number | null
  downAsk: number | null
  lastEntry: FifteenMinuteThresholdEntry | null
  lastError: string | null
}

type ServiceDependencies = {
  fetchImpl?: typeof fetch
  now?: () => number
  submitOrder?: (input: { tokenId: string; amount: number; maxSpend: number; maxPrice: number }) => Promise<unknown>
  warmExecution?: (input: { conditionId: string }) => Promise<unknown>
  isTradingAllowed?: () => Promise<boolean>
  onStatus?: (status: CryptoFifteenMinuteSessionStatus) => void
}
type RuntimeSession = {
  engine: CryptoFifteenMinuteAdditiveThresholdEngine
  lastError: string | null
  lastEntry: FifteenMinuteAdditiveEntry | null
  refreshedCheckpointAtMs: Set<number>
  lockedOutcome: CryptoFifteenMinuteOutcome | null
  pendingEntries: FifteenMinuteAdditiveEntry[]
  processingEntries: boolean
}

const truthy = (value: unknown) => value === true || String(value).toLowerCase() === 'true'
const numberValue = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : null }
function parseJsonArray(value: string | unknown[] | undefined): unknown[] | null {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return null
  try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? parsed : null } catch { return null }
}
function parseEndMs(value: unknown) { const parsed = typeof value === 'string' ? Date.parse(value) : NaN; return Number.isFinite(parsed) ? parsed : null }
function currentWindowStart(nowMs: number) { return nowMs - (nowMs % WINDOW_MS) }
function minuteOfWindow(nowMs: number) { return Math.floor((nowMs % WINDOW_MS) / 60_000) }
function extractBestAsk(levels: unknown) {
  if (!Array.isArray(levels)) return null
  const asks = levels.map((level) => numberValue((level as BookLevel | null)?.price)).filter((price): price is number => price != null && price > 0 && price < 1)
  return asks.length ? Math.min(...asks) : null
}
function extractOrderId(response: unknown) {
  if (!response || typeof response !== 'object') return null
  const value = (response as Record<string, unknown>).orderId ?? (response as Record<string, unknown>).orderID ?? (response as Record<string, unknown>).order_id
  return typeof value === 'string' && value ? value : null
}
function errorMessage(error: unknown) { return error instanceof Error ? error.message : String(error) }

/**
 * Retry only the exchange's explicit zero-match FAK rejection. HTTP 4xx
 * alone includes authentication, rate limits and ambiguous request timeouts.
 */
export function isDefinitiveCLOBRejection(error: unknown) {
  const details = error as { status?: unknown; name?: unknown; message?: unknown } | null
  const status = Number(details?.status)
  return (status === 400 || (details?.status == null && details?.name === 'RequestRejectedError'))
    && typeof details?.message === 'string'
    && /no orders found to match with FAK order/i.test(details.message)
}

export function isRetryAskInRange(ask: number | null, minPrice: number, maxPrice: number) {
  return ask != null && Number.isFinite(ask) && ask >= minPrice && ask <= maxPrice
}
function parseOutcomeTokens(market: GammaMarket) {
  const outcomes = parseJsonArray(market.outcomes)?.map((value) => String(value).toUpperCase())
  const tokens = parseJsonArray(market.clobTokenIds)?.map((value) => String(value))
  if (!outcomes || !tokens || outcomes.length !== 2 || tokens.length !== 2) return null
  const up = outcomes.indexOf('UP'); const down = outcomes.indexOf('DOWN')
  return up >= 0 && down >= 0 && tokens[up] && tokens[down] ? { upTokenId: tokens[up]!, downTokenId: tokens[down]! } : null
}

/** Select exactly the live 15-minute market for the requested asset and clock window. */
export function selectCryptoFifteenMinuteMarket(asset: CryptoFifteenMinuteAsset, payload: unknown, expectedWindowStartMs: number): CryptoFifteenMinuteMarket | null {
  if (!Array.isArray(payload)) return null
  const expectedEndMs = expectedWindowStartMs + WINDOW_MS
  for (const candidate of payload) {
    if (!candidate || typeof candidate !== 'object') continue
    const event = candidate as GammaEvent
    if (event.closed === true || event.active === false || !event.slug) continue
    const eventEndMs = parseEndMs(event.endDate)
    for (const market of event.markets ?? []) {
      if (market.closed === true || market.active === false || !truthy(market.acceptingOrders) || !market.conditionId) continue
      if ((parseEndMs(market.endDate) ?? eventEndMs) !== expectedEndMs) continue
      const tokens = parseOutcomeTokens(market)
      if (!tokens) continue
      return { asset, eventSlug: event.slug, conditionId: market.conditionId, windowStartMs: expectedWindowStartMs, windowEndMs: expectedEndMs, ...tokens }
    }
  }
  return null
}

function defaultConfig(): CryptoFifteenMinuteThresholdServiceConfig {
  return { asset: 'ETH', strategyKey: 'crypto_15m_eth_75c_v2_additive', prewarmMinute: 9, takeoverMinutes: [10, 11, 12, 13, 14], additiveTakeoverMinutes: [11, 12, 13, 14], targetPrice: .75, orderAmountUsd: 1.10, maxSpendUsd: 1.10, realOrdersEnabled: false, retryOnRejectedEnabled: false, retryMinPrice: .50, retryMaxPrice: .80, pulseIntervalMs: 1_000, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000 }
}

/**
 * Per-asset production shell. The state machine owns fallback semantics;
 * this layer only discovers the market, maintains executable best asks, and
 * submits capped FAKs for distinct same-direction entries. The durable ledger
 * owns the per-market direction lock; this avoids opposing positions after a
 * process restart.
 */
export class CryptoFifteenMinuteThresholdService {
  private readonly config: CryptoFifteenMinuteThresholdServiceConfig
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly submitOrder: NonNullable<ServiceDependencies['submitOrder']>
  private readonly warmExecution: NonNullable<ServiceDependencies['warmExecution']>
  private readonly isTradingAllowed: NonNullable<ServiceDependencies['isTradingAllowed']>
  private readonly tradingEligibility: TradingEligibilityCache | null
  private readonly onStatus: NonNullable<ServiceDependencies['onStatus']>
  private session: RuntimeSession | null = null
  private activeWindowStartMs: number | null = null
  private pulseTimer: NodeJS.Timeout | null = null
  private socket: WebSocket | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
  private preparing = false
  private pulsing = false
  private stopped = true

  constructor(config: Partial<CryptoFifteenMinuteThresholdServiceConfig> = {}, dependencies: ServiceDependencies = {}) {
    this.config = { ...defaultConfig(), ...config }
    this.fetchImpl = dependencies.fetchImpl ?? fetch
    this.now = dependencies.now ?? Date.now
    this.submitOrder = dependencies.submitOrder ?? placePolymarketFakOrder
    this.warmExecution = dependencies.warmExecution ?? warmPolymarketV2Execution
    this.isTradingAllowed = dependencies.isTradingAllowed ?? (() => this.fetchTradingAllowed())
    this.tradingEligibility = dependencies.isTradingAllowed ? null : new TradingEligibilityCache(this.isTradingAllowed)
    this.onStatus = dependencies.onStatus ?? ((status) => console.log(`[CRYPTO-15M-${status.asset}]`, status))
    if (this.config.prewarmMinute < 1 || this.config.prewarmMinute >= this.config.takeoverMinutes[0]!) throw new Error('prewarmMinute must precede the first takeover')
    if (!Number.isFinite(this.config.orderAmountUsd) || this.config.orderAmountUsd <= 0
      || !Number.isFinite(this.config.maxSpendUsd) || this.config.maxSpendUsd < this.config.orderAmountUsd) throw new Error('invalid order amount/max spend')
    if (!this.config.strategyKey.trim()) throw new Error('strategyKey is required')
    if (!Number.isFinite(this.config.retryMinPrice) || !Number.isFinite(this.config.retryMaxPrice)
      || this.config.retryMinPrice <= 0 || this.config.retryMaxPrice >= 1 || this.config.retryMinPrice > this.config.retryMaxPrice) throw new Error('invalid retry price range')
  }

  async start() {
    if (!this.stopped) return
    if (this.config.realOrdersEnabled) await this.tradingEligibility?.preflight()
    this.stopped = false
    await this.pulse()
    this.pulseTimer = setInterval(() => { void this.pulse() }, this.config.pulseIntervalMs)
  }
  stop() { this.stopped = true; if (this.pulseTimer) clearInterval(this.pulseTimer); if (this.reconnectTimer) clearTimeout(this.reconnectTimer); this.pulseTimer = null; this.reconnectTimer = null; this.socket?.close(); this.socket = null }
  getStatuses() { return this.session ? [this.statusFor(this.session)] : [] }

  async pulse() {
    if (this.stopped || this.pulsing) return
    if (this.config.realOrdersEnabled) this.tradingEligibility?.refreshInBackground()
    this.pulsing = true
    try {
      const nowMs = this.now(); const windowStartMs = currentWindowStart(nowMs)
      if (this.activeWindowStartMs !== windowStartMs) { this.activeWindowStartMs = windowStartMs; this.session = null; this.socket?.close(); this.socket = null }
      if (minuteOfWindow(nowMs) >= this.config.prewarmMinute && !this.session && !this.preparing) await this.prepareCurrentWindow(windowStartMs)
      if (!this.session) return
      await this.refreshCheckpointBooks(this.session, this.now())
      this.advance(this.session, this.now())
    } finally { this.pulsing = false }
  }

  private async prepareCurrentWindow(windowStartMs: number) {
    this.preparing = true
    try {
      const market = await this.discoverMarket(windowStartMs)
      if (!market || this.session) return
      const session: RuntimeSession = {
        engine: new CryptoFifteenMinuteAdditiveThresholdEngine(market, this.config),
        lastEntry: null, lastError: null, refreshedCheckpointAtMs: new Set(),
        lockedOutcome: cryptoFifteenMinuteThresholdRepository.lockedOutcome(market.conditionId, this.config.strategyKey),
        pendingEntries: [], processingEntries: false,
      }
      this.session = session
      await this.hydrateBooks(session)
      // V2 metadata/authentication warm-up is deliberately outside the entry
      // path. It is a no-op unless its explicit environment flag is enabled.
      if (this.config.realOrdersEnabled) {
        void this.warmExecution({ conditionId: market.conditionId }).catch((error) => {
          if (this.session !== session) return
          session.lastError = `v2 execution warm-up failed: ${errorMessage(error)}`
          this.publish(session)
        })
      }
      this.connectMarketFeed()
      this.publish(session)
    } catch (error) { console.error(`[CRYPTO-15M-${this.config.asset}] preparation failed`, error) } finally { this.preparing = false }
  }

  private async discoverMarket(windowStartMs: number) {
    const params = new URLSearchParams({ series_id: FIFTEEN_MINUTE_SERIES_IDS[this.config.asset], closed: 'false', limit: '100', order: 'endDate', ascending: 'true' })
    const response = await this.fetchImpl(`${GAMMA_EVENTS_API}?${params}`)
    if (!response.ok) throw new Error(`${this.config.asset} Gamma discovery returned HTTP ${response.status}`)
    return selectCryptoFifteenMinuteMarket(this.config.asset, await response.json(), windowStartMs)
  }
  private async hydrateBooks(session: RuntimeSession) { await Promise.all([this.hydrateBook(session, 'UP', session.engine.market.upTokenId), this.hydrateBook(session, 'DOWN', session.engine.market.downTokenId)]) }
  private async hydrateBook(session: RuntimeSession, outcome: CryptoFifteenMinuteOutcome, tokenId: string) {
    const response = await this.fetchImpl(`${CLOB_BOOK_API}?token_id=${encodeURIComponent(tokenId)}`)
    if (!response.ok) throw new Error(`${this.config.asset} ${outcome} book returned HTTP ${response.status}`)
    const payload: unknown = await response.json(); const asks = payload && typeof payload === 'object' ? (payload as { asks?: unknown }).asks : null
    session.engine.updateAsk(outcome, extractBestAsk(asks), this.now())
  }
  private async refreshCheckpointBooks(session: RuntimeSession, nowMs: number) {
    const checkpointAtMs = session.engine.nextTakeoverAtMsList.find((value) => !session.refreshedCheckpointAtMs.has(value)
      && nowMs >= value && nowMs <= value + this.config.maxSnapshotDelayMs)
    if (checkpointAtMs == null) return
    try { await this.hydrateBooks(session); session.refreshedCheckpointAtMs.add(checkpointAtMs) } catch (error) { session.lastError = error instanceof Error ? error.message : String(error) }
  }
  private connectMarketFeed() {
    const session = this.session; if (!session || this.stopped) return
    const ids = [session.engine.market.upTokenId, session.engine.market.downTokenId]
    this.socket?.close(); const socket = new WebSocket(CLOB_MARKET_WS); this.socket = socket
    socket.on('open', () => { if (this.socket === socket && !this.stopped) socket.send(JSON.stringify({ assets_ids: ids, type: 'market' })) })
    socket.on('message', (data) => this.handleWsMessage(data.toString()))
    socket.on('error', (error) => console.error(`[CRYPTO-15M-${this.config.asset}] CLOB websocket error`, error))
    socket.on('close', () => { if (this.socket === socket && !this.stopped) this.reconnectTimer = setTimeout(() => this.connectMarketFeed(), 5_000) })
  }
  private handleWsMessage(raw: string) {
    let payload: unknown; try { payload = JSON.parse(raw) } catch { return }
    for (const message of Array.isArray(payload) ? payload : [payload]) {
      if (!message || typeof message !== 'object') continue
      const record = message as Record<string, unknown>; const type = String(record.event_type ?? record.type ?? '')
      if (type === 'book' || Array.isArray(record.asks)) this.updateTokenAsk(String(record.asset_id ?? record.assetId ?? ''), extractBestAsk(record.asks))
      else if (type === 'best_bid_ask') this.updateTokenAsk(String(record.asset_id ?? record.assetId ?? ''), numberValue(record.best_ask))
      else if (type === 'price_change') for (const change of (Array.isArray(record.price_changes) ? record.price_changes : Array.isArray(record.changes) ? record.changes : [])) {
        if (change && typeof change === 'object') { const item = change as Record<string, unknown>; const ask = numberValue(item.best_ask); if (ask != null) this.updateTokenAsk(String(item.asset_id ?? item.assetId ?? ''), ask) }
      }
    }
  }
  private updateTokenAsk(tokenId: string, ask: number | null) {
    const session = this.session; if (!session || !tokenId) return
    const market = session.engine.market
    if (tokenId === market.upTokenId) session.engine.updateAsk('UP', ask, this.now())
    else if (tokenId === market.downTokenId) session.engine.updateAsk('DOWN', ask, this.now())
    else return
    this.advance(session, this.now())
  }
  private advance(session: RuntimeSession, nowMs: number) {
    const entries = session.engine.advance(nowMs)
    if (entries.length) {
      session.pendingEntries.push(...entries)
      void this.drainEntries(session)
    }
    this.publish(session)
  }
  private async drainEntries(session: RuntimeSession) {
    if (session.processingEntries) return
    session.processingEntries = true
    try {
      while (session.pendingEntries.length) {
        const entry = session.pendingEntries.shift()!
        session.lastEntry = entry
        await this.handleEntry(session, entry)
      }
    } finally { session.processingEntries = false; this.publish(session) }
  }
  private attemptKey(entry: FifteenMinuteAdditiveEntry) {
    return `${entry.conditionId}:${entry.outcome}:${entry.crossedAtMs}:${entry.targetPrice.toFixed(6)}`
  }
  private attemptInput(session: RuntimeSession, entry: FifteenMinuteAdditiveEntry) {
    const market = session.engine.market
    return {
      attemptKey: this.attemptKey(entry), asset: market.asset, strategyKey: this.config.strategyKey,
      conditionId: market.conditionId, eventSlug: market.eventSlug, tokenId: entry.tokenId, outcome: entry.outcome,
      monitorKey: entry.monitorKey, checkpointMinute: entry.takeoverMinute,
      windowStartAt: new Date(market.windowStartMs).toISOString(), windowEndAt: new Date(market.windowEndMs).toISOString(),
      snapshots: session.engine.currentSnapshots, entry,
      requestedShares: this.config.orderAmountUsd / entry.targetPrice,
      requestedNotionalUsd: this.config.orderAmountUsd, maxSpendUsd: this.config.maxSpendUsd, maxPrice: entry.targetPrice,
    }
  }
  private completeEntry(session: RuntimeSession | { engine: CryptoFifteenMinuteAdditiveThresholdEngine | CryptoFifteenMinuteThresholdEngine }, entry: FifteenMinuteAdditiveEntry | FifteenMinuteThresholdEntry, status: 'paper_entry' | 'order_submitted' | 'order_rejected' | 'opposite_suppressed') {
    if (session.engine instanceof CryptoFifteenMinuteAdditiveThresholdEngine) session.engine.completeEntry(entry as FifteenMinuteAdditiveEntry, status)
    else session.engine.completeEntry(status === 'opposite_suppressed' ? 'order_rejected' : status)
  }
  private async handleEntry(session: RuntimeSession, entry: FifteenMinuteAdditiveEntry) {
    let claimed = false; let accepted: unknown = undefined
    const input = this.attemptInput(session, entry)
    try {
      if (session.lockedOutcome && session.lockedOutcome !== entry.outcome) {
        cryptoFifteenMinuteThresholdRepository.recordSuppressedAttempt(input, 'suppressed_opposite', `direction ${session.lockedOutcome} was already claimed in this market`)
        this.completeEntry(session, entry, 'opposite_suppressed')
        return
      }
      if (!this.config.realOrdersEnabled) {
        session.lockedOutcome ??= entry.outcome
        this.completeEntry(session, entry, 'paper_entry')
        return
      }
      const market = session.engine.market
      if (!cryptoFifteenMinuteThresholdRepository.claimAttempt(input).claimed) {
        this.completeEntry(session, entry, 'order_rejected')
        session.lastError = `duplicate signal claim blocked: ${input.attemptKey}`
        return
      }
      claimed = true
      session.lockedOutcome ??= entry.outcome
      const allowed = this.tradingEligibility ? this.tradingEligibility.canSubmit() : await this.isTradingAllowed()
      if (!allowed) throw new Error('geographic eligibility check did not permit trading')
      const orderInput = { tokenId: entry.tokenId, amount: this.config.orderAmountUsd, maxSpend: this.config.maxSpendUsd, maxPrice: entry.targetPrice }
      try {
        accepted = await this.submitOrder(orderInput)
      } catch (firstAttemptError) {
        if (!this.config.retryOnRejectedEnabled || !isDefinitiveCLOBRejection(firstAttemptError) || this.now() >= market.windowEndMs) throw firstAttemptError
        let retryAsk: number | null
        try {
          retryAsk = await this.fetchBestAsk(entry.tokenId)
        } catch (retryQuoteError) {
          throw new Error(`initial CLOB rejection; retry price unavailable: ${errorMessage(retryQuoteError)}`)
        }
        if (!isRetryAskInRange(retryAsk, this.config.retryMinPrice, this.config.retryMaxPrice)) {
          throw new Error(`initial CLOB rejection; retry skipped because fresh best ask ${retryAsk == null ? 'unavailable' : (retryAsk * 100).toFixed(2) + 'c'} is outside ${(this.config.retryMinPrice * 100).toFixed(0)}-${(this.config.retryMaxPrice * 100).toFixed(0)}c`)
        }
        const confirmedRetryAsk = retryAsk as number
        if (this.now() >= market.windowEndMs) throw new Error('initial CLOB rejection; retry skipped because market window ended')
        const retryInput = { ...orderInput, maxPrice: confirmedRetryAsk }
        if (!cryptoFifteenMinuteThresholdRepository.recordAttemptRetry(input.attemptKey, confirmedRetryAsk)) {
          throw new Error('initial CLOB rejection; retry audit update failed')
        }
        session.lastError = `initial CLOB rejection; retrying once at fresh best ask ${(confirmedRetryAsk * 100).toFixed(2)}c`
        this.publish(session)
        try {
          accepted = await this.submitOrder(retryInput)
          session.lastError = null
        } catch (retryError) {
          throw new Error(`initial CLOB rejection at maxPrice=${orderInput.maxPrice}; immediate retry failed at maxPrice=${retryInput.maxPrice}: ${errorMessage(retryError)}`)
        }
      }
      if (!cryptoFifteenMinuteThresholdRepository.markAttemptSubmitted(input.attemptKey, accepted, extractOrderId(accepted))) {
        session.lastError = 'FAK accepted, but audit finalisation failed; manual reconciliation required'
      }
      this.completeEntry(session, entry, 'order_submitted')
    } catch (error) {
      session.lastError = error instanceof Error ? error.message : String(error)
      if (claimed && accepted === undefined) {
        if (isDefinitiveCLOBRejection(error)) cryptoFifteenMinuteThresholdRepository.markAttemptRejected(input.attemptKey, session.lastError)
        else cryptoFifteenMinuteThresholdRepository.markAttemptUncertain(input.attemptKey, session.lastError)
      }
      this.completeEntry(session, entry, accepted === undefined ? 'order_rejected' : 'order_submitted')
    } finally { this.publish(session) }
  }
  private async fetchBestAsk(tokenId: string) {
    const response = await this.fetchImpl(`${CLOB_BOOK_API}?token_id=${encodeURIComponent(tokenId)}`)
    if (!response.ok) throw new Error(`retry CLOB book returned HTTP ${response.status}`)
    const payload: unknown = await response.json()
    const asks = payload && typeof payload === 'object' ? (payload as { asks?: unknown }).asks : null
    return extractBestAsk(asks)
  }
  private async fetchTradingAllowed() { const response = await this.fetchImpl('https://polymarket.com/api/geoblock'); if (!response.ok) throw new Error(`geoblock check returned HTTP ${response.status}`); const payload: unknown = await response.json(); const record = payload && typeof payload === 'object' ? payload as Record<string, unknown> : null; return !!record && record.blocked !== true && record.geoBlocked !== true && record.isBlocked !== true }
  private statusFor(session: RuntimeSession): CryptoFifteenMinuteSessionStatus { const market = session.engine.market; return { asset: market.asset, strategyKey: this.config.strategyKey, eventSlug: market.eventSlug, conditionId: market.conditionId, windowStartAt: new Date(market.windowStartMs).toISOString(), windowEndAt: new Date(market.windowEndMs).toISOString(), engineStatus: session.engine.currentStatus, snapshots: session.engine.currentSnapshots, upAsk: session.engine.getQuote('UP').ask, downAsk: session.engine.getQuote('DOWN').ask, lastEntry: session.lastEntry ? { ...session.lastEntry } : null, lastError: session.lastError } }
  private publish(session: RuntimeSession) { this.onStatus(this.statusFor(session)) }
}
