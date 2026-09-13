/**
 * Deterministic state machine for one 15-minute checkpoint monitor.
 * A monitor snapshots at one configured minute, arms only when both outcomes
 * are below H, then emits its first subsequent upward crossing of H.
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
}

export type FifteenMinuteCheckpointConfig = {
  takeoverMinute: number
  targetPrice: number
  maxSnapshotDelayMs: number
  maxSnapshotQuoteAgeMs: number
}

export type FifteenMinuteThresholdConfig = Omit<FifteenMinuteCheckpointConfig, 'takeoverMinute'> & {
  takeoverMinutes: readonly number[]
  /**
   * A separate continuous monitor for the final minute. It intentionally does
   * not inherit the earlier checkpoint threshold: BTC/ETH both use 60c here.
   */
  finalMinuteTargetPrice: number
}

export type FifteenMinuteThresholdStatus =
  | 'waiting_takeover'
  | 'armed'
  | 'checkpoint_skipped'
  | 'snapshot_data_missing'
  | 'entry_claimed'
  | 'paper_entry'
  | 'order_submitted'
  | 'order_rejected'
  | 'duplicate_suppressed'
  | 'control_suppressed'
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
  /** Present for opposite-hold entries; outcome/tokenId identify the BUY. */
  signalOutcome?: CryptoFifteenMinuteOutcome
  signalTokenId?: string
  signalObservedAsk?: number
  executionObservedAsk?: number | null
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

function assertCheckpointConfig(config: FifteenMinuteCheckpointConfig) {
  if (!Number.isFinite(config.targetPrice) || config.targetPrice <= 0 || config.targetPrice >= 1) {
    throw new Error('targetPrice must be between 0 and 1')
  }
  if (!Number.isFinite(config.maxSnapshotDelayMs) || config.maxSnapshotDelayMs < 0
    || !Number.isFinite(config.maxSnapshotQuoteAgeMs) || config.maxSnapshotQuoteAgeMs < 0) {
    throw new Error('snapshot timing limits must be non-negative')
  }
  if (!Number.isInteger(config.takeoverMinute) || config.takeoverMinute < 1 || config.takeoverMinute >= 15) {
    throw new Error('takeoverMinute must be an integer between 1 and 14')
  }
}

function assertConfig(config: FifteenMinuteThresholdConfig) {
  const minutes = [...config.takeoverMinutes]
  if (!minutes.length || minutes.some((minute) => !Number.isInteger(minute) || minute < 1 || minute >= 14)
    || minutes.some((minute, index) => index > 0 && minute <= minutes[index - 1]!)) {
    throw new Error('takeoverMinutes must be strictly increasing integers between 1 and 13')
  }
  assertCheckpointConfig({ ...config, takeoverMinute: minutes[0]! })
  assertCheckpointConfig({ ...config, targetPrice: config.finalMinuteTargetPrice, takeoverMinute: 14 })
}

export class CryptoFifteenMinuteThresholdEngine {
  private readonly quotes: Record<CryptoFifteenMinuteOutcome, Quote> = {
    UP: { ask: null, previousAsk: null, updatedAtMs: null },
    DOWN: { ask: null, previousAsk: null, updatedAtMs: null },
  }
  private status: FifteenMinuteThresholdStatus = 'waiting_takeover'
  private armedTakeoverMinute: number | null = null
  private snapshots: FifteenMinuteSnapshot[] = []
  private entry: FifteenMinuteThresholdEntry | null = null

  constructor(readonly market: CryptoFifteenMinuteMarket, readonly config: FifteenMinuteCheckpointConfig) {
    assertCheckpointConfig(config)
    if (market.windowEndMs - market.windowStartMs !== 15 * 60_000) throw new Error('market window must be 15 minutes')
  }

