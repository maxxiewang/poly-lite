import type { CryptoFifteenMinuteMarket, CryptoFifteenMinuteOutcome } from './threshold-engine'

const EPSILON = 1e-7

export type UserTradeFill = {
  status?: string
  tradeId: string
  orderIds: readonly string[]
  tokenId: string
  side: 'BUY' | 'SELL'
  shares: number
  price: number | null
}

export type UserOrderUpdate = {
  orderId: string
  tokenId: string
  status: string | null
  sizeMatched: number | null
}

export type ReversalPosition = {
  tokenId: string
  outcome: CryptoFifteenMinuteOutcome
  confirmedShares: number
  reservedSellShares: number
  reverseActive: boolean
}

export type ReversalSellRequest = {
  conditionId: string
  tokenId: string
  outcome: CryptoFifteenMinuteOutcome
  shares: number
  minPrice: number
}

export type ReversalAuditEvent = {
  type: 'reverse_armed' | 'buy_fill' | 'buy_fill_confirmed' | 'sell_submitted' | 'sell_fill' | 'sell_terminal' | 'sell_rejected'
  tokenId: string
  outcome: CryptoFifteenMinuteOutcome
  orderId?: string | null
  tradeId?: string | null
  shares?: number | null
  price?: number | null
  minPrice?: number | null
  error?: string | null
}

type PendingSell = {
  tokenId: string
  requestedShares: number
  filledShares: number
  orderId: string | null
}

export type CryptoFifteenMinuteReversalControllerOptions = {
  /** Hold strategies credit only final successful User WS trade events. */
  requireConfirmedTrades?: boolean
  market: CryptoFifteenMinuteMarket
  /** Signed lower price limit: best bid minus this many dollars. */
  sellSlippage: number
  submitSell: (input: ReversalSellRequest) => Promise<unknown>
  getBestBid: (outcome: CryptoFifteenMinuteOutcome) => number | null
  /** User WS is primary; this is a bounded terminal-state recovery fallback. */
  onSellAccepted?: (input: { orderId: string; tokenId: string; requestedShares: number }) => void
  onChange?: (positions: readonly ReversalPosition[]) => void
  onEvent?: (event: ReversalAuditEvent) => void
  onError?: (error: unknown) => void
}

function finiteShares(value: number) {
  return Number.isFinite(value) && value > EPSILON
}

function extractOrderId(response: unknown) {
  if (!response || typeof response !== 'object') return null
  const record = response as Record<string, unknown>
  const value = record.orderId ?? record.orderID ?? record.order_id
  return typeof value === 'string' && value ? value : null
}

function terminalOrderStatus(status: string | null) {
  return status != null && /(?:CANCEL|INVALID|MATCH|EXPIRE|REJECT|KILL)/i.test(status)
}

/**
 * In-memory, per-market ownership ledger for the 15m strategy. CLOB tokens
 * are fungible, so it deliberately owns aggregate strategy shares per token,
 * not synthetic per-entry lots. User WS fills are the source of truth.
 */
export class CryptoFifteenMinuteReversalController {
  private readonly positions = new Map<string, ReversalPosition>()
  private readonly buyOrders = new Map<string, string>()
  private readonly sellOrders = new Map<string, PendingSell>()
  private readonly pendingSells = new Set<PendingSell>()
  private readonly processedTrades = new Set<string>()
  private readonly bufferedTrades: UserTradeFill[] = []
  private sweeping = false
  private sweepQueued = false

  constructor(private readonly options: CryptoFifteenMinuteReversalControllerOptions) {
    if (!Number.isFinite(options.sellSlippage) || options.sellSlippage < 0 || options.sellSlippage >= 1) {
      throw new Error('sellSlippage must be between 0 and 1')
    }
    this.positionFor(options.market.upTokenId, 'UP')
    this.positionFor(options.market.downTokenId, 'DOWN')
  }

  snapshot() {
    return Array.from(this.positions.values(), (position) => ({ ...position }))
  }

  /** Register before processing later User WS fills; safe if the fill races ahead. */
  registerBuyOrder(orderId: string | null, tokenId: string) {
    if (!orderId || !this.positions.has(tokenId)) return
    this.buyOrders.set(orderId, tokenId)
    this.replayBufferedTrades()
  }

