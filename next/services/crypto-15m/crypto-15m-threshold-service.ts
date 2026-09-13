import WebSocket from 'ws'

import { cryptoFifteenMinuteThresholdRepository } from '@/database/repositories/crypto-15m-threshold-repository'
import { strategyRuntimeControlRepository } from '@/database/repositories/strategy-runtime-control-repository'
import { placePolymarketFakOrder, placePolymarketSellFakOrder, reconcilePolymarketOrder, resolvePolymarketUserWsCredentials, warmPolymarketV2Execution } from '@/services/polymarket/fak-order-client'
import { isDefinitiveCLOBRejection, isRetryAskInRange } from '@/services/polymarket/fak-retry'
import { TradingEligibilityCache } from '@/services/polymarket/trading-eligibility-cache'
import {
  CryptoFifteenMinuteAdditiveThresholdEngine,
  CryptoFifteenMinuteBidirectionalReversalEngine,
  CryptoFifteenMinuteSingleEntryHoldEngine,
  type CryptoFifteenMinuteAsset,
  type CryptoFifteenMinuteMarket,
  type CryptoFifteenMinuteOutcome,
  type FifteenMinuteThresholdEntry,
  type FifteenMinuteThresholdStatus,
  type FifteenMinuteAdditiveEntry,
  type FifteenMinuteAdditiveSnapshot,
  type FifteenMinuteBidirectionalReversalEntry,
  type FifteenMinuteSingleEntryHoldEntry,
} from './threshold-engine'
import { CryptoFifteenMinuteReversalController, type ReversalAuditEvent, type ReversalPosition, type UserOrderUpdate, type UserTradeFill } from './reversal-position-controller'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CLOB_BOOK_API = 'https://clob.polymarket.com/book'
const CLOB_MARKET_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'
const CLOB_USER_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/user'
const FIFTEEN_MINUTE_SERIES_IDS: Record<CryptoFifteenMinuteAsset, string> = { BTC: '10192', ETH: '10191' }
const WINDOW_MS = 15 * 60_000

type GammaMarket = { conditionId?: string; endDate?: string; active?: boolean; closed?: boolean; acceptingOrders?: boolean; outcomes?: string | unknown[]; clobTokenIds?: string | unknown[] }
type GammaEvent = { slug?: string; endDate?: string; active?: boolean; closed?: boolean; markets?: GammaMarket[] }
type BookLevel = { price?: number | string }

export type CryptoFifteenMinuteThresholdServiceConfig = {
  asset: CryptoFifteenMinuteAsset
  strategyKey: string
  prewarmMinute: number
  /** Fully independent checkpoint monitors; production uses [10, 11, 12, 13]. */
  takeoverMinutes: number[]
  targetPrice: number
  /** Continuous 14:00--15:00 reversal fallback threshold. */
  finalMinuteTargetPrice: number
  /** Reverse-liquidation SELL floor: latest best bid minus this dollar value. */
  reversalSellSlippage: number
  /** Total all-in USD budget for one BUY FAK, including fees. */
  orderAmountUsd: number
  maxSpendUsd: number
  /** Signed BUY FAK ceiling. The signal threshold remains in targetPrice. */
  buyMaxPrice: number
  realOrdersEnabled: boolean
  /** One bounded retry after a definite CLOB rejection, never after uncertainty. */
  retryOnRejectedEnabled: boolean
  retryMinPrice: number
  retryMaxPrice: number
  pulseIntervalMs: number
  maxSnapshotDelayMs: number
  maxSnapshotQuoteAgeMs: number
  /** Legacy checkpoints, the historical two-direction reversal, or one BUY held to settlement. */
  strategyMode: 'additive_checkpoints' | 'bidirectional_reversal' | 'single_entry_hold'
  /** Signal semantics are unchanged; only the selected BUY token is inverted. */
  holdEntrySide?: 'signal' | 'opposite'
  /** Required for either independent-start strategy mode; ignored by legacy checkpoints. */
  bidirectionalStartMinute: number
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
  upBid: number | null
  downBid: number | null
  /** Strategy-owned, User-WS-confirmed shares only; not an account-wide position. */
  reversalPositions: ReversalPosition[]
  lastEntry: FifteenMinuteThresholdEntry | null
  lastError: string | null
  strategyRunning: boolean
  executionReady?: boolean
  userFeedHealthy?: boolean
  reconciliationRequired?: boolean
}

type ServiceDependencies = {
  createWebSocket?: (url: string) => WebSocket
  fetchImpl?: typeof fetch
  now?: () => number
  submitOrder?: (input: { tokenId: string; amount: number; maxSpend: number; maxPrice: number }, guard?: { conditionId: string; deadlineMs: number; beforeSubmit: () => void }) => Promise<unknown>
  isUserFeedHealthy?: () => boolean
  submitSell?: (input: { tokenId: string; shares: number; minPrice: number }) => Promise<unknown>
  warmExecution?: (input: { conditionId: string }) => Promise<unknown>
  resolveUserWsCredentials?: () => Promise<{ apiKey: string; secret: string; passphrase: string }>
  isTradingAllowed?: () => Promise<boolean>
  onStatus?: (status: CryptoFifteenMinuteSessionStatus) => void
  /** Live workers provide an in-memory lookup; this callback must not perform I/O. */
  isStrategyRunning?: (strategyKey: string) => boolean
  /** Persist the Worker ready acknowledgement before the first live pulse. */
  onReadyToTrade?: () => void
}
type RuntimeSession = {
  keepForFills?: boolean
  executionReady?: boolean
  reconciliationRequired?: boolean
  engine: FifteenMinuteSignalEngine
  lastError: string | null
  lastEntry: FifteenMinuteSignalEntry | null
  refreshedCheckpointAtMs: Set<number>
  pendingEntries: FifteenMinuteSignalEntry[]
  processingEntries: boolean
  bestBids: Record<CryptoFifteenMinuteOutcome, number | null>
  reversal: CryptoFifteenMinuteReversalController
}