  get currentStatus() { return this.status }
  get currentEntry() { return this.entry ? { ...this.entry } : null }
  get currentSnapshots() { return this.snapshots.map((snapshot) => ({ ...snapshot })) }
  get currentTakeoverMinute() { return this.armedTakeoverMinute }
  get nextTakeoverAtMs() {
    if (this.status !== 'waiting_takeover') return null
    return this.market.windowStartMs + this.config.takeoverMinute * 60_000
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

  completeEntry(status: 'paper_entry' | 'order_submitted' | 'order_rejected' | 'duplicate_suppressed' | 'control_suppressed') {
    if (this.status !== 'entry_claimed') throw new Error(`cannot complete entry from ${this.status}`)
    this.status = status
  }

  private advanceCheckpoint(nowMs: number): FifteenMinuteThresholdEntry | null {
    const checkpointAtMs = this.market.windowStartMs + this.config.takeoverMinute * 60_000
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
    const takeoverMinute = this.config.takeoverMinute
    const decision = favouriteAsk < this.config.targetPrice ? 'armed' : 'skipped'
    this.snapshots.push({ takeoverMinute, checkpointAtMs, observedAtMs: nowMs, favouriteAsk, upAsk: up.ask, downAsk: down.ask, decision })
    if (decision === 'armed') {
      this.armedTakeoverMinute = takeoverMinute
      this.status = 'armed'
      return null
    }
    this.status = 'checkpoint_skipped'
    return null
  }

  private armedAtMs() {
    const snapshot = this.snapshots[this.snapshots.length - 1]
    return snapshot?.checkpointAtMs ?? Number.MAX_SAFE_INTEGER
  }

  private isTerminal() {
    return this.status === 'checkpoint_skipped' || this.status === 'snapshot_data_missing'
      || this.status === 'paper_entry' || this.status === 'order_submitted'
      || this.status === 'order_rejected' || this.status === 'duplicate_suppressed' || this.status === 'control_suppressed'
      || this.status === 'expired'
  }
}

/**
 * Four independent checkpoint monitors (10--13m), plus a distinct 14:00--15:00
 * continuous reversal fallback. Checkpoints retain the original arm-and-cross
 * rule. The final leg has its own 60c threshold and its own one-order budget.
 */
export type FifteenMinuteAdditiveEntry = FifteenMinuteThresholdEntry & {
  monitorKey: `checkpoint_${number}m` | 'final_reversal_14m'
}

export type FifteenMinuteAdditiveSnapshot = FifteenMinuteSnapshot & {
  monitorKey: FifteenMinuteAdditiveEntry['monitorKey'] | `bidirectional_reversal_${number}m` | `single_entry_hold_${number}m`
}

type AdditiveMonitorEngine = Pick<CryptoFifteenMinuteThresholdEngine,
  'currentStatus' | 'currentSnapshots' | 'nextTakeoverAtMs' | 'getQuote' | 'updateAsk' | 'advance' | 'completeEntry'>

type AdditiveMonitor = {
  key: FifteenMinuteAdditiveEntry['monitorKey']
  engine: AdditiveMonitorEngine
}

/**
 * Final-minute reversal fallback. Unlike a checkpoint monitor, each outcome
 * can become armed at any point from 14:00 when it trades below H. Its next
 * up-cross of H is eligible. The monitor emits one entry per market, which
 * matches the old 14m leg's one-order budget while catching a late reversal.
 */
export class CryptoFifteenMinuteFinalMinuteReversalEngine {
  private readonly quotes: Record<CryptoFifteenMinuteOutcome, Quote> = {
    UP: { ask: null, previousAsk: null, updatedAtMs: null },
    DOWN: { ask: null, previousAsk: null, updatedAtMs: null },
  }
  private readonly armedOutcomes = new Set<CryptoFifteenMinuteOutcome>()
  private readonly initialTouchOutcomes = new Set<CryptoFifteenMinuteOutcome>()
  private readonly snapshots: FifteenMinuteSnapshot[] = []
  private status: FifteenMinuteThresholdStatus = 'waiting_takeover'
  private entry: FifteenMinuteThresholdEntry | null = null
  private capturedInitialSnapshot = false

  constructor(readonly market: CryptoFifteenMinuteMarket, readonly config: Omit<FifteenMinuteCheckpointConfig, 'takeoverMinute'>) {
    if (market.windowEndMs - market.windowStartMs !== 15 * 60_000) throw new Error('market window must be 15 minutes')
    assertCheckpointConfig({ ...config, takeoverMinute: 14 })
  }

