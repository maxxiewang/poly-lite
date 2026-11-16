import type { HistoryFloorEvidence, HistoryWindow } from './price-history'
import type { BucketProgress } from './status-types'
import { weatherCities } from '../app/weather/cities'

const entries = new Map([
  [49, 90], [51, 90], [6, 90],
  [44, 93],
  [33, 90], [29, 90], [47, 91], [37, 90],
])

export const cities = weatherCities.flatMap(city => {
  const threshold = entries.get(city.id)
  return threshold === undefined ? [] : [{ ...city, threshold: threshold / 100 }]
})
if (cities.length !== entries.size) throw new Error('Weather entry city configuration mismatch')

export const FLOOR = 0.65
export const MAX_SAMPLE_AGE_MS = 300_000

export type Quote = { at: number; ask: number | null }
export type Bucket = { token: string; conditionId: string; label: string; indicativePrice?: number }
export type Market = {
  key: string
  slug: string
  day: string
  city: typeof cities[number]
  buckets: Bucket[]
  preopen: boolean
  accepting: boolean
}
export type Signal = {
  attemptId?: string
  market: Market
  bucket?: Bucket
  ask?: number
  previousAsk?: number | null
  at: number
  crossedTokens?: string[]
  recovery?: { source: 'current_conditions' | 'historical_cross' | 'confirmed_not_sent' | 'rolling_window' | 'pre_submit_retry'; evidenceAt: number;
    previousPrice?: number; price?: number; maxPrice?: number }
  historyAt?: number
  historyFetchedAt?: number | null
  newestHistoryAt?: number | null
  historyFloorEvidence?: HistoryFloorEvidence
  samples: number
  minimum: number | null
  openingVerified: boolean
  reason: string
}

export class MarketWatch {
  private readonly lastSeenAsks = new Map<string, { at: number; ask: number }>()
  private readonly quotes = new Map<string, Quote>()
  openingVerified = false
  revision = 0
  private gapReason: string | undefined
  private readonly tokenGapReasons = new Map<string, string>()
  private readonly tokenRevisions = new Map<string, number>()
  private waiting: { bucket: Bucket; at: number } | undefined
  consumed = false

  constructor(public market: Market) {}

  gap(reason?: string) {
    this.gapReason = reason
    this.tokenGapReasons.clear()
    this.revision++
    this.openingVerified = false
    this.quotes.clear()
    this.tokenRevisions.clear()
    this.waiting = undefined
  }

  tokenRevision(token: string) {
    return this.tokenRevisions.get(token) ?? 0
  }

  invalidateToken(token: string, reason?: string) {
    if (reason) this.tokenGapReasons.set(token, reason)
    this.openingVerified = false
    this.quotes.delete(token)
    this.tokenRevisions.set(token, this.tokenRevision(token) + 1)
    if (this.waiting?.bucket.token === token) this.waiting = undefined
  }

  seedQuote(token: string, ask: number, at: number) {
    if (this.consumed || this.currentAsk(token, at) !== null) return false
    if ((this.quotes.get(token)?.at ?? -Infinity) >= at) return false
    this.setQuote(token, { at, ask })
    return true
  }

  private setQuote(token: string, quote: Quote) {
    this.quotes.set(token, quote)
    if (quote.ask !== null) this.lastSeenAsks.set(token, { at: quote.at, ask: quote.ask })
  }

  recentSeenAsk(token: string, now: number) {
    const quote = this.lastSeenAsks.get(token)
    return quote && now - quote.at <= 10 * 60_000 ? quote.ask : null
  }

  currentAsk(token: string, time: number) {
    const quote = this.quotes.get(token)
    return quote && quote.at <= time && time - quote.at <= MAX_SAMPLE_AGE_MS ? quote.ask : null
  }