  /** A new direction does not wait for exit; it concurrently starts liquidation of its opposite token. */
  reverseForEntry(outcome: CryptoFifteenMinuteOutcome) {
    // Only the position opposite the newest signal is stale.  A later flip
    // must stop treating the now-current side as stale; otherwise a late fill
    // for it would immediately be sold even though it is the new exposure.
    this.positionForOutcome(outcome).reverseActive = false
    const oldOutcome: CryptoFifteenMinuteOutcome = outcome === 'UP' ? 'DOWN' : 'UP'
    const old = this.positionForOutcome(oldOutcome)
    old.reverseActive = true
    this.emitEvent({ type: 'reverse_armed', tokenId: old.tokenId, outcome: old.outcome, shares: old.confirmedShares })
    this.emit()
    void this.scheduleSweep()
  }

  onBestBidChanged() {
    void this.scheduleSweep()
  }

  ingestTrade(fill: UserTradeFill) {
    if (this.options.requireConfirmedTrades && fill.status !== 'CONFIRMED') return
    if (!fill.tradeId || this.processedTrades.has(fill.tradeId) || !finiteShares(fill.shares)) return
    const orderId = fill.orderIds.find((candidate) => this.buyOrders.has(candidate) || this.sellOrders.has(candidate))
    if (!orderId) {
      // User WS can win the race against POST's order response. Keep the small
      // active-market buffer and replay it when the response supplies orderId.
      this.bufferedTrades.push(fill)
      if (this.bufferedTrades.length > 100) this.bufferedTrades.shift()
      return
    }
    this.processedTrades.add(fill.tradeId)
    if (this.buyOrders.has(orderId)) {
      const tokenId = this.buyOrders.get(orderId)!
      if (fill.side !== 'BUY' || fill.tokenId !== tokenId) return
      const position = this.positionForToken(tokenId)
      position.confirmedShares += fill.shares
      this.emitEvent({ type: this.options.requireConfirmedTrades ? 'buy_fill_confirmed' : 'buy_fill', tokenId, outcome: position.outcome, orderId, tradeId: fill.tradeId, shares: fill.shares, price: fill.price })
      this.emit()
      if (position.reverseActive) void this.scheduleSweep()
      return
    }

    const sell = this.sellOrders.get(orderId)!
    if (fill.side !== 'SELL' || fill.tokenId !== sell.tokenId) return
    const applied = Math.min(fill.shares, Math.max(0, sell.requestedShares - sell.filledShares))
    if (!finiteShares(applied)) return
    sell.filledShares += applied
    const position = this.positionForToken(sell.tokenId)
    position.confirmedShares = Math.max(0, position.confirmedShares - applied)
    position.reservedSellShares = Math.max(0, position.reservedSellShares - applied)
    this.emitEvent({ type: 'sell_fill', tokenId: sell.tokenId, outcome: position.outcome, orderId, tradeId: fill.tradeId, shares: applied, price: fill.price })
    this.emit()
  }

  ingestOrder(update: UserOrderUpdate) {
    const sell = this.sellOrders.get(update.orderId)
    if (!sell || sell.tokenId !== update.tokenId || !terminalOrderStatus(update.status)) return
    if (finiteShares(update.sizeMatched ?? 0) && (update.sizeMatched ?? 0) > sell.filledShares + EPSILON) {
      const missedShares = Math.min((update.sizeMatched ?? 0) - sell.filledShares, sell.requestedShares - sell.filledShares)
      if (finiteShares(missedShares)) {
        sell.filledShares += missedShares
        const position = this.positionForToken(sell.tokenId)
        position.confirmedShares = Math.max(0, position.confirmedShares - missedShares)
        position.reservedSellShares = Math.max(0, position.reservedSellShares - missedShares)
        this.emitEvent({ type: 'sell_fill', tokenId: sell.tokenId, outcome: position.outcome, orderId: update.orderId, shares: missedShares })
      }
    }
    this.finishSell(sell)
  }

  /** Use only after a confirmed FAK terminal reconciliation fallback. */
  markSellTerminal(orderId: string, matchedShares: number | null) {
    const sell = this.sellOrders.get(orderId)
    if (!sell) return
    this.ingestOrder({ orderId, tokenId: sell.tokenId, status: 'MATCHED', sizeMatched: matchedShares })
  }