  get currentStatus() { return this.status }
  get currentSnapshots() { return this.snapshots.map((snapshot) => ({ ...snapshot })) }
  get nextTakeoverAtMs() { return this.status === 'waiting_takeover' ? this.finalMinuteStartMs() : null }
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

  advance(nowMs: number): FifteenMinuteThresholdEntry | null {
    if (!Number.isFinite(nowMs) || this.isTerminal()) return null
    if (nowMs >= this.market.windowEndMs) {
      this.status = 'expired'
      return null
    }
    const finalMinuteStartMs = this.finalMinuteStartMs()
    if (nowMs < finalMinuteStartMs) return null
    this.captureInitialSnapshot(nowMs)

    const candidates = (['UP', 'DOWN'] as const).flatMap((outcome) => {
      const quote = this.quotes[outcome]
      if (!validAsk(quote.ask) || quote.updatedAtMs == null || quote.updatedAtMs < finalMinuteStartMs) return []
      const wasBelowThreshold = validAsk(quote.previousAsk) && quote.previousAsk < this.config.targetPrice
      if (quote.ask < this.config.targetPrice) this.armedOutcomes.add(outcome)
      const crossed = quote.ask >= this.config.targetPrice
        && (this.initialTouchOutcomes.has(outcome) || this.armedOutcomes.has(outcome) || wasBelowThreshold)
      if (!crossed) return []
      return [{ outcome, quote }]
    }).sort((left, right) => (left.quote.updatedAtMs ?? Number.MAX_SAFE_INTEGER) - (right.quote.updatedAtMs ?? Number.MAX_SAFE_INTEGER)
      || left.outcome.localeCompare(right.outcome))
    const candidate = candidates[0]
    if (!candidate || candidate.quote.ask == null || candidate.quote.updatedAtMs == null) return null

    this.entry = {
      asset: this.market.asset, eventSlug: this.market.eventSlug, conditionId: this.market.conditionId,
      outcome: candidate.outcome,
      tokenId: candidate.outcome === 'UP' ? this.market.upTokenId : this.market.downTokenId,
      targetPrice: this.config.targetPrice, observedAsk: candidate.quote.ask,
      crossedAtMs: candidate.quote.updatedAtMs, takeoverMinute: 14,
    }
    this.status = 'entry_claimed'
    return { ...this.entry }
  }

  completeEntry(status: 'paper_entry' | 'order_submitted' | 'order_rejected' | 'duplicate_suppressed' | 'control_suppressed') {
    if (this.status !== 'entry_claimed') throw new Error(`cannot complete entry from ${this.status}`)
    this.status = status
  }

  private captureInitialSnapshot(nowMs: number) {
    if (this.capturedInitialSnapshot) return
    const up = this.quotes.UP
    const down = this.quotes.DOWN
    const checkpointAtMs = this.finalMinuteStartMs()
    if (!validAsk(up.ask) || !validAsk(down.ask) || up.updatedAtMs == null || down.updatedAtMs == null
      || up.updatedAtMs < checkpointAtMs - this.config.maxSnapshotQuoteAgeMs
      || down.updatedAtMs < checkpointAtMs - this.config.maxSnapshotQuoteAgeMs) return
    const favouriteAsk = Math.max(up.ask, down.ask)
    this.snapshots.push({
      takeoverMinute: 14, checkpointAtMs, observedAtMs: nowMs, favouriteAsk, upAsk: up.ask, downAsk: down.ask,
      decision: up.ask < this.config.targetPrice || down.ask < this.config.targetPrice ? 'armed' : 'skipped',
    })
    this.capturedInitialSnapshot = true
    if (up.ask < this.config.targetPrice) this.armedOutcomes.add('UP')
    if (down.ask < this.config.targetPrice) this.armedOutcomes.add('DOWN')
    if (Math.abs(up.ask - this.config.targetPrice) <= 1e-9) this.initialTouchOutcomes.add('UP')
    if (Math.abs(down.ask - this.config.targetPrice) <= 1e-9) this.initialTouchOutcomes.add('DOWN')
    if (this.status === 'waiting_takeover') this.status = 'armed'
  }

