import WebSocket from 'ws'

import { cryptoHourlyThresholdRepository } from '@/database/repositories/crypto-hourly-threshold-repository'
import { strategyRuntimeControlRepository } from '@/database/repositories/strategy-runtime-control-repository'
import { placePolymarketFakOrder, placePolymarketSellFakOrder, reconcilePolymarketOrder, resolvePolymarketUserWsCredentials, warmPolymarketV2Execution } from '@/services/polymarket/fak-order-client'
import { isDefinitiveCLOBRejection, isRetryAskInRange } from '@/services/polymarket/fak-retry'
import { TradingEligibilityCache } from '@/services/polymarket/trading-eligibility-cache'
import {
  CryptoHourlyThresholdEngine,
  type CryptoHourlyAsset,
  type CryptoHourlyMarket,
  type CryptoHourlyOutcome,
  type ThresholdEntry,
  type ThresholdEngineStatus,
} from './threshold-engine'
import { CryptoFifteenMinuteReversalController as CryptoStrategyReversalController, type ReversalAuditEvent, type ReversalPosition, type UserOrderUpdate, type UserTradeFill } from '../crypto-15m/reversal-position-controller'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CLOB_BOOK_API = 'https://clob.polymarket.com/book'
const CLOB_MARKET_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'
const CLOB_USER_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/user'

const HOURLY_SERIES_IDS: Record<CryptoHourlyAsset, string> = {
  BTC: '10114',
  ETH: '10117',
}

type GammaMarket = {
  id?: string | number
  conditionId?: string
  endDate?: string
  active?: boolean
  closed?: boolean
  acceptingOrders?: boolean
  outcomes?: string | unknown[]
  clobTokenIds?: string | unknown[]
}

type GammaEvent = {
  slug?: string
  endDate?: string
  active?: boolean
  closed?: boolean
  markets?: GammaMarket[]
}

type BookLevel = { price?: number | string }

export type CryptoHourlyThresholdServiceConfig = {
  assets: CryptoHourlyAsset[]
  /** Stable leg identity; one condition may be claimed once per strategy key. */
  strategyKey: string
  prewarmMinute: number
  snapshotMinute: number
  targetPrice: number
  orderAmountUsd: number
  maxSpendUsd: number
  /** Explicit opt-in. It is false unless CRYPTO_HOURLY_REAL_ORDER_ENABLED=true. */
  realOrdersEnabled: boolean
  /** One bounded retry after the exchange explicitly confirms zero FAK matches. */
  retryOnRejectedEnabled: boolean
  retryMinPrice: number
  retryMaxPrice: number
  /** Reverse-liquidation SELL floor: latest best bid minus this dollar value. */
  reversalSellSlippage: number
  pulseIntervalMs: number
  /**
   * Optional independent legs sharing one market feed per asset. When absent,
   * the legacy scalar fields above describe one leg per configured asset.
   */
  strategyLegs?: readonly CryptoHourlyStrategyLeg[]
}

export type CryptoHourlySessionStatus = {
  asset: CryptoHourlyAsset
  strategyKey: string
  eventSlug: string
  conditionId: string
  windowStartAt: string
  windowEndAt: string
  engineStatus: ThresholdEngineStatus
  snapshot: CryptoHourlyThresholdEngine['currentSnapshot']
  upAsk: number | null
  downAsk: number | null
  upBid: number | null
  downBid: number | null
  /** Strategy-owned, User-WS-confirmed shares only; not account-wide positions. */
  reversalPositions: ReversalPosition[]
  lastEntry: ThresholdEntry | null
  lastError: string | null
  strategyRunning: boolean
}

type ServiceDependencies = {
  fetchImpl?: typeof fetch
  now?: () => number
  submitOrder?: (input: { tokenId: string; amount: number; maxSpend: number; maxPrice: number }) => Promise<unknown>
  submitSell?: (input: { tokenId: string; shares: number; minPrice: number }) => Promise<unknown>
  warmExecution?: (input: { conditionId: string }) => Promise<unknown>
  resolveUserWsCredentials?: () => Promise<{ apiKey: string; secret: string; passphrase: string }>
  /** Fail closed before a real order. Return false when this location may not trade. */
  isTradingAllowed?: () => Promise<boolean>
  onStatus?: (status: CryptoHourlySessionStatus) => void
  /** Live workers provide an in-memory lookup; this callback must not perform I/O. */
  isStrategyRunning?: (strategyKey: string) => boolean
  /** Persist the Worker ready acknowledgement before the first live pulse. */
  onReadyToTrade?: () => void
}

type RuntimeLegSession = {
  leg: CryptoHourlyStrategyLeg
  engine: CryptoHourlyThresholdEngine
  lastError: string | null
  lastEntry: ThresholdEntry | null
}
type RuntimeSession = {
  market: CryptoHourlyMarket
  legs: Map<string, RuntimeLegSession>
  bestBids: Record<CryptoHourlyOutcome, number | null>
  reversal: CryptoStrategyReversalController
  pendingEntries: Array<{ legSession: RuntimeLegSession; entry: ThresholdEntry }>
  processingEntries: boolean
}

