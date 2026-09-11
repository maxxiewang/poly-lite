import WebSocket from 'ws'

import { cryptoHourlyThresholdRepository } from '@/database/repositories/crypto-hourly-threshold-repository'
import { placePolymarketFakOrder, warmPolymarketV2Execution } from '@/services/polymarket/fak-order-client'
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

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CLOB_BOOK_API = 'https://clob.polymarket.com/book'
const CLOB_MARKET_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'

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
  lastEntry: ThresholdEntry | null
  lastError: string | null
}

type ServiceDependencies = {
  fetchImpl?: typeof fetch
  now?: () => number
  submitOrder?: (input: { tokenId: string; amount: number; maxSpend: number; maxPrice: number }) => Promise<unknown>
  warmExecution?: (input: { conditionId: string }) => Promise<unknown>
  /** Fail closed before a real order. Return false when this location may not trade. */
  isTradingAllowed?: () => Promise<boolean>
  onStatus?: (status: CryptoHourlySessionStatus) => void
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
  { assets: ['ETH'], strategyKey: 'eth_47m_80c', prewarmMinute: 45, snapshotMinute: 47, targetPrice: .80 },
  { assets: ['ETH'], strategyKey: 'eth_53m_80c', prewarmMinute: 45, snapshotMinute: 53, targetPrice: .80 },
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
  private readonly warmExecution: NonNullable<ServiceDependencies['warmExecution']>
  private readonly isTradingAllowed: () => Promise<boolean>
  private readonly tradingEligibility: TradingEligibilityCache | null
  private readonly onStatus: (status: CryptoHourlySessionStatus) => void
  private sessions = new Map<CryptoHourlyAsset, RuntimeSession>()
  private activeWindowStartMs: number | null = null
  private pulseTimer: NodeJS.Timeout | null = null
  private preparing = false
  private socket: WebSocket | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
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
    this.warmExecution = dependencies.warmExecution ?? warmPolymarketV2Execution
    this.isTradingAllowed = dependencies.isTradingAllowed ?? (() => this.fetchTradingAllowed())
    this.tradingEligibility = dependencies.isTradingAllowed ? null : new TradingEligibilityCache(this.isTradingAllowed)
    this.onStatus = dependencies.onStatus ?? ((status) => console.log('[CRYPTO-HOURLY]', status))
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
  }

  async start() {
    if (!this.stopped) return
    if (this.config.realOrdersEnabled) await this.tradingEligibility?.preflight()
    this.stopped = false
    await this.pulse()
    this.pulseTimer = setInterval(() => { void this.pulse() }, this.config.pulseIntervalMs)
  }

  stop() {
    this.stopped = true
    if (this.pulseTimer) clearInterval(this.pulseTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.pulseTimer = null
    this.reconnectTimer = null
    this.socket?.close()
    this.socket = null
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
        this.sessions.set(market.asset, { market, legs })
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
    const asks = payload && typeof payload === 'object' ? (payload as { asks?: unknown }).asks : null
    for (const legSession of Array.from(session.legs.values())) legSession.engine.updateAsk(outcome, extractBestAsk(asks), this.now())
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
      this.updateTokenAsk(String(record.asset_id ?? record.assetId ?? ''), extractBestAsk(record.asks))
      return
    }
    if (type === 'best_bid_ask') {
      this.updateTokenAsk(String(record.asset_id ?? record.assetId ?? ''), numberValue(record.best_ask))
      return
    }
    if (type !== 'price_change') return
    const changes = Array.isArray(record.price_changes) ? record.price_changes : Array.isArray(record.changes) ? record.changes : []
    for (const change of changes) {
      if (!change || typeof change !== 'object') continue
      const item = change as Record<string, unknown>
      const ask = numberValue(item.best_ask)
      if (ask != null) this.updateTokenAsk(String(item.asset_id ?? item.assetId ?? ''), ask)
    }
  }

  private updateTokenAsk(tokenId: string, ask: number | null) {
    if (!tokenId) return
    const nowMs = this.now()
    for (const session of Array.from(this.sessions.values())) {
      const market = session.market
      const outcome = tokenId === market.upTokenId ? 'UP' : tokenId === market.downTokenId ? 'DOWN' : null
      if (!outcome) continue
      for (const legSession of Array.from(session.legs.values())) legSession.engine.updateAsk(outcome, ask, nowMs)
      this.advance(session, nowMs)
      return
    }
  }

  private advance(session: RuntimeSession, nowMs: number) {
    for (const legSession of Array.from(session.legs.values())) {
      const entry = legSession.engine.advance(nowMs)
      if (entry) {
        legSession.lastEntry = entry
        void this.handleEntry(session, legSession, entry)
      }
      this.publish(session, legSession)
    }
  }

  private async handleEntry(session: RuntimeSession, legSession: RuntimeLegSession, entry: ThresholdEntry) {
    let claimed = false
    let acceptedResponse: unknown = undefined
    try {
      if (!this.config.realOrdersEnabled) {
        legSession.engine.completeEntry('paper_entry')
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
      lastEntry: legSession.lastEntry ? { ...legSession.lastEntry } : null,
      lastError: legSession.lastError,
    }
  }

  private publish(session: RuntimeSession, legSession: RuntimeLegSession) {
    this.onStatus(this.statusFor(session, legSession))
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