  private finalMinuteStartMs() { return this.market.windowStartMs + 14 * 60_000 }
  private isTerminal() {
    return this.status === 'entry_claimed' || this.status === 'paper_entry' || this.status === 'order_submitted'
      || this.status === 'order_rejected' || this.status === 'duplicate_suppressed' || this.status === 'control_suppressed' || this.status === 'expired'
  }
}

export class CryptoFifteenMinuteAdditiveThresholdEngine {
  private readonly monitors: AdditiveMonitor[]

  constructor(
    readonly market: CryptoFifteenMinuteMarket,
    readonly config: FifteenMinuteThresholdConfig,
  ) {
    assertConfig(config)
    this.monitors = config.takeoverMinutes.map((minute) => ({
        key: `checkpoint_${minute}m` as const,
        engine: new CryptoFifteenMinuteThresholdEngine(market, { ...config, takeoverMinute: minute }),
      }))
    this.monitors.push({
      key: 'final_reversal_14m',
      engine: new CryptoFifteenMinuteFinalMinuteReversalEngine(market, {
        targetPrice: config.finalMinuteTargetPrice,
        maxSnapshotDelayMs: config.maxSnapshotDelayMs,
        maxSnapshotQuoteAgeMs: config.maxSnapshotQuoteAgeMs,
      }),
    })
  }

  get currentStatus(): FifteenMinuteThresholdStatus {
    const statuses = this.monitors.map(({ engine }) => engine.currentStatus)
    if (statuses.includes('armed')) return 'armed'
    if (statuses.includes('entry_claimed')) return 'entry_claimed'
    return this.monitors[0]!.engine.currentStatus
  }
  get currentSnapshots(): FifteenMinuteAdditiveSnapshot[] {
    return this.monitors.flatMap(({ key, engine }) => engine.currentSnapshots.map((snapshot) => ({ ...snapshot, monitorKey: key })))
  }
  get nextTakeoverAtMs() {
    const next = this.monitors.map(({ engine }) => engine.nextTakeoverAtMs).filter((value): value is number => value != null)
    return next.length ? Math.min(...next) : null
  }
  get nextTakeoverAtMsList() {
    return Array.from(new Set(this.monitors.map(({ engine }) => engine.nextTakeoverAtMs).filter((value): value is number => value != null))).sort((a, b) => a - b)
  }
  getQuote(outcome: CryptoFifteenMinuteOutcome) { return this.monitors[0]!.engine.getQuote(outcome) }
  updateAsk(outcome: CryptoFifteenMinuteOutcome, ask: number | null, updatedAtMs: number) {
    for (const { engine } of this.monitors) engine.updateAsk(outcome, ask, updatedAtMs)
  }

  /** Returns all distinct crossings from this update, in deterministic order. */
  advance(nowMs: number): FifteenMinuteAdditiveEntry[] {
    const emitted = this.monitors.flatMap(({ key, engine }) => {
      const entry = engine.advance(nowMs)
      return entry ? [{ ...entry, monitorKey: key }] : []
    }).sort((left, right) => left.crossedAtMs - right.crossedAtMs || left.outcome.localeCompare(right.outcome)
      || left.monitorKey.localeCompare(right.monitorKey))
    const signatures = new Set<string>()
    const entries: FifteenMinuteAdditiveEntry[] = []
    for (const entry of emitted) {
      const signature = `${entry.outcome}:${entry.crossedAtMs}:${entry.targetPrice}`
      if (signatures.has(signature)) {
        this.monitorFor(entry).completeEntry('duplicate_suppressed')
      } else {
        signatures.add(signature)
        entries.push(entry)
      }
    }
    return entries
  }

  completeEntry(entry: FifteenMinuteAdditiveEntry, status: 'paper_entry' | 'order_submitted' | 'order_rejected' | 'control_suppressed') {
    this.monitorFor(entry).completeEntry(status)
  }

