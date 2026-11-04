import type { BucketProgress } from './status-types'
import { weatherCities } from '../app/weather/cities'

const entries = new Map([
  [49, 90], [3, 90], [5, 94], [51, 90], [39, 91], [48, 90], [6, 90],
  [16, 92], [18, 93], [20, 94], [44, 93],
  [33, 90], [29, 90], [26, 90], [36, 90], [47, 91], [30, 93], [37, 90],
])

export const cities = weatherCities.flatMap(city => {
  const threshold = entries.get(city.id)
  return threshold === undefined ? [] : [{ ...city, threshold: threshold / 100 }]
})
if (cities.length !== entries.size) throw new Error('Weather entry city configuration mismatch')

export const FLOOR = 0.65
export const MAX_SPEND = 4
export const MAX_SAMPLE_AGE_MS = 300_000
export const SIGNAL_LIFETIME_MS = 5_000

export type Quote = { at: number; ask: number | null }
export type Bucket = { token: string; conditionId: string; label: string }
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
  market: Market
  bucket?: Bucket
  ask?: number
  previousAsk?: number | null
  at: number
  samples: number
  minimum: number | null
  openingVerified: boolean
  reason: string
}

function quoteAt(quotes: Quote[], time: number) {
  let low = 0, high = quotes.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (quotes[middle].at <= time) low = middle + 1
    else high = middle
  }
  const quote = quotes[low - 1]
  return quote && time - quote.at <= MAX_SAMPLE_AGE_MS ? quote.ask : null
}

function sampleWindow(quotes: Quote[], at: number) {
  if (!quotes.length) return { samples: 0, minimum: null }
  let samples = 0
  let minimum = Infinity
  for (let time = at - 3_600_000; time < at; time += 60_000) {
    const ask = quoteAt(quotes, time)
    if (ask === null) continue
    samples++
    minimum = Math.min(minimum, ask)
  }
  return { samples, minimum: samples ? minimum : null }
}

export class MarketWatch {
  readonly quotes = new Map<string, Quote[]>()
  openingVerified = false
  revision = 0
  private gapReason: string | undefined
  private readonly tokenGapReasons = new Map<string, string>()
  private readonly tokenRevisions = new Map<string, number>()
  consumed = false

  constructor(public market: Market) {}

  gap(reason?: string) {
    this.gapReason = reason
    this.tokenGapReasons.clear()
    this.revision++
    this.openingVerified = false
    this.quotes.clear()
    this.tokenRevisions.clear()
  }

  tokenRevision(token: string) {
    return this.tokenRevisions.get(token) ?? 0
  }

  invalidateToken(token: string, reason?: string) {
    if (reason) this.tokenGapReasons.set(token, reason)
    this.openingVerified = false
    this.quotes.delete(token)
    this.tokenRevisions.set(token, this.tokenRevision(token) + 1)
  }

  seedQuote(token: string, ask: number, at: number) {
    if (this.consumed || this.currentAsk(token, at) !== null) return false
    const quotes = this.quotes.get(token) ?? []
    if ((quotes.at(-1)?.at ?? -Infinity) >= at) return false
    this.appendQuote(token, quotes, ask, at)
    return true
  }

  private appendQuote(token: string, quotes: Quote[], ask: number | null, at: number) {
    quotes.push({ at, ask })
    while (quotes.length > 1 && quotes[1].at < at - 3_900_000) quotes.shift()
    this.quotes.set(token, quotes)
  }

  currentAsk(token: string, time: number) {
    return quoteAt(this.quotes.get(token) ?? [], time)
  }

  progress(at: number): BucketProgress[] {
    const threshold = this.market.city.threshold
    return this.market.buckets.map(bucket => {
      const quotes = this.quotes.get(bucket.token) ?? []
      const last = quotes.at(-1)
      const ask = quoteAt(quotes, at)
      const { samples, minimum } = sampleWindow(quotes, at)
      const reason = !last ? 'no_quote' : last.ask === null ? 'no_ask'
        : ask === null ? 'stale_quote' : ask >= threshold ? 'above_threshold'
        : samples !== 60 ? 'warming' : minimum! < FLOOR ? 'below_floor' : 'awaiting_cross'
      return { label: bucket.label, ask, samples, minimum, lastQuoteAt: last?.at ?? null,
        gapCount: this.tokenRevision(bucket.token), gapReason: this.tokenGapReasons.get(bucket.token) ?? this.gapReason, reason }
    })
  }

  observePreopen() {
    if (!this.consumed && this.market.preopen && this.quotes.size === this.market.buckets.length) {
      this.openingVerified = true
    }
  }

  update(updates: Map<string, number | null>, at: number): Signal | undefined {
    const hits: { bucket: Bucket; previousAsk: number; samples: number; minimum: number | null }[] = []
    for (const bucket of this.market.buckets) {
      if (!updates.has(bucket.token)) continue
      const ask = updates.get(bucket.token) ?? null
      const quotes = this.quotes.get(bucket.token) ?? []
      const previousAsk = quoteAt(quotes, at)
      if (!this.consumed && ask !== null && ask >= this.market.city.threshold &&
        previousAsk !== null && previousAsk < this.market.city.threshold) {
        hits.push({ bucket, previousAsk, ...sampleWindow(quotes, at) })
      }
      this.appendQuote(bucket.token, quotes, ask, at)
    }
    if (!hits.length) return
    const candidate = hits.find(hit => hit.samples === 60) ?? hits[0]
    const { bucket, previousAsk, samples, minimum } = candidate
    const ask = updates.get(bucket.token)!
    const reason = samples !== 60 ? 'history_incomplete'
      : hits.length > 1 ? 'ambiguous_first_touch'
      : ask === 1 ? 'first_touch_at_100'
      : minimum! < FLOOR ? 'history_below_floor'
      : 'qualified'
    if (samples === 60) this.consumed = true
    return { market: this.market, bucket, previousAsk, ask: ask!, at, samples, minimum,
      openingVerified: this.openingVerified, reason }
  }
}