  progress(at: number, history: (token: string, at: number) => HistoryWindow): BucketProgress[] {
    const threshold = this.market.city.threshold
    return this.market.buckets.map(bucket => {
      const last = this.quotes.get(bucket.token)
      const lastSeen = this.lastSeenAsks.get(bucket.token)
      const ask = this.currentAsk(bucket.token, at)
      const { samples, minimum, fetchedAt, newestAt, floorEvidence } = history(bucket.token, at)
      const reason = !last ? 'no_quote' : last.ask === null ? 'no_ask'
        : this.waiting?.bucket.token === bucket.token ? 'waiting_history_floor'
        : ask === null ? 'stale_quote' : ask >= threshold ? 'above_threshold'
        : samples !== 60 ? 'price_history_incomplete' : minimum! < FLOOR ? 'below_floor' : 'awaiting_cross'
      return { label: bucket.label, ask, samples, minimum, latestBelowFloor: floorEvidence?.below.at(-1), belowFloorSamples: floorEvidence?.below, historyFetchedAt: fetchedAt, newestHistoryAt: newestAt,
        lastSeenAsk: lastSeen?.ask, lastSeenAt: lastSeen?.at, lastQuoteAt: last?.at ?? null,
        gapCount: this.tokenRevision(bucket.token), gapReason: this.tokenGapReasons.get(bucket.token) ?? this.gapReason, reason }
    })
  }

  observePreopen() {
    if (!this.consumed && this.market.preopen && this.quotes.size === this.market.buckets.length) {
      this.openingVerified = true
    }
  }

  update(updates: Map<string, number | null>, at: number, allowSignal = true): Signal | undefined {
    const hits: { bucket: Bucket; previousAsk: number; ask: number }[] = []
    for (const bucket of this.market.buckets) {
      if (!updates.has(bucket.token)) continue
      const ask = updates.get(bucket.token) ?? null
      const previousAsk = this.currentAsk(bucket.token, at)
      if (this.waiting?.bucket.token === bucket.token && (ask === null || ask < this.market.city.threshold)) {
        this.waiting = undefined
      }
      if (allowSignal && !this.consumed && ask !== null && ask >= this.market.city.threshold &&
        previousAsk !== null && previousAsk < this.market.city.threshold) hits.push({ bucket, previousAsk, ask })
      this.setQuote(bucket.token, { at, ask })
    }
    if (this.waiting || !hits.length) return
    return { market: this.market, ...hits[0], at, samples: 0, minimum: null, openingVerified: this.openingVerified,
      crossedTokens: hits.length > 1 ? hits.map(hit => hit.bucket.token) : undefined,
      reason: hits.length > 1 ? 'ambiguous_first_touch' : 'history_pending' }
  }

  qualify(signal: Signal, history: HistoryWindow, historyAt: number): Signal {
    const reason = history.samples !== 60 || history.minimum === null ? 'history_incomplete'
      : signal.ask === 1 ? 'first_touch_at_100'
      : history.minimum < FLOOR ? 'history_below_floor'
      : 'qualified'
    if (reason === 'history_below_floor' && signal.bucket) {
      const ask = this.quotes.get(signal.bucket.token)?.ask
      if (ask != null && ask >= this.market.city.threshold) this.waiting = { bucket: signal.bucket, at: signal.at }
    }
    if (reason === 'first_touch_at_100') this.consumed = true
    return { ...signal, samples: history.samples, minimum: history.minimum, historyAt,
      historyFetchedAt: history.fetchedAt, newestHistoryAt: history.newestAt,
      historyFloorEvidence: reason === 'history_below_floor' ? history.floorEvidence : undefined, reason }
  }

  get waitingCross() { return this.waiting }

  qualifyWaiting(history: HistoryWindow, at: number): Signal | undefined {
    const waiting = this.waiting
    if (!waiting || this.consumed || history.samples !== 60 || history.minimum === null || history.minimum < FLOOR) return
    const ask = this.quotes.get(waiting.bucket.token)?.ask
    if (ask == null || ask < this.market.city.threshold || ask >= 1) return
    this.waiting = undefined
    return {
      market: this.market, bucket: waiting.bucket, ask, at, historyAt: at,
      recovery: { source: 'rolling_window', evidenceAt: waiting.at },
      samples: history.samples, minimum: history.minimum, historyFetchedAt: history.fetchedAt,
      newestHistoryAt: history.newestAt, openingVerified: this.openingVerified, reason: 'qualified',
    }
  }
}