  private monitorFor(entry: FifteenMinuteAdditiveEntry) {
    const monitor = this.monitors.find(({ key }) => key === entry.monitorKey)
    if (!monitor) throw new Error(`unknown checkpoint monitor ${entry.monitorKey}`)
    return monitor.engine
  }
}

/**
 * A two-direction, one-entry-per-direction reversal leg.  Unlike checkpoint
 * legs, a direction arms independently whenever it is observed below the
 * threshold from `startMinute` onward.  Its first later touch/crossing emits
 * an entry.  Once an entry has been handed to the execution layer, that
 * direction is consumed for the remainder of the market window.
 */
export type FifteenMinuteBidirectionalReversalConfig = {
  startMinute: number
  targetPrice: number
  maxSnapshotQuoteAgeMs: number
}

export type FifteenMinuteBidirectionalReversalEntry = FifteenMinuteThresholdEntry & {
  monitorKey: `bidirectional_reversal_${number}m`
}

export class CryptoFifteenMinuteBidirectionalReversalEngine {
  private readonly quotes: Record<CryptoFifteenMinuteOutcome, Quote> = {
    UP: { ask: null, previousAsk: null, updatedAtMs: null },
    DOWN: { ask: null, previousAsk: null, updatedAtMs: null },
  }
  private readonly armed = new Set<CryptoFifteenMinuteOutcome>()
  private readonly consumed = new Set<CryptoFifteenMinuteOutcome>()
  private readonly claimed = new Map<CryptoFifteenMinuteOutcome, FifteenMinuteBidirectionalReversalEntry>()
  private status: FifteenMinuteThresholdStatus = 'waiting_takeover'
  private capturedSnapshot = false
  private snapshots: FifteenMinuteAdditiveSnapshot[] = []

  constructor(readonly market: CryptoFifteenMinuteMarket, readonly config: FifteenMinuteBidirectionalReversalConfig) {
    if (market.windowEndMs - market.windowStartMs !== 15 * 60_000) throw new Error('market window must be 15 minutes')
    if (!Number.isFinite(config.targetPrice) || config.targetPrice <= 0 || config.targetPrice >= 1) throw new Error('targetPrice must be between 0 and 1')
    if (!Number.isInteger(config.startMinute) || config.startMinute < 1 || config.startMinute >= 15) throw new Error('startMinute must be an integer between 1 and 14')
    if (!Number.isFinite(config.maxSnapshotQuoteAgeMs) || config.maxSnapshotQuoteAgeMs < 0) throw new Error('maxSnapshotQuoteAgeMs must be non-negative')
  }

  get currentStatus() { return this.status }
  get currentSnapshots() { return this.snapshots.map((snapshot) => ({ ...snapshot })) }
  get nextTakeoverAtMs() { return this.status === 'waiting_takeover' ? this.startAtMs() : null }
  get nextTakeoverAtMsList() { return this.nextTakeoverAtMs == null ? [] : [this.nextTakeoverAtMs] }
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

