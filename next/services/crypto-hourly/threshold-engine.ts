/**
 * Deterministic state machine for the BTC/ETH 1h threshold strategy.
 *
 * It deliberately has no network or order-client dependency.  The service
 * layer supplies executable best asks and decides whether a claimed entry is
 * paper or live.  Prices before snapshotAt are retained only as the latest
 * quote; they can never produce an entry.
 */

export type CryptoHourlyAsset = 'BTC' | 'ETH'
export type CryptoHourlyOutcome = 'UP' | 'DOWN'

export type CryptoHourlyMarket = {
  asset: CryptoHourlyAsset
  eventSlug: string
  conditionId: string
  windowStartMs: number
  windowEndMs: number
  upTokenId: string
  downTokenId: string
}

export type ThresholdEngineConfig = {
  snapshotMinute: number
  targetPrice: number
}

export type ThresholdEngineStatus =
  | 'waiting_snapshot'
  | 'armed'
  | 'snapshot_skipped'
  | 'entry_claimed'
  | 'paper_entry'
  | 'order_submitted'
  | 'order_rejected'
  | 'control_suppressed'
  | 'expired'

export type ThresholdEntry = {
  asset: CryptoHourlyAsset
  eventSlug: string
  conditionId: string
  outcome: CryptoHourlyOutcome
  tokenId: string
  targetPrice: number
  observedAsk: number
  crossedAtMs: number
}

type Quote = {
  ask: number | null
  previousAsk: number | null
  updatedAtMs: number | null
}

function assertConfig(config: ThresholdEngineConfig) {
  if (!Number.isInteger(config.snapshotMinute) || config.snapshotMinute < 1 || config.snapshotMinute >= 60) {
    throw new Error('snapshotMinute must be an integer between 1 and 59')
  }
  if (!Number.isFinite(config.targetPrice) || config.targetPrice <= 0 || config.targetPrice >= 1) {
    throw new Error('targetPrice must be between 0 and 1')
  }
}

function validAsk(value: number | null): value is number {
  return value != null && Number.isFinite(value) && value > 0 && value < 1
}

/**
 * The one-hour strategy's exact semantics:
 *
 * - snapshot only once, at/after T, and never look back before it;
 * - arm only when the favourite's executable ask is below H at T;
 * - do not lock a direction at T;
 * - claim exactly one entry when either ask first crosses H from below.
 *
 * A crossing above H still claims the entry.  The service must submit a FAK
 * with price cap H, so that a skipped price level becomes a no-fill rather
 * than an implicit decision to pay more than H.
 */
export class CryptoHourlyThresholdEngine {
  private readonly quotes: Record<CryptoHourlyOutcome, Quote> = {
    UP: { ask: null, previousAsk: null, updatedAtMs: null },
    DOWN: { ask: null, previousAsk: null, updatedAtMs: null },
  }

  private status: ThresholdEngineStatus = 'waiting_snapshot'
  private snapshot: { atMs: number; favouriteAsk: number; upAsk: number; downAsk: number } | null = null
  private entry: ThresholdEntry | null = null

  constructor(
    readonly market: CryptoHourlyMarket,
    readonly config: ThresholdEngineConfig,
  ) {
    assertConfig(config)
    if (market.windowEndMs - market.windowStartMs !== 60 * 60_000) throw new Error('market window must be one hour')
  }

  get snapshotAtMs() {
    return this.market.windowStartMs + this.config.snapshotMinute * 60_000
  }

  get currentStatus() {
    return this.status
  }

  get currentSnapshot() {
    return this.snapshot ? { ...this.snapshot } : null
  }

  get currentEntry() {
    return this.entry ? { ...this.entry } : null
  }

  getQuote(outcome: CryptoHourlyOutcome) {
    const quote = this.quotes[outcome]
    return { ask: quote.ask, updatedAtMs: quote.updatedAtMs }
  }

  updateAsk(outcome: CryptoHourlyOutcome, ask: number | null, updatedAtMs: number) {
    if (!Number.isFinite(updatedAtMs)) throw new Error('updatedAtMs must be finite')
    const quote = this.quotes[outcome]
    quote.previousAsk = quote.ask
    quote.ask = validAsk(ask) ? ask : null
    quote.updatedAtMs = updatedAtMs
  }

  /** Returns an entry exactly once. Call this after every quote update and timer tick. */
  advance(nowMs: number): ThresholdEntry | null {
    if (!Number.isFinite(nowMs)) throw new Error('nowMs must be finite')
    if (this.isTerminal()) return null

    if (nowMs >= this.market.windowEndMs) {
      this.status = 'expired'
      return null
    }

    if (this.status === 'waiting_snapshot') {
      if (nowMs < this.snapshotAtMs) return null
      const upAsk = this.quotes.UP.ask
      const downAsk = this.quotes.DOWN.ask
      if (!validAsk(upAsk) || !validAsk(downAsk)) return null

      const favouriteAsk = Math.max(upAsk, downAsk)
      this.snapshot = { atMs: nowMs, favouriteAsk, upAsk, downAsk }
      if (favouriteAsk >= this.config.targetPrice) {
        this.status = 'snapshot_skipped'
        return null
      }
      this.status = 'armed'
      return null
    }

    if (this.status !== 'armed') return null
    const candidates = (['UP', 'DOWN'] as const)
      .map((outcome) => ({ outcome, quote: this.quotes[outcome] }))
      .filter(({ quote }) => validAsk(quote.previousAsk) && validAsk(quote.ask)
        && quote.previousAsk! < this.config.targetPrice
        && quote.ask! >= this.config.targetPrice)
      .sort((left, right) => {
        const timeDelta = (left.quote.updatedAtMs ?? Number.MAX_SAFE_INTEGER) - (right.quote.updatedAtMs ?? Number.MAX_SAFE_INTEGER)
        return timeDelta || left.outcome.localeCompare(right.outcome)
      })
    const candidate = candidates[0]
    if (!candidate || candidate.quote.ask == null || candidate.quote.updatedAtMs == null) return null

    this.entry = {
      asset: this.market.asset,
      eventSlug: this.market.eventSlug,
      conditionId: this.market.conditionId,
      outcome: candidate.outcome,
      tokenId: candidate.outcome === 'UP' ? this.market.upTokenId : this.market.downTokenId,
      targetPrice: this.config.targetPrice,
      observedAsk: candidate.quote.ask,
      crossedAtMs: candidate.quote.updatedAtMs,
    }
    this.status = 'entry_claimed'
    return { ...this.entry }
  }

  completeEntry(status: 'paper_entry' | 'order_submitted' | 'order_rejected' | 'control_suppressed') {
    if (this.status !== 'entry_claimed') throw new Error(`cannot complete entry from ${this.status}`)
    this.status = status
  }

  private isTerminal() {
    return this.status === 'snapshot_skipped'
      || this.status === 'paper_entry'
      || this.status === 'order_submitted'
      || this.status === 'order_rejected'
      || this.status === 'control_suppressed'
      || this.status === 'expired'
  }
}
