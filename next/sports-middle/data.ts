import { findMiddlePairs, quoteMiddlePair, type MiddlePair, type OrderBook, type PairQuote, type PriceRules, type SportsEvent } from './core'

const GAMMA = 'https://gamma-api.polymarket.com'
const CLOB = 'https://clob.polymarket.com'

type GammaEvent = SportsEvent & {
  live?: boolean | null
  closed?: boolean
  sport?: { sport?: string } | null
  tags?: Array<{ id?: string; label?: string }>
}

function parseGameStart(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const time = Date.parse(value.endsWith('+00') ? `${value}:00` : value)
  return Number.isFinite(time) ? time : null
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, headers: { accept: 'application/json' }, cache: 'no-store' })
  if (!response.ok) throw new Error(`${response.status} ${url}`)
  return response.json() as Promise<T>
}

async function mapLimited<T, U>(items: T[], limit: number, work: (item: T) => Promise<U>): Promise<U[]> {
  const result = new Array<U>(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      result[index] = await work(items[index])
    }
  }))
  return result
}

/** Fetch public sports events and retain live or soon-to-start games. */
export async function discoverSportsEvents(now = Date.now(), horizonHours = 8, maxPages = 20,
  fetchPage: (url: string) => Promise<GammaEvent[]> = url => getJson<GammaEvent[]>(url)): Promise<GammaEvent[]> {
  const start = now - 12 * 3_600_000
  const end = now + (horizonHours + 12) * 3_600_000
  const pageSize = 100
  const initialWindowMs = 4 * 3_600_000
  const minimumWindowMs = 15 * 60_000

  const relevantEvent = (event: GammaEvent) => {
    if (event.closed || !event.markets?.length ||
      event.tags?.some(tag => tag.id === '64' || tag.label?.toLowerCase() === 'esports')) return false
    const relevant = event.markets.filter(m => m.active && !m.closed && m.acceptingOrders &&
      (m.sportsMarketType === 'totals' || m.sportsMarketType === 'spreads'))
    const starts = relevant.map(m => parseGameStart(m.gameStartTime)).filter((t): t is number => t !== null)
    if (!starts.length) return false
    const kickoff = Math.min(...starts)
    return event.live === true || (kickoff >= now && kickoff <= now + horizonHours * 3_600_000)
  }

  async function fetchWindow(from: number, to: number): Promise<GammaEvent[]> {
    const found: GammaEvent[] = []
    for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
      const url = new URL(`${GAMMA}/events`)
      for (const [key, value] of Object.entries({ tag_id: '1', active: 'true', closed: 'false',
        end_date_min: new Date(from).toISOString(), end_date_max: new Date(to).toISOString(),
        limit: String(pageSize), offset: String(pageIndex * pageSize), order: 'endDate', ascending: 'true' })) {
        url.searchParams.set(key, value)
      }
      const page = await fetchPage(url.toString())
      found.push(...page.filter(relevantEvent))
      if (page.length < pageSize) return found
    }
    if (to - from <= minimumWindowMs) {
      throw new Error(`Gamma sports pagination exceeded ${maxPages} pages within ${new Date(from).toISOString()}–${new Date(to).toISOString()}; scan is incomplete`)
    }
    const middle = from + Math.floor((to - from) / 2)
    const [left, right] = await Promise.all([fetchWindow(from, middle), fetchWindow(middle, to)])
    return [...left, ...right]
  }

  const windows: Array<[number, number]> = []
  for (let from = start; from < end; from += initialWindowMs) {
    windows.push([from, Math.min(from + initialWindowMs, end)])
  }
  const events = new Map<string, GammaEvent>()
  for (const [from, to] of windows) {
    for (const event of await fetchWindow(from, to)) events.set(event.id || event.slug, event)
  }
  return Array.from(events.values())
}

export async function fetchSportsEvent(slug: string): Promise<GammaEvent> {
  const url = new URL(`${GAMMA}/events`)
  url.searchParams.set('slug', slug)
  const events = await getJson<GammaEvent[]>(url.toString())
  if (events.length !== 1) throw new Error(`Expected one event for ${slug}, got ${events.length}`)
  return events[0]
}

export async function fetchPairBooks(tokenIds: [string, string]): Promise<Map<string, OrderBook>> {
  const entries = await Promise.all(tokenIds.map(async token => {
    const url = new URL(`${CLOB}/book`)
    url.searchParams.set('token_id', token)
    return [token, await getJson<OrderBook>(url.toString())] as const
  }))
  return new Map(entries)
}

export type ScanResult = {
  checkedAt: string
  events: number
  logicalPairs: number
  pricedPairs: number
  eligible: PairQuote[]
  bookErrors: number
}

/** One read-only snapshot. An API response is never treated as a reserved quote. */
export async function scanEvents(events: SportsEvent[], rules: PriceRules): Promise<ScanResult> {
  const pairs: MiddlePair[] = events.flatMap(findMiddlePairs)
  const tokens = Array.from(new Set(pairs.flatMap(pair => pair.legs.map(leg => leg.tokenId))))
  let bookErrors = 0
  const entries = await mapLimited(tokens, 8, async token => {
    try {
      const url = new URL(`${CLOB}/book`)
      url.searchParams.set('token_id', token)
      return [token, await getJson<OrderBook>(url.toString())] as const
    } catch {
      bookErrors++
      return [token, null] as const
    }
  })
  const books = new Map<string, OrderBook>(entries.filter((entry): entry is readonly [string, OrderBook] => entry[1] !== null))
  const eligible = pairs.map(pair => quoteMiddlePair(pair, books, rules)).filter((quote): quote is PairQuote => quote !== null)
    .sort((a, b) => Number(b.preferred) - Number(a.preferred) || a.allInCost - b.allInCost)
  return { checkedAt: new Date().toISOString(), events: events.length, logicalPairs: pairs.length,
    pricedPairs: pairs.filter(pair => pair.legs.every(leg => books.has(leg.tokenId))).length,
    eligible, bookErrors }
}