  advance(nowMs: number): FifteenMinuteBidirectionalReversalEntry[] {
    if (!Number.isFinite(nowMs) || this.status === 'expired') return []
    if (nowMs >= this.market.windowEndMs) {
      this.status = 'expired'
      return []
    }
    if (nowMs < this.startAtMs()) return []
    this.captureStartSnapshot(nowMs)

    const candidates: Array<{ outcome: CryptoFifteenMinuteOutcome; quote: Quote }> = []
    for (const outcome of ['UP', 'DOWN'] as const) {
      if (this.consumed.has(outcome) || this.claimed.has(outcome)) continue
      const quote = this.quotes[outcome]
      if (!validAsk(quote.ask) || quote.updatedAtMs == null || quote.updatedAtMs < this.startAtMs()) continue
      if (quote.ask < this.config.targetPrice) {
        this.armed.add(outcome)
        this.status = 'armed'
        continue
      }
      if (this.armed.has(outcome) && quote.ask >= this.config.targetPrice) candidates.push({ outcome, quote })
    }
    if (!candidates.length) return []
    candidates.sort((left, right) => (left.quote.updatedAtMs ?? Number.MAX_SAFE_INTEGER) - (right.quote.updatedAtMs ?? Number.MAX_SAFE_INTEGER))
    const firstAt = candidates[0]!.quote.updatedAtMs!
    const simultaneous = candidates.filter(({ quote }) => quote.updatedAtMs === firstAt)
    if (simultaneous.length > 1) {
      // A coalesced snapshot cannot establish direction order.  Do not invent
      // an alphabetical priority; require a fresh below-H observation first.
      for (const { outcome } of simultaneous) this.armed.delete(outcome)
      return []
    }
    const { outcome, quote } = candidates[0]!
    const entry: FifteenMinuteBidirectionalReversalEntry = {
      asset: this.market.asset, eventSlug: this.market.eventSlug, conditionId: this.market.conditionId,
      outcome, tokenId: outcome === 'UP' ? this.market.upTokenId : this.market.downTokenId,
      targetPrice: this.config.targetPrice, observedAsk: quote.ask!, crossedAtMs: quote.updatedAtMs!,
      takeoverMinute: this.config.startMinute, monitorKey: `bidirectional_reversal_${this.config.startMinute}m`,
    }
    this.claimed.set(outcome, entry)
    this.status = 'entry_claimed'
    return [{ ...entry }]
  }

  completeEntry(entry: FifteenMinuteBidirectionalReversalEntry, _status: 'paper_entry' | 'order_submitted' | 'order_rejected' | 'control_suppressed') {
    if (!this.claimed.delete(entry.outcome)) throw new Error(`cannot complete unclaimed ${entry.outcome} entry`)
    this.consumed.add(entry.outcome)
    this.armed.delete(entry.outcome)
    this.status = this.consumed.size === 2 ? 'order_submitted' : 'armed'
  }

  private startAtMs() { return this.market.windowStartMs + this.config.startMinute * 60_000 }
  private captureStartSnapshot(nowMs: number) {
    if (this.capturedSnapshot) return
    const up = this.quotes.UP
    const down = this.quotes.DOWN
    const startAtMs = this.startAtMs()
    if (!validAsk(up.ask) || !validAsk(down.ask) || up.updatedAtMs == null || down.updatedAtMs == null
      || up.updatedAtMs < startAtMs - this.config.maxSnapshotQuoteAgeMs || down.updatedAtMs < startAtMs - this.config.maxSnapshotQuoteAgeMs) return
    this.capturedSnapshot = true
    this.snapshots = [{
      monitorKey: `bidirectional_reversal_${this.config.startMinute}m`, takeoverMinute: this.config.startMinute,
      checkpointAtMs: startAtMs, observedAtMs: nowMs, favouriteAsk: Math.max(up.ask, down.ask), upAsk: up.ask, downAsk: down.ask,
      decision: up.ask < this.config.targetPrice || down.ask < this.config.targetPrice ? 'armed' : 'skipped',
    }]
    if (up.updatedAtMs >= startAtMs && up.ask < this.config.targetPrice) this.armed.add('UP')
    if (down.updatedAtMs >= startAtMs && down.ask < this.config.targetPrice) this.armed.add('DOWN')
    if (this.armed.size) this.status = 'armed'
  }
}

/**
 * A market-level, one-entry-only leg.  Each outcome can arm independently
 * below H from `startMinute`, but the first ordered up-cross across either
 * outcome claims the entire market.  Completing that claim is terminal even
 * after a zero-match rejection or a paused-control suppression: a later
 * opposite-direction signal must never become a replacement BUY or SELL.
 */
export type FifteenMinuteSingleEntryHoldConfig = {
  entrySide?: 'signal' | 'opposite'
  startMinute: number
  targetPrice: number
  maxSnapshotQuoteAgeMs: number
}

export type FifteenMinuteSingleEntryHoldEntry = FifteenMinuteThresholdEntry & {
  monitorKey: `single_entry_hold_${number}m`
}

export class CryptoFifteenMinuteSingleEntryHoldEngine {
  private readonly quotes: Record<CryptoFifteenMinuteOutcome, Quote> = {
    UP: { ask: null, previousAsk: null, updatedAtMs: null },
    DOWN: { ask: null, previousAsk: null, updatedAtMs: null },
  }
  private readonly armed = new Set<CryptoFifteenMinuteOutcome>()
  private claimed: FifteenMinuteSingleEntryHoldEntry | null = null
  private sealed = false
  private status: FifteenMinuteThresholdStatus = 'waiting_takeover'
  private capturedSnapshot = false
  private snapshots: FifteenMinuteAdditiveSnapshot[] = []