  private async scheduleSweep() {
    if (this.sweeping) {
      this.sweepQueued = true
      return
    }
    this.sweeping = true
    try {
      do {
        this.sweepQueued = false
        await this.sweepAllReversePositions()
      } while (this.sweepQueued)
    } finally {
      this.sweeping = false
    }
  }

  private async sweepAllReversePositions() {
    for (const position of Array.from(this.positions.values())) {
      if (!position.reverseActive) continue
      const sellable = position.confirmedShares - position.reservedSellShares
      if (!finiteShares(sellable)) continue
      const bestBid = this.options.getBestBid(position.outcome)
      if (bestBid == null || !finiteShares(bestBid)) continue
      // The source bid is aligned to the market tick. Subtracting 20c retains
      // that alignment while clamping to a valid binary-token price floor.
      const minPrice = Math.max(0.01, Number((bestBid - this.options.sellSlippage).toFixed(3)))
      const pending: PendingSell = { tokenId: position.tokenId, requestedShares: sellable, filledShares: 0, orderId: null }
      position.reservedSellShares += sellable
      this.pendingSells.add(pending)
      this.emit()
      try {
        const response = await this.options.submitSell({
          conditionId: this.options.market.conditionId,
          tokenId: position.tokenId,
          outcome: position.outcome,
          shares: sellable,
          minPrice,
        })
        const orderId = extractOrderId(response)
        if (!orderId) throw new Error('SELL FAK accepted without an exchange order id')
        pending.orderId = orderId
        this.sellOrders.set(orderId, pending)
        this.emitEvent({ type: 'sell_submitted', tokenId: pending.tokenId, outcome: position.outcome, orderId, shares: pending.requestedShares, minPrice })
        this.options.onSellAccepted?.({ orderId, tokenId: pending.tokenId, requestedShares: pending.requestedShares })
        this.replayBufferedTrades()
      } catch (error) {
        this.releaseSell(pending)
        this.emitEvent({ type: 'sell_rejected', tokenId: pending.tokenId, outcome: position.outcome, shares: pending.requestedShares, minPrice, error: error instanceof Error ? error.message : String(error) })
        this.options.onError?.(error)
      }
    }
  }

  private finishSell(sell: PendingSell) {
    const position = this.positionForToken(sell.tokenId)
    this.sellOrders.delete(sell.orderId ?? '')
    this.releaseSell(sell)
    this.emitEvent({ type: 'sell_terminal', tokenId: sell.tokenId, outcome: position.outcome, orderId: sell.orderId, shares: sell.filledShares })
    if (position.reverseActive) void this.scheduleSweep()
  }

  private releaseSell(sell: PendingSell) {
    if (!this.pendingSells.delete(sell)) return
    const remaining = Math.max(0, sell.requestedShares - sell.filledShares)
    const position = this.positionForToken(sell.tokenId)
    position.reservedSellShares = Math.max(0, position.reservedSellShares - remaining)
    this.emit()
  }

  private replayBufferedTrades() {
    const buffered = this.bufferedTrades.splice(0)
    for (const fill of buffered) this.ingestTrade(fill)
  }

  private positionForOutcome(outcome: CryptoFifteenMinuteOutcome) {
    return this.positionFor(outcome === 'UP' ? this.options.market.upTokenId : this.options.market.downTokenId, outcome)
  }

  private positionForToken(tokenId: string) {
    const position = this.positions.get(tokenId)
    if (!position) throw new Error(`unknown market token ${tokenId}`)
    return position
  }

  private positionFor(tokenId: string, outcome: CryptoFifteenMinuteOutcome) {
    const existing = this.positions.get(tokenId)
    if (existing) return existing
    const position: ReversalPosition = { tokenId, outcome, confirmedShares: 0, reservedSellShares: 0, reverseActive: false }
    this.positions.set(tokenId, position)
    return position
  }

  private emit() {
    this.options.onChange?.(this.snapshot())
  }

  private emitEvent(event: ReversalAuditEvent) {
    try {
      this.options.onEvent?.(event)
    } catch (error) {
      // Audit must never turn a live exit into a failed liquidation path.
      this.options.onError?.(error)
    }
  }
}