function truthy(value: unknown) {
  return value === true || String(value).toLowerCase() === 'true'
}

function numberValue(value: unknown): number | null {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function parseJsonArray(value: string | unknown[] | undefined): unknown[] | null {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function parseEndMs(value: unknown) {
  if (typeof value !== 'string') return null
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : null
}

function minuteOfHour(nowMs: number) {
  return Math.floor((nowMs % (60 * 60_000)) / 60_000)
}

function currentWindowStart(nowMs: number) {
  return nowMs - (nowMs % (60 * 60_000))
}

function extractBestAsk(levels: unknown) {
  if (!Array.isArray(levels)) return null
  const asks = levels
    .map((level) => numberValue((level as BookLevel | null)?.price))
    .filter((price): price is number => price != null && price > 0 && price < 1)
  return asks.length ? Math.min(...asks) : null
}

function extractBestBid(levels: unknown) {
  if (!Array.isArray(levels)) return null
  const bids = levels
    .map((level) => numberValue((level as BookLevel | null)?.price))
    .filter((price): price is number => price != null && price > 0 && price < 1)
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
  const record = response as Record<string, unknown>
  const id = record.orderId ?? record.orderID ?? record.order_id ?? record.id
  return typeof id === 'string' && id ? id : null
}

function parseOutcomeTokens(market: GammaMarket) {
  const outcomes = parseJsonArray(market.outcomes)?.map((item) => String(item).toUpperCase())
  const tokens = parseJsonArray(market.clobTokenIds)?.map((item) => String(item))
  if (!outcomes || !tokens || outcomes.length !== 2 || tokens.length !== 2) return null
  const upIndex = outcomes.indexOf('UP')
  const downIndex = outcomes.indexOf('DOWN')
  if (upIndex < 0 || downIndex < 0 || !tokens[upIndex] || !tokens[downIndex]) return null
  return { upTokenId: tokens[upIndex]!, downTokenId: tokens[downIndex]! }
}

/** Exported for small, fixture-based validation without touching Gamma. */
export function selectCryptoHourlyMarket(
  asset: CryptoHourlyAsset,
  payload: unknown,
  expectedWindowStartMs: number,
): CryptoHourlyMarket | null {
  if (!Array.isArray(payload)) return null
  const expectedEndMs = expectedWindowStartMs + 60 * 60_000
  for (const candidate of payload) {
    if (!candidate || typeof candidate !== 'object') continue
    const event = candidate as GammaEvent
    if (event.closed === true || event.active === false || !event.slug) continue
    const eventEndMs = parseEndMs(event.endDate)
    const markets = Array.isArray(event.markets) ? event.markets : []
    for (const market of markets) {
      if (!market || market.closed === true || market.active === false || !truthy(market.acceptingOrders)) continue
      const marketEndMs = parseEndMs(market.endDate) ?? eventEndMs
      if (marketEndMs !== expectedEndMs || !market.conditionId) continue
      const tokens = parseOutcomeTokens(market)
      if (!tokens) continue
      return {
        asset,
        eventSlug: event.slug,
        conditionId: market.conditionId,
        windowStartMs: expectedWindowStartMs,
        windowEndMs: expectedEndMs,
        ...tokens,
      }
    }
  }
  return null
}

function defaultConfig(): CryptoHourlyThresholdServiceConfig {
  return {
    // A safe single-leg default for callers outside the production worker.
    // The actual worker always constructs the complete matrix below.
    assets: ['BTC'],
    strategyKey: 'btc_50m_80c',
    prewarmMinute: 45,
    snapshotMinute: 50,
    targetPrice: 0.8,
    orderAmountUsd: 1.10,
    maxSpendUsd: 1.10,
    realOrdersEnabled: process.env.CRYPTO_HOURLY_REAL_ORDER_ENABLED?.trim().toLowerCase() === 'true',
    retryOnRejectedEnabled: false,
    retryMinPrice: .50,
    retryMaxPrice: .80,
    reversalSellSlippage: .20,
    pulseIntervalMs: 1_000,
  }
}

export type CryptoHourlyStrategyLeg = Pick<CryptoHourlyThresholdServiceConfig,
  'assets' | 'strategyKey' | 'prewarmMinute' | 'snapshotMinute' | 'targetPrice'>

/**
 * Independent hourly legs selected from the paired 60-day studies.  They are
 * intentionally not direction-locked and do not collapse same-tick signals:
 * each configured leg owns one order attempt per condition.
 */
export const CRYPTO_HOURLY_STRATEGY_LEGS: readonly CryptoHourlyStrategyLeg[] = [
  { assets: ['BTC'], strategyKey: 'btc_50m_80c', prewarmMinute: 45, snapshotMinute: 50, targetPrice: .80 },
  { assets: ['BTC'], strategyKey: 'btc_53m_80c', prewarmMinute: 45, snapshotMinute: 53, targetPrice: .80 },
  // Late-window continuous fallback: it arms at 55m and independently takes
  // the first 80c crossing through expiry, including a reversed direction.
  { assets: ['BTC'], strategyKey: 'btc_55m_80c_fallback', prewarmMinute: 45, snapshotMinute: 55, targetPrice: .80 },
  { assets: ['ETH'], strategyKey: 'eth_47m_80c', prewarmMinute: 45, snapshotMinute: 47, targetPrice: .80 },
  { assets: ['ETH'], strategyKey: 'eth_53m_80c', prewarmMinute: 45, snapshotMinute: 53, targetPrice: .80 },
  // The paired 60-day study favoured this lower-frequency 70c late fallback.
  { assets: ['ETH'], strategyKey: 'eth_56m_70c_fallback', prewarmMinute: 45, snapshotMinute: 56, targetPrice: .70 },
]

/**
 * Production shell around the deterministic threshold engine.
 *
 * `start()` does not place orders by default: CRYPTO_HOURLY_REAL_ORDER_ENABLED
 * must be explicitly true. Before its configured snapshot it only discovers
 * the current one-hour market and keeps its CLOB book warm.
 */
export class CryptoHourlyThresholdService {
  private readonly config: CryptoHourlyThresholdServiceConfig
  private readonly strategyLegs: readonly CryptoHourlyStrategyLeg[]
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly submitOrder: (input: { tokenId: string; amount: number; maxSpend: number; maxPrice: number }) => Promise<unknown>
  private readonly submitSell: (input: { tokenId: string; shares: number; minPrice: number }) => Promise<unknown>
  private readonly warmExecution: NonNullable<ServiceDependencies['warmExecution']>
  private readonly resolveUserWsCredentials: NonNullable<ServiceDependencies['resolveUserWsCredentials']>
  private readonly isTradingAllowed: () => Promise<boolean>
  private readonly tradingEligibility: TradingEligibilityCache | null
  private readonly onStatus: (status: CryptoHourlySessionStatus) => void
  private readonly isStrategyRunning: NonNullable<ServiceDependencies['isStrategyRunning']>
  private readonly onReadyToTrade: NonNullable<ServiceDependencies['onReadyToTrade']>
  private sessions = new Map<CryptoHourlyAsset, RuntimeSession>()
  private activeWindowStartMs: number | null = null
  private pulseTimer: NodeJS.Timeout | null = null
  private preparing = false
  private socket: WebSocket | null = null
  private userSocket: WebSocket | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
  private userReconnectTimer: NodeJS.Timeout | null = null
  private userHeartbeatTimer: NodeJS.Timeout | null = null
  private userWsCredentials: { apiKey: string; secret: string; passphrase: string } | null = null
  private stopped = true

  constructor(
    config: Partial<CryptoHourlyThresholdServiceConfig> = {},
    dependencies: ServiceDependencies = {},
  ) {
    this.config = { ...defaultConfig(), ...config }
    this.strategyLegs = this.config.strategyLegs ?? this.config.assets.map((asset) => ({
      assets: [asset], strategyKey: this.config.strategyKey, prewarmMinute: this.config.prewarmMinute,
      snapshotMinute: this.config.snapshotMinute, targetPrice: this.config.targetPrice,
    }))
    this.fetchImpl = dependencies.fetchImpl ?? fetch
    this.now = dependencies.now ?? Date.now
    this.submitOrder = dependencies.submitOrder ?? placePolymarketFakOrder
    this.submitSell = dependencies.submitSell ?? placePolymarketSellFakOrder
    this.warmExecution = dependencies.warmExecution ?? warmPolymarketV2Execution
    this.resolveUserWsCredentials = dependencies.resolveUserWsCredentials ?? resolvePolymarketUserWsCredentials
    this.isTradingAllowed = dependencies.isTradingAllowed ?? (() => this.fetchTradingAllowed())
    this.tradingEligibility = dependencies.isTradingAllowed ? null : new TradingEligibilityCache(this.isTradingAllowed)
    this.onStatus = dependencies.onStatus ?? ((status) => console.log('[CRYPTO-HOURLY]', status))
    this.isStrategyRunning = dependencies.isStrategyRunning ?? (() => true)
    this.onReadyToTrade = dependencies.onReadyToTrade ?? (() => {})
    if (!this.strategyLegs.length) throw new Error('at least one hourly strategy leg is required')
    for (const leg of this.strategyLegs) {
      if (leg.assets.length !== 1) throw new Error('each hourly strategy leg must target exactly one asset')
      if (leg.prewarmMinute < 1 || leg.prewarmMinute >= 60) throw new Error('prewarmMinute must be between 1 and 59')
      if (leg.prewarmMinute > leg.snapshotMinute) throw new Error('prewarmMinute cannot be after snapshotMinute')
    }
    if (this.config.orderAmountUsd <= 0 || this.config.maxSpendUsd < this.config.orderAmountUsd) {
      throw new Error('invalid order amount/max spend')
    }
    if (!Number.isFinite(this.config.retryMinPrice) || !Number.isFinite(this.config.retryMaxPrice)
      || this.config.retryMinPrice <= 0 || this.config.retryMaxPrice >= 1 || this.config.retryMinPrice > this.config.retryMaxPrice) {
      throw new Error('invalid retry price range')
    }
    if (!Number.isFinite(this.config.reversalSellSlippage) || this.config.reversalSellSlippage < 0 || this.config.reversalSellSlippage >= 1) {
      throw new Error('invalid reversal sell slippage')
    }
  }

  async start() {
    if (!this.stopped) return
    if (this.config.realOrdersEnabled) this.userWsCredentials = await this.resolveUserWsCredentials()
    if (this.config.realOrdersEnabled) await this.tradingEligibility?.preflight()
    if (this.config.realOrdersEnabled) this.onReadyToTrade()
    this.stopped = false
    await this.pulse()
    this.pulseTimer = setInterval(() => { void this.pulse() }, this.config.pulseIntervalMs)
  }

  stop() {
    this.stopped = true
    if (this.pulseTimer) clearInterval(this.pulseTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.userReconnectTimer) clearTimeout(this.userReconnectTimer)
    if (this.userHeartbeatTimer) clearInterval(this.userHeartbeatTimer)
    this.pulseTimer = null
    this.reconnectTimer = null
    this.userReconnectTimer = null
    this.userHeartbeatTimer = null
    this.socket?.close()
    this.socket = null
    this.userSocket?.close()
    this.userSocket = null
  }

  getStatuses() {
    return Array.from(this.sessions.values()).flatMap((session) => Array.from(session.legs.values()).map((leg) => this.statusFor(session, leg)))
  }

  async pulse() {
    if (this.stopped) return
    if (this.config.realOrdersEnabled) this.tradingEligibility?.refreshInBackground()
    const nowMs = this.now()
    const windowStartMs = currentWindowStart(nowMs)
    if (this.activeWindowStartMs !== windowStartMs) {
      this.sessions.clear()
      this.activeWindowStartMs = windowStartMs
      this.socket?.close()
      this.socket = null
      if (this.userReconnectTimer) clearTimeout(this.userReconnectTimer)
      this.userReconnectTimer = null
      if (this.userHeartbeatTimer) clearInterval(this.userHeartbeatTimer)
      this.userHeartbeatTimer = null
      this.userSocket?.close()
      this.userSocket = null
    }

    if (minuteOfHour(nowMs) >= this.earliestPrewarmMinute() && !this.preparing && this.sessions.size !== this.assets().length) {
      await this.prepareCurrentWindow(windowStartMs)
    }

    for (const session of Array.from(this.sessions.values())) this.advance(session, nowMs)
  }

  private async prepareCurrentWindow(windowStartMs: number) {
    this.preparing = true
    try {
      const discovered = await Promise.all(this.assets().map((asset) => this.discoverMarket(asset, windowStartMs)))
      for (const market of discovered) {
        if (!market || this.sessions.has(market.asset)) continue
        const legs = new Map(this.legsFor(market.asset).map((leg) => [leg.strategyKey, {
          leg,
          engine: new CryptoHourlyThresholdEngine(market, { snapshotMinute: leg.snapshotMinute, targetPrice: leg.targetPrice }),
          lastEntry: null,
          lastError: null,
        }]))
        const bestBids: RuntimeSession['bestBids'] = { UP: null, DOWN: null }
        const session = {
          market, legs, bestBids, pendingEntries: [], processingEntries: false,
          reversal: null as unknown as CryptoStrategyReversalController,
        } as RuntimeSession
        session.reversal = new CryptoStrategyReversalController({
          market,
          sellSlippage: this.config.reversalSellSlippage,
          getBestBid: (outcome) => bestBids[outcome],
          submitSell: ({ tokenId, shares, minPrice }) => this.submitSell({ tokenId, shares, minPrice }),
          onSellAccepted: ({ orderId, tokenId, requestedShares }) => {
            // User WS is authoritative. This bounded reconciliation is only a
            // terminal-state recovery for a missed user-feed update.
            const timer = setTimeout(() => {
              if (this.sessions.get(market.asset) !== session || this.stopped) return
              void reconcilePolymarketOrder({ orderId, tokenId, attempts: 2, requestedShares })
                .then((result) => {
                  if (this.sessions.get(market.asset) !== session || !result || typeof result !== 'object') return
                  const record = result as { terminal?: unknown; filledShares?: unknown }
                  if (record.terminal === true) session.reversal.markSellTerminal(orderId, numberValue(record.filledShares))
                })
                .catch((error) => this.reportSessionError(session, `reverse SELL reconciliation failed: ${error instanceof Error ? error.message : String(error)}`))
            }, 750)
            timer.unref?.()
          },
          onChange: () => {
            if (this.sessions.get(market.asset) === session) this.publishSession(session)
          },
          onEvent: (event: ReversalAuditEvent) => {
            try {
              cryptoHourlyThresholdRepository.recordReversalEvent({
                asset: market.asset,
                strategyKey: 'crypto_hourly_additive_reversal',
                conditionId: market.conditionId,
                eventSlug: market.eventSlug,
                tokenId: event.tokenId,
                outcome: event.outcome,
                eventType: event.type,
                orderId: event.orderId,
                tradeId: event.tradeId,
                shares: event.shares,
                price: event.price,
                minPrice: event.minPrice,
                error: event.error,
              })
            } catch (error) {
              console.error('[CRYPTO-HOURLY] reverse liquidation audit failed', error)
            }
          },
          onError: (error) => this.reportSessionError(session, `reverse SELL FAK failed: ${error instanceof Error ? error.message : String(error)}`),
        })
        this.sessions.set(market.asset, session)
      }
      await Promise.all(Array.from(this.sessions.values()).map((session) => this.hydrateBooks(session)))
      if (this.config.realOrdersEnabled) {
        for (const session of Array.from(this.sessions.values())) {
          const conditionId = session.market.conditionId
          void this.warmExecution({ conditionId }).catch((error) => {
            if (this.sessions.get(session.market.asset) !== session) return
            for (const legSession of Array.from(session.legs.values())) {
              legSession.lastError = `v2 execution warm-up failed: ${error instanceof Error ? error.message : String(error)}`
              this.publish(session, legSession)
            }
          })
        }
      }
      this.connectMarketFeed()
      if (this.config.realOrdersEnabled) this.connectUserFeed()
    } catch (error) {
      console.error('[CRYPTO-HOURLY] market preparation failed', error)
    } finally {
      this.preparing = false
    }
  }

  private async discoverMarket(asset: CryptoHourlyAsset, windowStartMs: number) {
    const params = new URLSearchParams({
      series_id: HOURLY_SERIES_IDS[asset],
      closed: 'false',
      limit: '100',
      order: 'endDate',
      ascending: 'true',
    })
    const response = await this.fetchImpl(`${GAMMA_EVENTS_API}?${params}`)
    if (!response.ok) throw new Error(`${asset} Gamma discovery returned HTTP ${response.status}`)
    const payload: unknown = await response.json()
    return selectCryptoHourlyMarket(asset, payload, windowStartMs)
  }

  private async hydrateBooks(session: RuntimeSession) {
    const market = session.market
    await Promise.all([
      this.hydrateBook(session, 'UP', market.upTokenId),
      this.hydrateBook(session, 'DOWN', market.downTokenId),
    ])
  }

  private async hydrateBook(session: RuntimeSession, outcome: CryptoHourlyOutcome, tokenId: string) {
    const response = await this.fetchImpl(`${CLOB_BOOK_API}?token_id=${encodeURIComponent(tokenId)}`)
    if (!response.ok) throw new Error(`${session.market.asset} ${outcome} book returned HTTP ${response.status}`)
    const payload: unknown = await response.json()
    const book = payload && typeof payload === 'object' ? payload as { asks?: unknown; bids?: unknown } : null
    session.bestBids[outcome] = extractBestBid(book?.bids)
    for (const legSession of Array.from(session.legs.values())) legSession.engine.updateAsk(outcome, extractBestAsk(book?.asks), this.now())
  }

  private connectMarketFeed() {
    const assetIds = Array.from(this.sessions.values()).flatMap((session) => [
      session.market.upTokenId,
      session.market.downTokenId,
    ])
    if (!assetIds.length || this.stopped) return
    this.socket?.close()
    const socket = new WebSocket(CLOB_MARKET_WS)
    this.socket = socket
    socket.on('open', () => {
      if (this.socket !== socket || this.stopped) return
      socket.send(JSON.stringify({ assets_ids: assetIds, type: 'market' }))
    })
    socket.on('message', (data) => this.handleWsMessage(data.toString()))
    socket.on('error', (error) => console.error('[CRYPTO-HOURLY] CLOB websocket error', error))
    socket.on('close', () => {
      if (this.socket !== socket || this.stopped) return
      this.reconnectTimer = setTimeout(() => this.connectMarketFeed(), 5_000)
    })
  }

  /** One authenticated feed tracks the active BTC and ETH hourly markets. */
  private connectUserFeed() {
    if (this.stopped || !this.config.realOrdersEnabled) return
    const sessions = Array.from(this.sessions.values())
    const conditionIds = sessions.map((session) => session.market.conditionId)
    if (!conditionIds.length) return
    const credentials = this.userWsCredentials
    if (!credentials) {
      for (const session of sessions) this.reportSessionError(session, 'User WS credentials were not resolved during live start')
      return
    }
    this.userSocket?.close()
    if (this.userHeartbeatTimer) clearInterval(this.userHeartbeatTimer)
    const socket = new WebSocket(CLOB_USER_WS)
    this.userSocket = socket
    socket.on('open', () => {
      if (this.userSocket !== socket || this.stopped) return
      socket.send(JSON.stringify({ type: 'user', auth: credentials }))
      socket.send(JSON.stringify({ operation: 'subscribe', markets: conditionIds }))
      this.userHeartbeatTimer = setInterval(() => {
        if (this.userSocket !== socket) return
        try { socket.send('PING') } catch { /* close handler reconnects */ }
      }, 10_000)
    })
    socket.on('message', (data) => this.handleUserWsMessage(data.toString()))
    socket.on('error', (error) => console.error('[CRYPTO-HOURLY] CLOB user websocket error', error))
    socket.on('close', () => {
      if (this.userSocket !== socket) return
      if (this.userHeartbeatTimer) clearInterval(this.userHeartbeatTimer)
      this.userHeartbeatTimer = null
      if (!this.stopped) this.userReconnectTimer = setTimeout(() => this.connectUserFeed(), 2_000)
    })
  }

  private handleUserWsMessage(raw: string) {
    let payload: unknown
    try {
      payload = JSON.parse(raw)
    } catch {
      return
    }
    for (const message of Array.isArray(payload) ? payload : [payload]) {
      if (!message || typeof message !== 'object') continue
      const record = message as Record<string, unknown>
      const session = Array.from(this.sessions.values()).find((candidate) => candidate.market.conditionId === String(record.market ?? ''))
      if (!session) continue
      const eventType = String(record.event_type ?? record.type ?? '').toLowerCase()
      const tokenId = String(record.asset_id ?? record.assetId ?? '')
      if (!tokenId) continue
      if (eventType === 'trade') {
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
        const fill: UserTradeFill = { tradeId, orderIds, tokenId, side, shares, price: numberValue(record.price) }
        session.reversal.ingestTrade(fill)
      } else if (eventType === 'order') {
        const orderId = String(record.id ?? '')
        if (!orderId) continue
        const update: UserOrderUpdate = {
          orderId,
          tokenId,
          status: typeof record.status === 'string' ? record.status : null,
          sizeMatched: normalizeUserShares(record.size_matched),
        }
        session.reversal.ingestOrder(update)
      }
    }
  }

  private handleWsMessage(raw: string) {
    let payload: unknown
    try {
      payload = JSON.parse(raw)
    } catch {
      return
    }
    const messages = Array.isArray(payload) ? payload : [payload]
    for (const message of messages) this.handleWsRecord(message)
  }

  private handleWsRecord(message: unknown) {
    if (!message || typeof message !== 'object') return
    const record = message as Record<string, unknown>
    const type = String(record.event_type ?? record.type ?? '')
    if (type === 'book' || Array.isArray(record.asks)) {
      this.updateTokenQuote(String(record.asset_id ?? record.assetId ?? ''), extractBestAsk(record.asks), extractBestBid(record.bids))
      return
    }
    if (type === 'best_bid_ask') {
      this.updateTokenQuote(String(record.asset_id ?? record.assetId ?? ''), numberValue(record.best_ask), numberValue(record.best_bid))
      return
    }
    if (type !== 'price_change') return
    const changes = Array.isArray(record.price_changes) ? record.price_changes : Array.isArray(record.changes) ? record.changes : []
    for (const change of changes) {
      if (!change || typeof change !== 'object') continue
      const item = change as Record<string, unknown>
      const ask = numberValue(item.best_ask)
      const bid = numberValue(item.best_bid)
      if (ask != null || bid != null) this.updateTokenQuote(String(item.asset_id ?? item.assetId ?? ''), ask, bid)
    }
  }

  private updateTokenQuote(tokenId: string, ask: number | null, bid: number | null) {
    if (!tokenId) return
    const nowMs = this.now()
    for (const session of Array.from(this.sessions.values())) {
      const market = session.market
      const outcome = tokenId === market.upTokenId ? 'UP' : tokenId === market.downTokenId ? 'DOWN' : null
      if (!outcome) continue
      if (ask != null) {
        for (const legSession of Array.from(session.legs.values())) legSession.engine.updateAsk(outcome, ask, nowMs)
      }
      if (bid != null) session.bestBids[outcome] = bid
      session.reversal.onBestBidChanged()
      this.advance(session, nowMs)
      return
    }
  }

  private advance(session: RuntimeSession, nowMs: number) {
    for (const legSession of Array.from(session.legs.values())) {
      const entry = legSession.engine.advance(nowMs)
      if (entry) {
        legSession.lastEntry = entry
        session.pendingEntries.push({ legSession, entry })
      }
      this.publish(session, legSession)
    }
    if (session.pendingEntries.length) void this.drainEntries(session)
  }

  /** Serialise same-market signal decisions while leaving BUY and SELL FAKs concurrent. */
  private async drainEntries(session: RuntimeSession) {
    if (session.processingEntries) return
    session.processingEntries = true
    try {
      while (session.pendingEntries.length) {
        const { legSession, entry } = session.pendingEntries.shift()!
        await this.handleEntry(session, legSession, entry)
      }
    } finally {
      session.processingEntries = false
      this.publishSession(session)
    }
  }

  private suppressEntry(session: RuntimeSession, legSession: RuntimeLegSession, entry: ThresholdEntry, reason: string) {
    const eventKey = `${session.market.conditionId}:${legSession.leg.strategyKey}`
    try {
      strategyRuntimeControlRepository.recordSuppression({
        eventKey, strategyKey: legSession.leg.strategyKey, conditionId: entry.conditionId,
        outcome: entry.outcome, signalAt: new Date(entry.crossedAtMs).toISOString(), reason,
      })
    } catch (error) {
      console.error('[CRYPTO-HOURLY] strategy suppression audit failed', error)
    }
    legSession.lastError = reason
    legSession.engine.completeEntry('control_suppressed')
  }

  private async handleEntry(session: RuntimeSession, legSession: RuntimeLegSession, entry: ThresholdEntry) {
    let claimed = false
    let acceptedResponse: unknown = undefined
    try {
      if (!this.config.realOrdersEnabled) {
        legSession.engine.completeEntry('paper_entry')
        return
      }
      if (!this.isStrategyRunning(legSession.leg.strategyKey)) {
        this.suppressEntry(session, legSession, entry, `strategy_control_paused: ${legSession.leg.strategyKey}`)
        return
      }
      const market = session.market
      const attemptKey = `${market.conditionId}:${legSession.leg.strategyKey}`
      const claim = cryptoHourlyThresholdRepository.claimAttempt({
        attemptKey,
        strategyKey: legSession.leg.strategyKey,
        conditionId: market.conditionId,
        asset: market.asset,
        eventSlug: market.eventSlug,
        tokenId: entry.tokenId,
        outcome: entry.outcome,
        windowStartAt: new Date(market.windowStartMs).toISOString(),
        windowEndAt: new Date(market.windowEndMs).toISOString(),
        snapshot: legSession.engine.currentSnapshot,
        entry,
        requestedNotionalUsd: this.config.orderAmountUsd,
        maxSpendUsd: this.config.maxSpendUsd,
        maxPrice: entry.targetPrice,
      })
      if (!claim.claimed) throw new Error(`duplicate hourly leg claim blocked: ${attemptKey}`)
      claimed = true
      const allowed = this.tradingEligibility ? this.tradingEligibility.canSubmit() : await this.isTradingAllowed()
      if (!allowed) throw new Error('geographic eligibility check did not permit trading')
      if (!this.isStrategyRunning(legSession.leg.strategyKey)) {
        this.suppressEntry(session, legSession, entry, `strategy_control_paused_after_claim: ${legSession.leg.strategyKey}`)
        try {
          cryptoHourlyThresholdRepository.markAttemptRejected(attemptKey, legSession.lastError ?? 'strategy control paused')
        } catch (auditError) {
          legSession.lastError = `${legSession.lastError}; audit rejection write failed: ${String(auditError)}`
        }
        return
      }
      // The new BUY retains its fast path.  The old direction is swept by the
      // dedicated SELL daemon concurrently, and only from User-WS-confirmed
      // strategy-owned shares.
      session.reversal?.reverseForEntry(entry.outcome)
      const orderInput = {
        tokenId: entry.tokenId,
        amount: this.config.orderAmountUsd,
        maxSpend: this.config.maxSpendUsd,
        maxPrice: entry.targetPrice,
      }
      try {
        acceptedResponse = await this.submitOrder(orderInput)
      } catch (firstAttemptError) {
        if (!this.config.retryOnRejectedEnabled || !isDefinitiveCLOBRejection(firstAttemptError) || this.now() >= market.windowEndMs) throw firstAttemptError
        let retryAsk: number | null
        try {
          retryAsk = await this.fetchBestAsk(entry.tokenId)
        } catch (retryQuoteError) {
          throw new Error(`initial CLOB rejection; retry price unavailable: ${retryQuoteError instanceof Error ? retryQuoteError.message : String(retryQuoteError)}`)
        }
        if (!isRetryAskInRange(retryAsk, this.config.retryMinPrice, this.config.retryMaxPrice)) {
          throw new Error(`initial CLOB rejection; retry skipped because fresh best ask ${retryAsk == null ? 'unavailable' : (retryAsk * 100).toFixed(2) + 'c'} is outside ${(this.config.retryMinPrice * 100).toFixed(0)}-${(this.config.retryMaxPrice * 100).toFixed(0)}c`)
        }
        if (this.now() >= market.windowEndMs) throw new Error('initial CLOB rejection; retry skipped because market window ended')
        const confirmedRetryAsk = retryAsk as number
        if (!this.isStrategyRunning(legSession.leg.strategyKey)) throw new Error(`strategy_control_paused_before_retry: ${legSession.leg.strategyKey}`)
        if (!cryptoHourlyThresholdRepository.recordAttemptRetry(attemptKey, confirmedRetryAsk)) {
          throw new Error('initial CLOB rejection; retry audit update failed')
        }
        legSession.lastError = `initial CLOB rejection; retrying once at fresh best ask ${(confirmedRetryAsk * 100).toFixed(2)}c`
        this.publish(session, legSession)
        try {
          acceptedResponse = await this.submitOrder({ ...orderInput, maxPrice: confirmedRetryAsk })
          legSession.lastError = null
        } catch (retryError) {
          throw new Error(`initial CLOB rejection at maxPrice=${orderInput.maxPrice}; immediate retry failed at maxPrice=${confirmedRetryAsk}: ${retryError instanceof Error ? retryError.message : String(retryError)}`)
        }
      }
      const saved = cryptoHourlyThresholdRepository.markAttemptSubmitted(attemptKey, acceptedResponse, extractOrderId(acceptedResponse))
      if (!saved) {
        // The order response is authoritative: do not mark it rejected or
        // allow a duplicate after a database finalisation failure.
        legSession.lastError = 'FAK accepted, but audit finalisation failed; manual reconciliation required'
      }
      session.reversal?.registerBuyOrder(extractOrderId(acceptedResponse), entry.tokenId)
      legSession.engine.completeEntry('order_submitted')
    } catch (error) {
      legSession.lastError = error instanceof Error ? error.message : String(error)
      if (claimed && acceptedResponse === undefined) {
        try {
          cryptoHourlyThresholdRepository.markAttemptRejected(`${session.market.conditionId}:${legSession.leg.strategyKey}`, legSession.lastError)
        } catch (auditError) {
          legSession.lastError = `${legSession.lastError}; audit rejection write failed: ${String(auditError)}`
        }
      }
      // Once the exchange has accepted a response, fail closed: a temporary
      // audit error must never turn into another attempt for this condition.
      legSession.engine.completeEntry(acceptedResponse === undefined ? 'order_rejected' : 'order_submitted')
    } finally {
      this.publish(session, legSession)
    }
  }

  private async fetchTradingAllowed() {
    const response = await this.fetchImpl('https://polymarket.com/api/geoblock')
    if (!response.ok) throw new Error(`geoblock check returned HTTP ${response.status}`)
    const payload: unknown = await response.json()
    if (!payload || typeof payload !== 'object') return false
    const record = payload as Record<string, unknown>
    return record.blocked !== true && record.geoBlocked !== true && record.isBlocked !== true
  }

  private async fetchBestAsk(tokenId: string) {
    const response = await this.fetchImpl(`${CLOB_BOOK_API}?token_id=${encodeURIComponent(tokenId)}`)
    if (!response.ok) throw new Error(`retry CLOB book returned HTTP ${response.status}`)
    const payload: unknown = await response.json()
    const asks = payload && typeof payload === 'object' ? (payload as { asks?: unknown }).asks : null
    return extractBestAsk(asks)
  }

  private statusFor(session: RuntimeSession, legSession: RuntimeLegSession): CryptoHourlySessionStatus {
    const market = session.market
    const bestBids = session.bestBids ?? { UP: null, DOWN: null }
    const reversalPositions = session.reversal?.snapshot?.() ?? []
    return {
      asset: market.asset,
      strategyKey: legSession.leg.strategyKey,
      eventSlug: market.eventSlug,
      conditionId: market.conditionId,
      windowStartAt: new Date(market.windowStartMs).toISOString(),
      windowEndAt: new Date(market.windowEndMs).toISOString(),
      engineStatus: legSession.engine.currentStatus,
      snapshot: legSession.engine.currentSnapshot,
      upAsk: legSession.engine.getQuote('UP').ask,
      downAsk: legSession.engine.getQuote('DOWN').ask,
      upBid: bestBids.UP,
      downBid: bestBids.DOWN,
      reversalPositions,
      lastEntry: legSession.lastEntry ? { ...legSession.lastEntry } : null,
      lastError: legSession.lastError,
      strategyRunning: this.isStrategyRunning(legSession.leg.strategyKey),
    }
  }

  private publish(session: RuntimeSession, legSession: RuntimeLegSession) {
    this.onStatus(this.statusFor(session, legSession))
  }

  private publishSession(session: RuntimeSession) {
    for (const legSession of Array.from(session.legs.values())) this.publish(session, legSession)
  }

  private reportSessionError(session: RuntimeSession, error: string) {
    if (this.sessions.get(session.market.asset) !== session) return
    for (const legSession of Array.from(session.legs.values())) legSession.lastError = error
    this.publishSession(session)
  }

  private assets() {
    return Array.from(new Set(this.strategyLegs.flatMap((leg) => leg.assets)))
  }

  private legsFor(asset: CryptoHourlyAsset) {
    return this.strategyLegs.filter((leg) => leg.assets.includes(asset))
  }

  private earliestPrewarmMinute() {
    return Math.min(...this.strategyLegs.map((leg) => leg.prewarmMinute))
  }
}