  constructor(readonly market: CryptoFifteenMinuteMarket, readonly config: FifteenMinuteSingleEntryHoldConfig) {
    if (config.entrySide != null && config.entrySide !== 'signal' && config.entrySide !== 'opposite') throw new Error('invalid hold entry side')
    if (market.windowEndMs - market.windowStartMs !== 15 * 60_000) throw new Error('market window must be 15 minutes')
    if (!Number.isFinite(config.targetPrice) || config.targetPrice <= 0 || config.targetPrice >= 1) throw new Error('targetPrice must be between 0 and 1')
    if (!Number.isInteger(config.startMinute) || config.startMinute < 1 || config.startMinute >= 15) throw new Error('startMinute must be an integer between 1 and 14')
    if (!Number.isFinite(config.maxSnapshotQuoteAgeMs) || config.maxSnapshotQuoteAgeMs < 0) throw new Error('maxSnapshotQuoteAgeMs must be non-negative')
  }

  get currentStatus() { return this.status }
  get currentSnapshots() { return this.snapshots.map((snapshot) => ({ ...snapshot })) }
  get nextTakeoverAtMs() { return this.status === 'waiting_takeover' ? this.startAtMs() : null }
  get nextTakeoverAtMsList() { return this.nextTakeoverAtMs == null ? [] : [this.nextTakeoverAtMs] }
  getQuote(outcome: CryptoFifteenMinuteOutcome) {
    const quote = this.quotes[outcome]
    return { ask: quote.ask, updatedAtMs: quote.updatedAtMs }
  }

  updateAsk(outcome: CryptoFifteenMinuteOutcome, ask: number | null, updatedAtMs: number) {
    if (!Number.isFinite(updatedAtMs)) throw new Error('updatedAtMs must be finite')
    const quote = this.quotes[outcome]
    if (quote.updatedAtMs != null && updatedAtMs < quote.updatedAtMs) return
    if (quote.updatedAtMs != null && updatedAtMs - quote.updatedAtMs > this.config.maxSnapshotQuoteAgeMs) this.armed.delete(outcome)
    quote.previousAsk = quote.ask
    quote.ask = validAsk(ask) ? ask : null
    quote.updatedAtMs = updatedAtMs
  }