type FifteenMinuteSignalEntry = FifteenMinuteAdditiveEntry | FifteenMinuteBidirectionalReversalEntry | FifteenMinuteSingleEntryHoldEntry
type FifteenMinuteSignalEngine = Pick<CryptoFifteenMinuteAdditiveThresholdEngine,
  'market' | 'currentStatus' | 'currentSnapshots' | 'nextTakeoverAtMsList' | 'getQuote' | 'updateAsk'> & {
  advance(nowMs: number): FifteenMinuteSignalEntry[]
  completeEntry(entry: FifteenMinuteSignalEntry, status: 'paper_entry' | 'order_submitted' | 'order_rejected' | 'control_suppressed'): void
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
function extractBestBid(levels: unknown) {
  if (!Array.isArray(levels)) return null
  const bids = levels.map((level) => numberValue((level as BookLevel | null)?.price)).filter((price): price is number => price != null && price > 0 && price < 1)
  return bids.length ? Math.max(...bids) : null
}
function normalizeUserShares(value: unknown) {
  const shares = numberValue(value)
  if (shares == null || shares <= 0) return null
  return shares > 100_000 ? shares / 1_000_000 : shares
}
function uniqueStrings(values: unknown[]) {
  return Array.from(new Set(values.filter((value): value is string => typeof value === 'string' && value.length > 0)))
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
export { isDefinitiveCLOBRejection, isRetryAskInRange } from '@/services/polymarket/fak-retry'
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
  return { asset: 'ETH', strategyKey: 'crypto_15m_eth_75c_v3_final_reversal', prewarmMinute: 9, takeoverMinutes: [10, 11, 12, 13], targetPrice: .75, finalMinuteTargetPrice: .60, reversalSellSlippage: .20, orderAmountUsd: 1.10, maxSpendUsd: 1.10, buyMaxPrice: .75, realOrdersEnabled: false, retryOnRejectedEnabled: false, retryMinPrice: .50, retryMaxPrice: .80, pulseIntervalMs: 1_000, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000, strategyMode: 'additive_checkpoints', bidirectionalStartMinute: 12 }
}

/**
 * Per-asset production shell. The state machine owns checkpoint semantics;
 * this layer only discovers the market, maintains executable best asks, and
 * submits capped FAKs for distinct threshold entries.  The durable ledger
 * owns crossing-level idempotency, while UP and DOWN remain independent
 * strategy signals within the same market.
 */
export class CryptoFifteenMinuteThresholdService {
  private readonly config: CryptoFifteenMinuteThresholdServiceConfig
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly submitOrder: NonNullable<ServiceDependencies['submitOrder']>
  private readonly submitSell: NonNullable<ServiceDependencies['submitSell']>
  private readonly warmExecution: NonNullable<ServiceDependencies['warmExecution']>
  private readonly resolveUserWsCredentials: NonNullable<ServiceDependencies['resolveUserWsCredentials']>
  private readonly isTradingAllowed: NonNullable<ServiceDependencies['isTradingAllowed']>
  private readonly tradingEligibility: TradingEligibilityCache | null
  private readonly onStatus: NonNullable<ServiceDependencies['onStatus']>
  private readonly isStrategyRunning: NonNullable<ServiceDependencies['isStrategyRunning']>
  private readonly onReadyToTrade: NonNullable<ServiceDependencies['onReadyToTrade']>
  private readonly createWebSocket: (url: string) => WebSocket
  private readonly isUserFeedHealthy: () => boolean
  private session: RuntimeSession | null = null
  private activeWindowStartMs: number | null = null
  private pulseTimer: NodeJS.Timeout | null = null
  private socket: WebSocket | null = null
  private userSocket: WebSocket | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
  private userReconnectTimer: NodeJS.Timeout | null = null
  private userHeartbeatTimer: NodeJS.Timeout | null = null
  private userWsCredentials: { apiKey: string; secret: string; passphrase: string } | null = null
  private preparing = false
  private pulsing = false
  private stopped = true
  private readonly holdSessions = new Map<string, RuntimeSession>()
  private userFeedLastPongMs = 0
  private startupSuppressedWindow: number | null = null
  private readonly pendingHoldSeals = new Map<string, ReturnType<CryptoFifteenMinuteThresholdService['attemptInput']>>()
  private readonly pendingHoldEvents = new Map<string, Parameters<typeof cryptoFifteenMinuteThresholdRepository.recordReversalEvent>[0]>()

  constructor(config: Partial<CryptoFifteenMinuteThresholdServiceConfig> = {}, dependencies: ServiceDependencies = {}) {
    const defaults = defaultConfig()
    // Callers that have not opted into a wider execution ceiling keep their
    // existing behaviour: the signed ceiling remains the signal threshold.
    this.config = { ...defaults, ...config, buyMaxPrice: config.buyMaxPrice ?? config.targetPrice ?? defaults.buyMaxPrice }
    this.fetchImpl = dependencies.fetchImpl ?? fetch
    this.now = dependencies.now ?? Date.now
    this.submitOrder = dependencies.submitOrder ?? placePolymarketFakOrder
    this.submitSell = dependencies.submitSell ?? placePolymarketSellFakOrder
    this.warmExecution = dependencies.warmExecution ?? warmPolymarketV2Execution
    this.resolveUserWsCredentials = dependencies.resolveUserWsCredentials ?? resolvePolymarketUserWsCredentials
    this.isTradingAllowed = dependencies.isTradingAllowed ?? (() => this.fetchTradingAllowed())
    this.tradingEligibility = dependencies.isTradingAllowed ? null : new TradingEligibilityCache(this.isTradingAllowed)
    this.onStatus = dependencies.onStatus ?? ((status) => console.log(`[CRYPTO-15M-${status.asset}]`, status))
    this.isStrategyRunning = dependencies.isStrategyRunning ?? (() => true)
    this.onReadyToTrade = dependencies.onReadyToTrade ?? (() => {})
    this.createWebSocket = dependencies.createWebSocket ?? (url => new WebSocket(url))
    this.isUserFeedHealthy = dependencies.isUserFeedHealthy ?? (() => this.userSocket?.readyState === WebSocket.OPEN
      && this.userFeedLastPongMs > 0 && this.now() - this.userFeedLastPongMs <= 30_000)
    const firstSignalMinute = this.config.strategyMode !== 'additive_checkpoints'
      ? this.config.bidirectionalStartMinute : this.config.takeoverMinutes[0]!
    if (this.config.prewarmMinute < 1 || this.config.prewarmMinute >= firstSignalMinute) throw new Error('prewarmMinute must precede the first takeover')
    if (this.config.strategyMode !== 'additive_checkpoints' && this.config.strategyMode !== 'bidirectional_reversal' && this.config.strategyMode !== 'single_entry_hold') throw new Error('invalid strategyMode')
    if (this.config.strategyMode !== 'additive_checkpoints'
      && (!Number.isInteger(this.config.bidirectionalStartMinute) || this.config.bidirectionalStartMinute < 1 || this.config.bidirectionalStartMinute >= 15)) throw new Error('invalid bidirectionalStartMinute')
    if (!Number.isFinite(this.config.orderAmountUsd) || this.config.orderAmountUsd <= 0
      || !Number.isFinite(this.config.maxSpendUsd) || this.config.maxSpendUsd < this.config.orderAmountUsd) throw new Error('invalid order amount/max spend')
    if (this.config.holdEntrySide != null && this.config.holdEntrySide !== 'signal' && this.config.holdEntrySide !== 'opposite') throw new Error('invalid hold entry side')
    if (this.config.holdEntrySide === 'opposite' && this.config.strategyMode !== 'single_entry_hold') throw new Error('opposite entry requires single_entry_hold')
    const minimumBuyCap = this.config.holdEntrySide === 'opposite' ? 1 - this.config.targetPrice : Math.max(this.config.targetPrice, this.config.finalMinuteTargetPrice)
    if (!Number.isFinite(this.config.buyMaxPrice) || this.config.buyMaxPrice <= 0 || this.config.buyMaxPrice >= 1
      || this.config.buyMaxPrice < minimumBuyCap) throw new Error('invalid buy max price')
    if (!Number.isFinite(this.config.reversalSellSlippage) || this.config.reversalSellSlippage < 0 || this.config.reversalSellSlippage >= 1) throw new Error('invalid reversal sell slippage')
    if (!this.config.strategyKey.trim()) throw new Error('strategyKey is required')
    if (!Number.isFinite(this.config.retryMinPrice) || !Number.isFinite(this.config.retryMaxPrice)
      || this.config.retryMinPrice <= 0 || this.config.retryMaxPrice >= 1 || this.config.retryMinPrice > this.config.retryMaxPrice) throw new Error('invalid retry price range')
  }

  async start() {
    if (!this.stopped) return
    await this.preflightExecution()
    if (this.config.realOrdersEnabled) this.onReadyToTrade()
    await this.startAfterReady()
  }

  /** Complete credential and eligibility checks without permitting a pulse. */
  async preflightExecution() {
    if (!this.config.realOrdersEnabled) return
    if (!this.userWsCredentials) this.userWsCredentials = await this.resolveUserWsCredentials()
    await this.tradingEligibility?.preflight()
  }

  /** Start only after the Worker has persisted its shared ready acknowledgement. */
  async startAfterReady() {
    if (!this.stopped) return
    if (this.config.realOrdersEnabled && !this.userWsCredentials) throw new Error('live execution was not preflighted')
    this.stopped = false
    if (this.config.strategyMode === 'single_entry_hold' && minuteOfWindow(this.now()) >= this.config.bidirectionalStartMinute) {
      // We cannot reconstruct crossings missed before this process started,
      // including a suppression whose database write failed before a restart.
      this.startupSuppressedWindow = currentWindowStart(this.now())
    }
    await this.pulse()
    this.pulseTimer = setInterval(() => { void this.pulse() }, this.config.pulseIntervalMs)
  }
  stop() {
    this.stopped = true
    if (this.pulseTimer) clearInterval(this.pulseTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.userReconnectTimer) clearTimeout(this.userReconnectTimer)
    if (this.userHeartbeatTimer) clearInterval(this.userHeartbeatTimer)
    this.pulseTimer = null; this.reconnectTimer = null; this.userReconnectTimer = null; this.userHeartbeatTimer = null
    this.socket?.close(); this.socket = null
    this.userSocket?.close(); this.userSocket = null
  }
  getStatuses() {
    if (this.config.strategyMode === 'single_entry_hold') return Array.from(this.holdSessions.values(), session => this.statusFor(session))
    return this.session ? [this.statusFor(this.session)] : []
  }

  async pulse() {
    if (this.stopped || this.pulsing) return
    if (this.config.realOrdersEnabled) this.tradingEligibility?.refreshInBackground()
    this.pulsing = true
    try {
      for (const [key, input] of Array.from(this.pendingHoldSeals)) {
        try {
          cryptoFifteenMinuteThresholdRepository.sealSingleEntryHoldMarket(input)
          this.pendingHoldSeals.delete(key)
        } catch { /* Entry remains disabled until suppression is durable. */ }
      }
      for (const [key, input] of Array.from(this.pendingHoldEvents)) {
        try {
          if (cryptoFifteenMinuteThresholdRepository.recordReversalEvent(input)) this.pendingHoldEvents.delete(key)
        } catch { /* Keep final fill evidence for the next background pulse. */ }
      }
      const nowMs = this.now(); const windowStartMs = currentWindowStart(nowMs)
      if (this.activeWindowStartMs !== windowStartMs) {
        if (this.config.strategyMode === 'single_entry_hold' && this.session && !this.session.keepForFills && !this.session.processingEntries) {
          this.holdSessions.delete(this.session.engine.market.conditionId)
        }
        this.activeWindowStartMs = windowStartMs; this.session = null
        this.socket?.close(); this.socket = null
        if (this.config.strategyMode !== 'single_entry_hold') { this.userSocket?.close(); this.userSocket = null }
      }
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
      const bestBids: RuntimeSession['bestBids'] = { UP: null, DOWN: null }
      const engine: FifteenMinuteSignalEngine = this.config.strategyMode === 'bidirectional_reversal'
        ? new CryptoFifteenMinuteBidirectionalReversalEngine(market, {
            startMinute: this.config.bidirectionalStartMinute,
            targetPrice: this.config.targetPrice,
            maxSnapshotQuoteAgeMs: this.config.maxSnapshotQuoteAgeMs,
          })
        : this.config.strategyMode === 'single_entry_hold'
          ? new CryptoFifteenMinuteSingleEntryHoldEngine(market, {
              entrySide: this.config.holdEntrySide,
              startMinute: this.config.bidirectionalStartMinute,
              targetPrice: this.config.targetPrice,
              maxSnapshotQuoteAgeMs: this.config.maxSnapshotQuoteAgeMs,
            })
        : new CryptoFifteenMinuteAdditiveThresholdEngine(market, this.config)
      const session = {
        engine,
        lastEntry: null, lastError: null, refreshedCheckpointAtMs: new Set(),
        pendingEntries: [], processingEntries: false, bestBids,
        reversal: null as unknown as CryptoFifteenMinuteReversalController,
      } as RuntimeSession
      session.reversal = new CryptoFifteenMinuteReversalController({
        requireConfirmedTrades: this.config.strategyMode === 'single_entry_hold',
        market, sellSlippage: this.config.reversalSellSlippage,
        getBestBid: (outcome) => bestBids[outcome],
        submitSell: ({ tokenId, shares, minPrice }) => this.submitSell({ tokenId, shares, minPrice }),
        onSellAccepted: ({ orderId, tokenId, requestedShares }) => {
          // User WS remains authoritative. This is a bounded recovery only for
          // a missed terminal event, so it is deliberately off the entry path.
          const timer = setTimeout(() => {
            if (this.session !== session || this.stopped) return
            void reconcilePolymarketOrder({ orderId, tokenId, attempts: 2, requestedShares })
              .then((result) => {
                if (this.session !== session || !result || typeof result !== 'object') return
                const record = result as { terminal?: unknown; filledShares?: unknown }
                if (record.terminal === true) session.reversal.markSellTerminal(orderId, numberValue(record.filledShares))
              })
              .catch((error) => {
                if (this.session !== session) return
                session.lastError = `reverse SELL reconciliation failed: ${errorMessage(error)}`
                this.publish(session)
              })
          }, 750)
          timer.unref?.()
        },
        onEvent: (event: ReversalAuditEvent) => {
          if (this.config.strategyMode === 'single_entry_hold') {
            const input = {
              asset: market.asset, strategyKey: this.config.strategyKey, conditionId: market.conditionId,
              eventSlug: market.eventSlug, tokenId: event.tokenId, outcome: event.outcome,
              eventType: event.type, orderId: event.orderId, tradeId: event.tradeId,
              shares: event.shares, price: event.price, minPrice: event.minPrice, error: event.error,
            }
            const key = `${market.conditionId}:${event.type}:${event.orderId}:${event.tradeId}`
            this.pendingHoldEvents.set(key, input)
            try {
              if (cryptoFifteenMinuteThresholdRepository.recordReversalEvent(input)) this.pendingHoldEvents.delete(key)
            } catch { /* Preserve the evidence in memory and retry in pulse. */ }
            return
          }
          // Local audit is intentionally best-effort; User WS remains the
          // position truth and no SQLite failure may delay a SELL FAK.
          try {
            cryptoFifteenMinuteThresholdRepository.recordReversalEvent({
              asset: market.asset, strategyKey: this.config.strategyKey, conditionId: market.conditionId,
              eventSlug: market.eventSlug, tokenId: event.tokenId, outcome: event.outcome,
              eventType: event.type, orderId: event.orderId, tradeId: event.tradeId,
              shares: event.shares, price: event.price, minPrice: event.minPrice, error: event.error,
            })
          } catch (error) {
            console.error(`[CRYPTO-15M-${this.config.asset}] reverse liquidation audit failed`, error)
          }
        },
        onError: (error) => {
          if (this.session !== session) return
          session.lastError = `reverse SELL FAK failed: ${errorMessage(error)}`
          this.publish(session)
        },
      })
      this.session = session
      if (this.config.strategyMode === 'single_entry_hold') this.holdSessions.set(market.conditionId, session)
      await this.hydrateBooks(session)
      // V2 metadata/authentication warm-up is deliberately outside the entry
      // path. It is a no-op unless its explicit environment flag is enabled.
      if (this.config.realOrdersEnabled) {
        if (this.config.strategyMode === 'single_entry_hold') {
          await this.warmExecution({ conditionId: market.conditionId })
          session.executionReady = true
        } else void this.warmExecution({ conditionId: market.conditionId }).catch((error) => {
          if (this.session !== session) return
          session.lastError = `v2 execution warm-up failed: ${errorMessage(error)}`
          this.publish(session)
        })
      }
      this.connectMarketFeed()
      if (this.config.realOrdersEnabled) this.connectUserFeed()
      this.publish(session)
    } catch (error) {
      if (this.config.strategyMode === 'single_entry_hold' && this.session?.engine.market.windowStartMs === windowStartMs) {
        this.holdSessions.delete(this.session.engine.market.conditionId)
        this.session = null
      }
      console.error(`[CRYPTO-15M-${this.config.asset}] preparation failed`, error)
    } finally { this.preparing = false }
  }

  private async discoverMarket(windowStartMs: number) {
    const params = new URLSearchParams({ series_id: FIFTEEN_MINUTE_SERIES_IDS[this.config.asset], closed: 'false', limit: '100', order: 'endDate', ascending: 'true' })
    const response = await this.fetchImpl(`${GAMMA_EVENTS_API}?${params}`)
    if (!response.ok) throw new Error(`${this.config.asset} Gamma discovery returned HTTP ${response.status}`)
    return selectCryptoFifteenMinuteMarket(this.config.asset, await response.json(), windowStartMs)
  }
  private async hydrateBooks(session: RuntimeSession) { await Promise.all([this.hydrateBook(session, 'UP', session.engine.market.upTokenId), this.hydrateBook(session, 'DOWN', session.engine.market.downTokenId)]) }
  private async hydrateBook(session: RuntimeSession, outcome: CryptoFifteenMinuteOutcome, tokenId: string) {
    const requestedAt = this.now()
    const response = await this.fetchImpl(`${CLOB_BOOK_API}?token_id=${encodeURIComponent(tokenId)}`)
    if (!response.ok) throw new Error(`${this.config.asset} ${outcome} book returned HTTP ${response.status}`)
    const payload: unknown = await response.json()
    const record = payload && typeof payload === 'object' ? payload as { asks?: unknown; bids?: unknown } : null
    if (this.config.strategyMode === 'single_entry_hold' && (session.engine.getQuote(outcome).updatedAtMs ?? -Infinity) > requestedAt) return
    session.bestBids[outcome] = extractBestBid(record?.bids)
    session.engine.updateAsk(outcome, extractBestAsk(record?.asks), this.config.strategyMode === 'single_entry_hold' ? requestedAt : this.now())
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
    this.socket?.close(); const socket = this.createWebSocket(CLOB_MARKET_WS); this.socket = socket
    socket.on('open', () => { if (this.socket === socket && !this.stopped) socket.send(JSON.stringify({ assets_ids: ids, type: 'market' })) })
    socket.on('message', (data) => { if (this.socket === socket && !this.stopped) this.handleWsMessage(data.toString()) })
    socket.on('error', (error) => console.error(`[CRYPTO-15M-${this.config.asset}] CLOB websocket error`, error))
    socket.on('close', () => { if (this.socket === socket && !this.stopped) this.reconnectTimer = setTimeout(() => this.connectMarketFeed(), 5_000) })
  }
  private connectUserFeed() {
    const session = this.session
    const hold = this.config.strategyMode === 'single_entry_hold'
    if ((!session && !(hold && this.holdSessions.size)) || this.stopped || !this.config.realOrdersEnabled) return
    const credentials = this.userWsCredentials
    if (!credentials) {
      if (session) { session.lastError = 'User WS credentials were not resolved during live start'; this.publish(session) }
      return
    }
    if (hold && this.userSocket && (this.userSocket.readyState === WebSocket.OPEN || this.userSocket.readyState === WebSocket.CONNECTING)) {
      if (this.userSocket.readyState === WebSocket.OPEN) this.userSocket.send(JSON.stringify({ operation: 'subscribe', markets: Array.from(this.holdSessions.keys()) }))
      return
    }
    this.userFeedLastPongMs = 0
    this.userSocket?.close()
    if (this.userHeartbeatTimer) clearInterval(this.userHeartbeatTimer)
    const socket = this.createWebSocket(CLOB_USER_WS)
    this.userSocket = socket
    socket.on('open', () => {
      if (this.userSocket !== socket || this.stopped || (!hold && this.session !== session)) return
      socket.send(JSON.stringify({ type: 'user', auth: credentials }))
      socket.send(JSON.stringify({ operation: 'subscribe', markets: hold ? Array.from(this.holdSessions.keys()) : [session!.engine.market.conditionId] }))
      if (hold) socket.send('PING')
      const connectedAtMs = this.now()
      this.userHeartbeatTimer = setInterval(() => {
        if (this.userSocket !== socket) return
        if (hold && this.now() - (this.userFeedLastPongMs || connectedAtMs) > 30_000) { socket.terminate(); return }
        // A close can race the interval tick. send() is then a no-op for our
        // state machine; the close handler reconnects the authenticated feed.
        try { socket.send('PING') } catch { /* socket is closing */ }
      }, 10_000)
    })
    socket.on('message', (data) => {
      if (this.userSocket !== socket || this.stopped) return
      const raw = data.toString()
      if (raw === 'PONG') { this.userFeedLastPongMs = this.now(); return }
      if (hold) {
        try {
          const error = JSON.parse(raw)
          if (error && typeof error === 'object' && !Array.isArray(error) && (error.error || error.event_type === 'error' || error.type === 'error')) {
            this.userFeedLastPongMs = 0
            socket.terminate()
            return
          }
        } catch { /* Ignore malformed messages; they cannot establish readiness. */ }
        for (const retained of Array.from(this.holdSessions.values())) this.handleUserWsMessage(retained, raw)
      } else this.handleUserWsMessage(session!, raw)
    })
    socket.on('error', (error) => console.error(`[CRYPTO-15M-${this.config.asset}] CLOB user websocket error`, error))
    socket.on('close', () => {
      if (this.userSocket !== socket) return
      this.userFeedLastPongMs = 0
      if (hold) {
        for (const retained of Array.from(this.holdSessions.values())) {
          if (!retained.lastEntry) continue
          retained.reconciliationRequired = true
          retained.lastError = 'User WS disconnected; missed fills require reconciliation'
          this.publish(retained)
        }
      }
      if (this.userHeartbeatTimer) clearInterval(this.userHeartbeatTimer)
      this.userHeartbeatTimer = null
      if (!this.stopped && (hold || this.session === session)) this.userReconnectTimer = setTimeout(() => this.connectUserFeed(), 2_000)
    })
  }
  private handleUserWsMessage(session: RuntimeSession, raw: string) {
    if (this.session !== session && !(this.config.strategyMode === 'single_entry_hold' && this.holdSessions.get(session.engine.market.conditionId) === session)) return
    let payload: unknown
    try { payload = JSON.parse(raw) } catch { return }
    for (const message of Array.isArray(payload) ? payload : [payload]) {
      if (!message || typeof message !== 'object') continue
      const record = message as Record<string, unknown>
      if (String(record.market ?? '') !== session.engine.market.conditionId) continue
      const eventType = String(record.event_type ?? record.type ?? '').toLowerCase()
      const tokenId = String(record.asset_id ?? record.assetId ?? '')
      if (!tokenId) continue
      if (eventType === 'trade') {
        // A hold BUY FAK is a taker order. Do not credit another order's maker
        // quantity or treat MATCHED/MINED/FAILED as a final successful fill.
        if (this.config.strategyMode === 'single_entry_hold' && String(record.status ?? '').toUpperCase() !== 'CONFIRMED') continue
        const shares = normalizeUserShares(record.size)
        const side = String(record.side ?? '').toUpperCase()
        const tradeId = String(record.id ?? '')
        const makerOrders = Array.isArray(record.maker_orders) ? record.maker_orders : []
        const orderIds = uniqueStrings([
          record.taker_order_id,
          record.order_id,
          ...makerOrders.map((value) => value && typeof value === 'object' ? (value as Record<string, unknown>).order_id : null),
        ])
        if (!tradeId || shares == null || (side !== 'BUY' && side !== 'SELL')) continue
        const fill: UserTradeFill = {
          tradeId, orderIds: this.config.strategyMode === 'single_entry_hold' ? uniqueStrings([record.taker_order_id]) : orderIds,
          tokenId, side, shares, price: numberValue(record.price), status: String(record.status ?? '').toUpperCase(),
        }
        session.reversal.ingestTrade(fill)
        if (this.config.strategyMode === 'single_entry_hold') this.publish(session)
      } else if (eventType === 'order') {
        const orderId = String(record.id ?? '')
        if (!orderId) continue
        const update: UserOrderUpdate = {
          orderId, tokenId, status: typeof record.status === 'string' ? record.status : null,
          sizeMatched: normalizeUserShares(record.size_matched),
        }
        session.reversal.ingestOrder(update)
      }
    }
  }
  private handleWsMessage(raw: string) {
    let payload: unknown; try { payload = JSON.parse(raw) } catch { return }
    const hold = this.config.strategyMode === 'single_entry_hold'
    for (const message of Array.isArray(payload) ? payload : [payload]) {
      if (!message || typeof message !== 'object') continue
      const record = message as Record<string, unknown>; const type = String(record.event_type ?? record.type ?? '')
      const at = hold ? numberValue(record.timestamp) : this.now()
      if (hold && (at == null || at > this.now() || this.now() - at > this.config.maxSnapshotQuoteAgeMs)) continue
      const update = (token: string, ask: number | null, bid: number | null) => this.updateTokenQuote(token, ask, bid, at!, hold)
      if (type === 'book' || Array.isArray(record.asks)) update(String(record.asset_id ?? record.assetId ?? ''), extractBestAsk(record.asks), extractBestBid(record.bids))
      else if (type === 'best_bid_ask') update(String(record.asset_id ?? record.assetId ?? ''), numberValue(record.best_ask), numberValue(record.best_bid))
      else if (type === 'price_change') for (const change of (Array.isArray(record.price_changes) ? record.price_changes : Array.isArray(record.changes) ? record.changes : [])) {
        if (change && typeof change === 'object') {
          const item = change as Record<string, unknown>
          const ask = numberValue(item.best_ask); const bid = numberValue(item.best_bid)
          if (ask != null || bid != null) update(String(item.asset_id ?? item.assetId ?? ''), ask, bid)
        }
      }
      // Apply both sides of a coalesced event before choosing its first side.
      if (hold && this.session) this.advance(this.session, this.now())
    }
  }
  private updateTokenQuote(tokenId: string, ask: number | null, bid: number | null, updatedAtMs = this.now(), deferAdvance = false) {
    const session = this.session; if (!session || !tokenId) return
    const market = session.engine.market
    if (tokenId === market.upTokenId) { session.engine.updateAsk('UP', ask, updatedAtMs); if (bid != null) session.bestBids.UP = bid }
    else if (tokenId === market.downTokenId) { session.engine.updateAsk('DOWN', ask, updatedAtMs); if (bid != null) session.bestBids.DOWN = bid }
    else return
    session.reversal.onBestBidChanged()
    if (!deferAdvance) this.advance(session, this.now())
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
  private attemptKey(entry: FifteenMinuteSignalEntry) {
    // New independent strategies must never collide with a legacy attempt in
    // the same market, even if their crossing happens to share a timestamp.
    const prefix = this.config.strategyMode !== 'additive_checkpoints' ? `${this.config.strategyKey}:` : ''
    return `${prefix}${entry.conditionId}:${entry.outcome}:${entry.crossedAtMs}:${entry.targetPrice.toFixed(6)}`
  }
  private attemptInput(session: RuntimeSession, entry: FifteenMinuteSignalEntry) {
    const market = session.engine.market
    return {
      attemptKey: this.attemptKey(entry), asset: market.asset, strategyKey: this.config.strategyKey,
      conditionId: market.conditionId, eventSlug: market.eventSlug, tokenId: entry.tokenId, outcome: entry.outcome,
      monitorKey: entry.monitorKey, checkpointMinute: entry.takeoverMinute,
      windowStartAt: new Date(market.windowStartMs).toISOString(), windowEndAt: new Date(market.windowEndMs).toISOString(),
      snapshots: session.engine.currentSnapshots, entry,
      requestedShares: this.config.orderAmountUsd / this.config.buyMaxPrice,
      requestedNotionalUsd: this.config.orderAmountUsd, maxSpendUsd: this.config.maxSpendUsd,
      // Preserve signal and execution constraints independently for audit.
      maxPrice: entry.targetPrice, executionMaxPrice: this.config.buyMaxPrice,
    }
  }
  private completeEntry(session: RuntimeSession, entry: FifteenMinuteSignalEntry, status: 'paper_entry' | 'order_submitted' | 'order_rejected' | 'control_suppressed') {
    session.engine.completeEntry(entry, status)
  }
  private suppressEntry(session: RuntimeSession, entry: FifteenMinuteSignalEntry, reason: string) {
    const input = this.attemptInput(session, entry)
    // A suppressed first signal is still consumed by this strategy. Without a
    // durable marker, a Worker restart followed by re-enable could turn a
    // later opposite crossing into an impermissible replacement entry.
    if (this.config.strategyMode === 'single_entry_hold') {
      try {
        cryptoFifteenMinuteThresholdRepository.sealSingleEntryHoldMarket(input)
      } catch (error) {
        this.pendingHoldSeals.set(input.conditionId, input)
        console.error(`[CRYPTO-15M-${this.config.asset}] single-entry suppression seal failed`, error)
      }
    }
    try {
      strategyRuntimeControlRepository.recordSuppression({
        eventKey: input.attemptKey, strategyKey: this.config.strategyKey, conditionId: entry.conditionId,
        outcome: entry.outcome, signalAt: new Date(entry.crossedAtMs).toISOString(), reason,
      })
    } catch (error) {
      console.error(`[CRYPTO-15M-${this.config.asset}] strategy suppression audit failed`, error)
    }
    session.lastError = reason
    this.completeEntry(session, entry, 'control_suppressed')
  }
  private async handleEntry(session: RuntimeSession, entry: FifteenMinuteSignalEntry) {
    let claimed = false; let accepted: unknown = undefined
    const input = this.attemptInput(session, entry)
    try {
      if (!this.config.realOrdersEnabled) {
        this.completeEntry(session, entry, 'paper_entry')
        return
      }
      if (this.config.strategyMode === 'single_entry_hold' && (this.startupSuppressedWindow === session.engine.market.windowStartMs
        || this.pendingHoldSeals.size > 0 || this.pendingHoldEvents.size > 0 || !session.executionReady || !this.isUserFeedHealthy())) {
        this.suppressEntry(session, entry, 'hold_entry_not_ready: startup crossing history, execution warm-up, User WS, or suppression persistence unavailable')
        return
      }
      if (!this.isStrategyRunning(this.config.strategyKey)) {
        this.suppressEntry(session, entry, `strategy_control_paused: ${this.config.strategyKey}`)
        return
      }
      const market = session.engine.market
      const claim = this.config.strategyMode === 'single_entry_hold'
        ? cryptoFifteenMinuteThresholdRepository.claimSingleEntryHoldAttempt(input)
        : cryptoFifteenMinuteThresholdRepository.claimAttempt(input)
      if (!claim.claimed) {
        this.completeEntry(session, entry, 'order_rejected')
        session.lastError = this.config.strategyMode === 'single_entry_hold'
          ? `single-entry market claim blocked: ${input.strategyKey}:${input.conditionId}`
          : `duplicate signal claim blocked: ${input.attemptKey}`
        return
      }
      claimed = true
      const allowed = this.tradingEligibility ? this.tradingEligibility.canSubmit() : await this.isTradingAllowed()
      if (!allowed) throw new Error('geographic eligibility check did not permit trading')
      if (!this.isStrategyRunning(this.config.strategyKey)) {
        this.suppressEntry(session, entry, `strategy_control_paused_after_claim: ${this.config.strategyKey}`)
        try {
          cryptoFifteenMinuteThresholdRepository.markAttemptRejected(input.attemptKey, session.lastError ?? 'strategy control paused')
        } catch (auditError) {
          session.lastError = `${session.lastError}; audit rejection write failed: ${errorMessage(auditError)}`
        }
        return
      }
      // Start clearing the old direction now. It deliberately does not await
      // liquidation, so the new-direction BUY keeps the original fast path.
      // It follows the durable claim and eligibility gate: a duplicated or
      // blocked signal can never liquidate a real strategy position.
      // A single-entry hold strategy never liquidates or reverses: it has one
      // market-level BUY claim and carries only its User-WS-confirmed fill to
      // settlement. Legacy and historical bidirectional modes retain their
      // independently authorized reversal semantics.
      if (this.config.strategyMode !== 'single_entry_hold') session.reversal?.reverseForEntry(entry.outcome)
      const orderInput = { tokenId: entry.tokenId, amount: this.config.orderAmountUsd, maxSpend: this.config.maxSpendUsd, maxPrice: this.config.buyMaxPrice }
      const guard = this.config.strategyMode === 'single_entry_hold' ? {
        conditionId: market.conditionId, deadlineMs: market.windowEndMs,
        beforeSubmit: () => {
          if (this.now() >= market.windowEndMs) throw new Error('hold BUY blocked: market window ended')
          if (!session.executionReady || !this.isUserFeedHealthy() || this.pendingHoldSeals.size > 0
            || this.pendingHoldEvents.size > 0
            || !this.isStrategyRunning(this.config.strategyKey)) throw new Error('hold BUY blocked: execution, User WS or strategy gate is not ready')
        },
      } : undefined
      try {
        guard?.beforeSubmit()
        if (guard) session.keepForFills = true
        accepted = await this.submitOrder(orderInput, guard)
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
        if (!this.isStrategyRunning(this.config.strategyKey)) {
          session.lastError = `strategy_control_paused_before_retry: ${this.config.strategyKey}`
          cryptoFifteenMinuteThresholdRepository.markAttemptRejected(input.attemptKey, session.lastError)
          this.completeEntry(session, entry, 'order_rejected')
          return
        }
        const retryInput = { ...orderInput, maxPrice: confirmedRetryAsk }
        if (!cryptoFifteenMinuteThresholdRepository.recordAttemptRetry(input.attemptKey, confirmedRetryAsk)) {
          throw new Error('initial CLOB rejection; retry audit update failed')
        }
        session.lastError = `initial CLOB rejection; retrying once at fresh best ask ${(confirmedRetryAsk * 100).toFixed(2)}c`
        this.publish(session)
        try {
          guard?.beforeSubmit()
          accepted = await this.submitOrder(retryInput, guard)
          session.lastError = null
        } catch (retryError) {
          throw new Error(`initial CLOB rejection at maxPrice=${orderInput.maxPrice}; immediate retry failed at maxPrice=${retryInput.maxPrice}: ${errorMessage(retryError)}`)
        }
      }
      const exchangeOrderId = extractOrderId(accepted)
      // Hold entries must remain attributable even if final audit persistence
      // throws after the exchange has accepted the BUY. Registering also replays
      // any User WS trades that arrived before the POST response.
      if (this.config.strategyMode === 'single_entry_hold') session.reversal?.registerBuyOrder(exchangeOrderId, entry.tokenId)
      if (!cryptoFifteenMinuteThresholdRepository.markAttemptSubmitted(input.attemptKey, accepted, exchangeOrderId)) {
        session.lastError = 'FAK accepted, but audit finalisation failed; manual reconciliation required'
      }
      if (this.config.strategyMode !== 'single_entry_hold') session.reversal?.registerBuyOrder(exchangeOrderId, entry.tokenId)
      this.completeEntry(session, entry, 'order_submitted')
    } catch (error) {
      session.lastError = error instanceof Error ? error.message : String(error)
      if (claimed && accepted === undefined) {
        try {
          if (isDefinitiveCLOBRejection(error)) cryptoFifteenMinuteThresholdRepository.markAttemptRejected(input.attemptKey, session.lastError)
          else cryptoFifteenMinuteThresholdRepository.markAttemptUncertain(input.attemptKey, session.lastError)
        } catch (auditError) {
          session.lastError += `; audit failed: ${errorMessage(auditError)}`
        }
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
  private statusFor(session: RuntimeSession): CryptoFifteenMinuteSessionStatus {
    const market = session.engine.market
    // Private entry-path tests construct a deliberately minimal session. The
    // live runtime always supplies both fields, but status publication should
    // remain observational and never turn an order outcome into a crash.
    const bestBids = session.bestBids ?? { UP: null, DOWN: null }
    const reversalPositions = session.reversal?.snapshot?.() ?? []
    return {
      asset: market.asset, strategyKey: this.config.strategyKey, eventSlug: market.eventSlug, conditionId: market.conditionId,
      windowStartAt: new Date(market.windowStartMs).toISOString(), windowEndAt: new Date(market.windowEndMs).toISOString(),
      engineStatus: session.engine.currentStatus, snapshots: session.engine.currentSnapshots,
      upAsk: session.engine.getQuote('UP').ask, downAsk: session.engine.getQuote('DOWN').ask,
      upBid: bestBids.UP, downBid: bestBids.DOWN, reversalPositions,
      lastEntry: session.lastEntry ? { ...session.lastEntry } : null, lastError: session.lastError,
      strategyRunning: this.isStrategyRunning(this.config.strategyKey),
      ...(this.config.strategyMode === 'single_entry_hold' ? {
        executionReady: session.executionReady === true,
        userFeedHealthy: this.isUserFeedHealthy(),
        reconciliationRequired: session.reconciliationRequired === true,
      } : {}),
    }
  }
  private publish(session: RuntimeSession) { this.onStatus(this.statusFor(session)) }
}
