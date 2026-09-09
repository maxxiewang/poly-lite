/**
 * Deterministic state machine for one ETH 15-minute threshold market.
 *
 * The ordered checkpoints implement the skip-only fallback policy used in
 * the backtest: a checkpoint with favourite >= H is skipped; the first one
 * with favourite < H owns the market until settlement.  A market can emit at
 * most one entry.
 */

export type CryptoFifteenMinuteAsset = 'BTC' | 'ETH'
export type CryptoFifteenMinuteOutcome = 'UP' | 'DOWN'

export type CryptoFifteenMinuteMarket = {
  asset: CryptoFifteenMinuteAsset
  eventSlug: string
  conditionId: string
  windowStartMs: number
  windowEndMs: number
  upTokenId: string
  downTokenId: string
  minOrderSize: number | null
}

export type FifteenMinuteThresholdConfig = {
  takeoverMinutes: readonly number[]
  targetPrice: number
  maxSnapshotDelayMs: number
  maxSnapshotQuoteAgeMs: number
}

export type FifteenMinuteThresholdStatus =
  | 'waiting_takeover'
  | 'armed'
  | 'all_takeovers_skipped'
  | 'snapshot_data_missing'
  | 'entry_claimed'
  | 'paper_entry'
  | 'order_submitted'
  | 'order_rejected'
  | 'expired'

export type FifteenMinuteSnapshot = {
  takeoverMinute: number
  checkpointAtMs: number
  observedAtMs: number
  favouriteAsk: number
  upAsk: number
  downAsk: number
  decision: 'armed' | 'skipped'
}

export type FifteenMinuteThresholdEntry = {
  asset: CryptoFifteenMinuteAsset
  eventSlug: string
  conditionId: string
  outcome: CryptoFifteenMinuteOutcome
  tokenId: string
  targetPrice: number
  observedAsk: number
  crossedAtMs: number
  takeoverMinute: number
}

type Quote = { ask: number | null; previousAsk: number | null; updatedAtMs: number | null }

function validAsk(value: number | null): value is number {
  return value != null && Number.isFinite(value) && value > 0 && value < 1
}

function assertConfig(config: FifteenMinuteThresholdConfig) {
  if (!Number.isFinite(config.targetPrice) || config.targetPrice <= 0 || config.targetPrice >= 1) {
    throw new Error('targetPrice must be between 0 and 1')
  }
  if (!Number.isFinite(config.maxSnapshotDelayMs) || config.maxSnapshotDelayMs < 0
    || !Number.isFinite(config.maxSnapshotQuoteAgeMs) || config.maxSnapshotQuoteAgeMs < 0) {
    throw new Error('snapshot timing limits must be non-negative')
  }
  const minutes = [...config.takeoverMinutes]
  if (!minutes.length || minutes.some((minute) => !Number.isInteger(minute) || minute < 1 || minute >= 15)
    || minutes.some((minute, index) => index > 0 && minute <= minutes[index - 1]!)) {
    throw new Error('takeoverMinutes must be strictly increasing integers between 1 and 14')
  }
}

export class CryptoFifteenMinuteThresholdEngine {
  private readonly quotes: Record<CryptoFifteenMinuteOutcome, Quote> = {
    UP: { ask: null, previousAsk: null, updatedAtMs: null },
    DOWN: { ask: null, previousAsk: null, updatedAtMs: null },
  }
  private status: FifteenMinuteThresholdStatus = 'waiting_takeover'
  private nextTakeoverIndex = 0
  private armedTakeoverMinute: number | null = null
  private snapshots: FifteenMinuteSnapshot[] = []
  private entry: FifteenMinuteThresholdEntry | null = null

  constructor(readonly market: CryptoFifteenMinuteMarket, readonly config: FifteenMinuteThresholdConfig) {
    assertConfig(config)
    if (market.windowEndMs - market.windowStartMs !== 15 * 60_000) throw new Error('market window must be 15 minutes')
  }

  get currentStatus() { return this.status }
  get currentEntry() { return this.entry ? { ...this.entry } : null }
  get currentSnapshots() { return this.snapshots.map((snapshot) => ({ ...snapshot })) }
  get currentTakeoverMinute() { return this.armedTakeoverMinute }
  get nextTakeoverAtMs() {
    if (this.status !== 'waiting_takeover') return null
    const minute = this.config.takeoverMinutes[this.nextTakeoverIndex]
    return minute == null ? null : this.market.windowStartMs + minute * 60_000
  }
  getQuote(outcome: CryptoFifteenMinuteOutcome) {
    const quote = this.quotes[outcome]
    return { ask: quote.ask, updatedAtMs: quote.updatedAtMs }
  }

