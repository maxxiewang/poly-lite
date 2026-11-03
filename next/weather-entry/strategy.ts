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

export class MarketWatch {
  readonly quotes = new Map<string, Quote[]>()
  openingVerified = false
  revision = 0
  consumed = false

  constructor(public market: Market) {}

  gap() {
    this.revision++
    this.openingVerified = false
    this.quotes.clear()
  }

  currentAsk(token: string, time: number) {
    return quoteAt(this.quotes.get(token) ?? [], time)
  }

  observePreopen() {
    if (!this.consumed && this.market.preopen && this.quotes.size === this.market.buckets.length) {
      this.openingVerified = true
    }
  }

  update(updates: Map<string, number | null>, at: number): Signal | undefined {
    const hits: { bucket: Bucket; previousAsk: number | null }[] = []
    for (const bucket of this.market.buckets) {
      if (!updates.has(bucket.token)) continue
      const ask = updates.get(bucket.token) ?? null
      const quotes = this.quotes.get(bucket.token) ?? []
      const previous = quotes.at(-1)
      if (ask !== null && ask >= this.market.city.threshold &&
        (previous?.ask == null || previous.ask < this.market.city.threshold)) hits.push({ bucket, previousAsk: previous?.ask ?? null })
      quotes.push({ at, ask })
      // Retain one predecessor for as-of sampling at the window boundary.
      while (quotes.length > 1 && quotes[1].at < at - 3_900_000) quotes.shift()
      this.quotes.set(bucket.token, quotes)
    }
    if (this.consumed || !hits.length) return
    this.consumed = true
    const signal: Signal = { market: this.market, at, samples: 0, minimum: null,
      openingVerified: this.openingVerified, reason: 'ambiguous_first_touch' }
    if (hits.length !== 1) return signal
    const { bucket, previousAsk } = hits[0]
    signal.bucket = bucket
    signal.previousAsk = previousAsk
    signal.ask = updates.get(bucket.token)!
    if (signal.ask === 1) {
      signal.reason = 'first_touch_at_100'
      return signal
    }
    let minimum = Infinity
    for (let time = at - 3_600_000; time < at; time += 60_000) {
      const panel = this.market.buckets.map(item => quoteAt(this.quotes.get(item.token) ?? [], time))
      if (panel.some(ask => ask === null)) continue
      signal.samples++
      minimum = Math.min(minimum, panel[this.market.buckets.indexOf(bucket)]!)
    }
    signal.minimum = signal.samples ? minimum : null
    const currentPanel = this.market.buckets.every(item => quoteAt(this.quotes.get(item.token) ?? [], at) !== null)
    signal.reason = !currentPanel ? 'trigger_panel_incomplete'
      : signal.samples !== 60 ? 'history_incomplete'
      : minimum < FLOOR ? 'history_below_floor'
      : !this.openingVerified ? 'opening_unverified'
      : 'qualified'
    return signal
  }
}
