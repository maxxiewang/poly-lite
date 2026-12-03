import { cities, type Market } from './strategy'

const GAMMA = 'https://gamma-api.polymarket.com/events'
const monthName = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long' })

export function candidates(now = new Date(), past = 0, ahead = 0) {
  return cities.flatMap(city => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: city.timezone,
      year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
    const part = (key: string) => Number(parts.find(item => item.type === key)?.value)
    return Array.from({ length: past + ahead + 1 }, (_, index) => {
      const date = new Date(Date.UTC(part('year'), part('month') - 1, part('day') + index - past))
      const day = date.toISOString().slice(0, 10)
      const citySlug = city.nameEn.toLowerCase().replace(/\s+/g, '-')
      const dateSlug = `${monthName.format(date).toLowerCase()}-${date.getUTCDate()}-${date.getUTCFullYear()}`
      return { city, day, key: `${city.id}:${day}`, slug: `highest-temperature-in-${citySlug}-on-${dateSlug}` }
    })
  })
}

type Candidate = ReturnType<typeof candidates>[number]

type GammaMarket = {
  acceptingOrders?: boolean
  acceptingOrdersTimestamp?: string | null
  active?: boolean
  closed?: boolean
  archived?: boolean
  enableOrderBook?: boolean
  groupItemTitle?: string
  conditionId?: string
  outcomes?: unknown
  outcomePrices?: unknown
  version?: string
  positionIds?: unknown
  clobTokenIds?: unknown
}
type GammaEvent = { slug?: string; active?: boolean; closed?: boolean; archived?: boolean; markets?: GammaMarket[] }

function array(value: unknown): unknown[] {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
  return Array.isArray(parsed) ? parsed : []
}

export function parseMarket(candidate: Candidate, event: GammaEvent): Market | undefined {
  if (event.slug !== candidate.slug || event.closed || event.archived || !event.markets?.length) return
  const buckets = event.markets.map(market => {
    const outcomes = array(market.outcomes)
    const tokens = array(market.clobTokenIds)
    const yesIndex = outcomes.findIndex(value => typeof value === 'string' && value.toLowerCase() === 'yes')
    const token = tokens[yesIndex]
    if (outcomes.length !== 2 || tokens.length !== 2 || yesIndex < 0 ||
      typeof token !== 'string' || !/^\d+$/.test(token) || !market.conditionId ||
      !/^0x[0-9a-f]{64}$/i.test(market.conditionId)) throw new Error('invalid_bucket_identity')
    const positions = array(market.positionIds)
    const positionMarket = market.version === 'v2' || positions.length > 0
    if (positionMarket && (positions.length !== tokens.length ||
      !positions.every((id, index) => id === tokens[index]))) throw new Error('invalid_bucket_identity')
    let indicativePrice: number | undefined
    try {
      const price = Number(array(market.outcomePrices)[yesIndex])
      if (price > 0 && price < 1) indicativePrice = price
    } catch { /* Optional discovery hint only. */ }
    return { token, ...(positionMarket ? { signingVersion: 3 as const } : {}), conditionId: market.conditionId, label: market.groupItemTitle ?? market.conditionId, indicativePrice }
  })
  if (buckets.length < 2 || new Set(buckets.map(bucket => bucket.token)).size !== buckets.length ||
    new Set(buckets.map(bucket => bucket.conditionId)).size !== buckets.length) throw new Error('invalid_bucket_set')
  return { ...candidate, buckets,
    preopen: event.markets.every(market => market.acceptingOrders === false && !market.acceptingOrdersTimestamp && !market.closed && !market.archived),
    accepting: event.active === true && event.markets.every(market => market.active === true &&
      market.acceptingOrders === true && market.enableOrderBook !== false && !market.closed && !market.archived),
  }
}

export async function getEvents(slugs: string[], timeoutMs = 4_000) {
  const query = new URLSearchParams({ limit: String(slugs.length) })
  for (const slug of slugs) query.append('slug', slug)
  const response = await fetch(`${GAMMA}?${query}`, { signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw Object.assign(new Error('gamma_http_error'), {
    status: response.status, retryAfter: response.headers.get('retry-after'),
  })
  const events: unknown = await response.json()
  if (!Array.isArray(events)) throw new Error('invalid_gamma_response')
  return events as GammaEvent[]
}

export async function getAsk(token: string, timeoutMs = 3_000) {
  const response = await fetch(`https://clob.polymarket.com/book?token_id=${token}`, {
    cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw Object.assign(new Error('book_http_error'), {
    status: response.status, retryAfter: response.headers.get('retry-after'),
  })
  const book = await response.json() as { asset_id?: string; timestamp?: string; asks?: { price: string; size: string }[]; bids?: { price: string; size: string }[];
    min_order_size?: string; tick_size?: string }
  if (book.asset_id !== token || !Array.isArray(book.asks)) throw new Error('invalid_book_identity')
  const asks = book.asks.map(level => ({ price: Number(level.price), size: Number(level.size) }))
    .filter(level => level.price > 0 && level.price < 1 && Number.isFinite(level.size) && level.size > 0)
    .sort((a, b) => a.price - b.price)
  const bestBid = (Array.isArray(book.bids) ? book.bids : []).reduce<number | null>((best, level) => {
    const price = Number(level.price), size = Number(level.size)
    return price > 0 && price < 1 && Number.isFinite(size) && size > 0 ? Math.max(best ?? 0, price) : best
  }, null)
  return { bestBid, best: asks[0], at: Number(book.timestamp), minSize: Number(book.min_order_size), tick: Number(book.tick_size) }
}

export function sameBuckets(a: Market, b: Market) {
  return a.buckets.length === b.buckets.length && a.buckets.every(bucket =>
    b.buckets.some(other => other.token === bucket.token && other.conditionId === bucket.conditionId && other.signingVersion === bucket.signingVersion))
}

export function isLocalMarketDay(market: Market, at = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone: market.city.timezone,
    year:'numeric', month:'2-digit', day:'2-digit'}).formatToParts(new Date(at))
  const value = (type: string) => parts.find(p => p.type === type)?.value
  return market.day === `${value('year')}-${value('month')}-${value('day')}`
}