  updateAsk(outcome: CryptoFifteenMinuteOutcome, ask: number | null, updatedAtMs: number) {
    if (!Number.isFinite(updatedAtMs)) throw new Error('updatedAtMs must be finite')
    const quote = this.quotes[outcome]
    quote.previousAsk = quote.ask
    quote.ask = validAsk(ask) ? ask : null
    quote.updatedAtMs = updatedAtMs
  }

  /** Call after every book update and timing pulse. Returns an entry once only. */
  advance(nowMs: number): FifteenMinuteThresholdEntry | null {
    if (!Number.isFinite(nowMs) || this.isTerminal()) return null
    if (nowMs >= this.market.windowEndMs) {
      this.status = 'expired'
      return null
    }

    if (this.status === 'waiting_takeover') return this.advanceCheckpoint(nowMs)
    if (this.status !== 'armed') return null

    const candidates = (['UP', 'DOWN'] as const)
      .map((outcome) => ({ outcome, quote: this.quotes[outcome] }))
      .filter(({ quote }) => validAsk(quote.previousAsk) && validAsk(quote.ask)
        && quote.previousAsk! < this.config.targetPrice
        && quote.ask! >= this.config.targetPrice
        && (quote.updatedAtMs ?? 0) > this.armedAtMs())
      .sort((left, right) => (left.quote.updatedAtMs ?? Number.MAX_SAFE_INTEGER)
        - (right.quote.updatedAtMs ?? Number.MAX_SAFE_INTEGER) || left.outcome.localeCompare(right.outcome))
    const candidate = candidates[0]
    if (!candidate || candidate.quote.ask == null || candidate.quote.updatedAtMs == null || this.armedTakeoverMinute == null) return null

    this.entry = {
      asset: this.market.asset, eventSlug: this.market.eventSlug, conditionId: this.market.conditionId,
      outcome: candidate.outcome,
      tokenId: candidate.outcome === 'UP' ? this.market.upTokenId : this.market.downTokenId,
      targetPrice: this.config.targetPrice, observedAsk: candidate.quote.ask,
      crossedAtMs: candidate.quote.updatedAtMs, takeoverMinute: this.armedTakeoverMinute,
    }
    this.status = 'entry_claimed'
    return { ...this.entry }
  }

  completeEntry(status: 'paper_entry' | 'order_submitted' | 'order_rejected') {
    if (this.status !== 'entry_claimed') throw new Error(`cannot complete entry from ${this.status}`)
    this.status = status
  }

  private advanceCheckpoint(nowMs: number): FifteenMinuteThresholdEntry | null {
    const checkpointAtMs = this.nextTakeoverAtMs
    if (checkpointAtMs == null) {
      this.status = 'all_takeovers_skipped'
      return null
    }
    if (nowMs < checkpointAtMs) return null
    if (nowMs > checkpointAtMs + this.config.maxSnapshotDelayMs) {
      this.status = 'snapshot_data_missing'
      return null
    }
    const up = this.quotes.UP
    const down = this.quotes.DOWN
    if (!validAsk(up.ask) || !validAsk(down.ask) || up.updatedAtMs == null || down.updatedAtMs == null
      || up.updatedAtMs < checkpointAtMs - this.config.maxSnapshotQuoteAgeMs
      || down.updatedAtMs < checkpointAtMs - this.config.maxSnapshotQuoteAgeMs) return null

    const favouriteAsk = Math.max(up.ask, down.ask)
    const takeoverMinute = this.config.takeoverMinutes[this.nextTakeoverIndex]!
    const decision = favouriteAsk < this.config.targetPrice ? 'armed' : 'skipped'
    this.snapshots.push({ takeoverMinute, checkpointAtMs, observedAtMs: nowMs, favouriteAsk, upAsk: up.ask, downAsk: down.ask, decision })
    if (decision === 'armed') {
      this.armedTakeoverMinute = takeoverMinute
      this.status = 'armed'
      return null
    }
    this.nextTakeoverIndex += 1
    if (this.nextTakeoverIndex >= this.config.takeoverMinutes.length) this.status = 'all_takeovers_skipped'
    return null
  }

  private armedAtMs() {
    const snapshot = this.snapshots[this.snapshots.length - 1]
    return snapshot?.checkpointAtMs ?? Number.MAX_SAFE_INTEGER
  }

  private isTerminal() {
    return this.status === 'all_takeovers_skipped' || this.status === 'snapshot_data_missing'
      || this.status === 'paper_entry' || this.status === 'order_submitted'
      || this.status === 'order_rejected' || this.status === 'expired'
  }
}