  advance(nowMs: number): FifteenMinuteSingleEntryHoldEntry[] {
    // Claim ownership is terminal for signal generation, including while the
    // asynchronous BUY is pending. Completion must retain the original entry.
    if (!Number.isFinite(nowMs) || this.claimed || this.sealed || this.status === 'expired') return []
    if (nowMs >= this.market.windowEndMs) {
      this.status = 'expired'
      return []
    }
    if (nowMs < this.startAtMs()) return []
    this.captureStartSnapshot(nowMs)

    const candidates: Array<{ outcome: CryptoFifteenMinuteOutcome; quote: Quote }> = []
    for (const outcome of ['UP', 'DOWN'] as const) {
      const quote = this.quotes[outcome]
      if (!validAsk(quote.ask) || quote.updatedAtMs == null || quote.updatedAtMs < this.startAtMs()
        || quote.updatedAtMs > nowMs || nowMs - quote.updatedAtMs > this.config.maxSnapshotQuoteAgeMs) {
        this.armed.delete(outcome)
        continue
      }
      if (quote.ask < this.config.targetPrice) {
        this.armed.add(outcome)
        this.status = 'armed'
        continue
      }
      if (this.armed.has(outcome) && quote.ask >= this.config.targetPrice) candidates.push({ outcome, quote })
    }
    if (!candidates.length) return []
    candidates.sort((left, right) => (left.quote.updatedAtMs ?? Number.MAX_SAFE_INTEGER) - (right.quote.updatedAtMs ?? Number.MAX_SAFE_INTEGER))
    const firstAt = candidates[0]!.quote.updatedAtMs!
    const simultaneous = candidates.filter(({ quote }) => quote.updatedAtMs === firstAt)
    if (simultaneous.length > 1) {
      // Do not invent a side where a coalesced feed snapshot cannot establish
      // which crossing happened first. A fresh below-H observation is needed.
      for (const { outcome } of simultaneous) this.armed.delete(outcome)
      return []
    }
    const { outcome, quote } = candidates[0]!
    const buyOutcome = this.config.entrySide === 'opposite' ? (outcome === 'UP' ? 'DOWN' : 'UP') : outcome
    const executionQuote = this.quotes[buyOutcome]
    const entry: FifteenMinuteSingleEntryHoldEntry = {
      asset: this.market.asset, eventSlug: this.market.eventSlug, conditionId: this.market.conditionId,
      outcome: buyOutcome, tokenId: buyOutcome === 'UP' ? this.market.upTokenId : this.market.downTokenId,
      targetPrice: this.config.targetPrice, observedAsk: quote.ask!, crossedAtMs: quote.updatedAtMs!,
      takeoverMinute: this.config.startMinute, monitorKey: `single_entry_hold_${this.config.startMinute}m`,
      ...(this.config.entrySide === 'opposite' ? {
        signalOutcome: outcome, signalTokenId: outcome === 'UP' ? this.market.upTokenId : this.market.downTokenId,
        signalObservedAsk: quote.ask!,
        executionObservedAsk: executionQuote.updatedAtMs != null && executionQuote.updatedAtMs <= nowMs
          && nowMs - executionQuote.updatedAtMs <= this.config.maxSnapshotQuoteAgeMs ? executionQuote.ask : null,
      } : {}),
    }
    this.claimed = entry
    this.status = 'entry_claimed'
    return [{ ...entry }]
  }

  completeEntry(entry: FifteenMinuteSingleEntryHoldEntry, status: 'paper_entry' | 'order_submitted' | 'order_rejected' | 'control_suppressed') {
    if (!this.claimed || this.claimed.outcome !== entry.outcome || this.claimed.crossedAtMs !== entry.crossedAtMs) {
      throw new Error('cannot complete unclaimed single-entry hold')
    }
    this.armed.clear()
    this.sealed = true
    this.status = status
  }

  private startAtMs() { return this.market.windowStartMs + this.config.startMinute * 60_000 }
  private captureStartSnapshot(nowMs: number) {
    if (this.capturedSnapshot) return
    const up = this.quotes.UP
    const down = this.quotes.DOWN
    const startAtMs = this.startAtMs()
    if (!validAsk(up.ask) || !validAsk(down.ask) || up.updatedAtMs == null || down.updatedAtMs == null
      || up.updatedAtMs < startAtMs - this.config.maxSnapshotQuoteAgeMs || down.updatedAtMs < startAtMs - this.config.maxSnapshotQuoteAgeMs) return
    this.capturedSnapshot = true
    this.snapshots = [{
      monitorKey: `single_entry_hold_${this.config.startMinute}m`, takeoverMinute: this.config.startMinute,
      checkpointAtMs: startAtMs, observedAtMs: nowMs, favouriteAsk: Math.max(up.ask, down.ask), upAsk: up.ask, downAsk: down.ask,
      decision: up.ask < this.config.targetPrice || down.ask < this.config.targetPrice ? 'armed' : 'skipped',
    }]
    if (up.updatedAtMs >= startAtMs && up.ask < this.config.targetPrice) this.armed.add('UP')
    if (down.updatedAtMs >= startAtMs && down.ask < this.config.targetPrice) this.armed.add('DOWN')
    if (this.armed.size) this.status = 'armed'
  }
}
