import { withinLimits } from './filters'
import type { LiveRow } from './scan'
import type { RecordPair } from './trial'

const ms = (n: number) => Math.round(n * 100) / 100

// Wall time anchors the WS signal. All subsequent intervals use a monotonic clock.
export class ExecutionTiming {
  private readonly start = performance.now()
  private readonly dispatch: number
  private since = this.start
  private phase = 'prepare'
  private readonly durations: Record<string, number> = {}
  private readonly failed: string[] = []
  private readonly pending = new Set<string>()
  readonly legs: Record<string, string> = {}
  private firstLoss?: { stage: string; cause: 'missing' | 'limits' }
  costCap?: number
  bookSkewMs?: number
  constructor(private readonly signal: RecordPair['confirmed']) {
    this.dispatch = Math.max(0, Date.now() - signal.at)
  }

  // Diagnostic only. A missing quote can be a feed gap, and prices can recover.
  observe(row: LiveRow, config: RecordPair['config']) {
    const { market, condition, quote } = this.signal
    if (this.firstLoss || market !== row.id || condition !== row.conditionId) return
    const next = row.quotes.find((q) => q.i === quote.i && q.q === quote.q)
    if (next?.positive && withinLimits(next.q, next.costCap, config)) return
    this.mark('firstLossAt')
    this.firstLoss = { stage: this.phase, cause: next?.costCap == null ? 'missing' : 'limits' }
  }

  mark(name: string) {
    this.durations[name] = ms(this.dispatch + performance.now() - this.start)
  }

  enter(name: string) {
    const now = performance.now()
    this.durations[this.phase] = ms(now - this.since)
    this.since = now
    this.phase = name
  }

  async measure<T>(name: string, work: () => Promise<T>): Promise<T> {
    const start = performance.now()
    this.pending.add(name)
    try {
      return await work()
    } catch (err) {
      this.failed.push(name)
      throw err
    } finally {
      this.pending.delete(name)
      this.durations[name] = ms(performance.now() - start)
    }
  }

  report(result: string, reason?: string) {
    const stage = this.phase
    this.enter('done')
    this.mark('total')
    const { at, condition, market, quote } = this.signal
    // Allow-list fields. Never serialize a broker response, signed order or exception.
    console.log(
      'sports timing',
      JSON.stringify({
        at,
        condition,
        market,
        i: quote.i,
        q: quote.q,
        signalCap: quote.costCap,
        costCap: this.costCap,
        bookSkewMs: this.bookSkewMs,
        result,
        stage,
        reason,
        legs: this.legs,
        firstLoss: this.firstLoss,
        failed: this.failed,
        pending: Array.from(this.pending),
        ms: { dispatch: this.dispatch, ...this.durations },
      }),
    )
  }
}
