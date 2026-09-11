/**
 * Read-only Polymarket market resolution client for the Crypto statistics
 * feature. It resolves one 15m/1h Up/Down market per event slug by reading the
 * Gamma market's `outcomePrices`: the outcome priced at >= 0.99 is the winner.
 *
 * This mirrors the winner logic already used by the offline history downloader
 * (`scripts/download_polymarket_crypto_*_history.py`) and the hourly backtests,
 * so the statistics page and the backtests agree on what "win" means.
 *
 * It performs no trading and writes nothing to the database.
 */

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'

export type MarketOutcomeResolution = {
  resolved: boolean
  winningOutcome: 'UP' | 'DOWN' | null
  outcomes: string[]
  outcomePrices: number[]
}

export type MarketResolution = MarketOutcomeResolution & {
  eventSlug: string
  reason?: string
}

export type ResolutionFetchOptions = {
  fetchImpl?: typeof fetch
  timeoutMs?: number
  chunkSize?: number
  batchConcurrency?: number
  fallbackConcurrency?: number
}

function parseArrayLike(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function parseOutcomes(value: unknown): string[] {
  return (parseArrayLike(value) ?? []).map((item) => String(item).toUpperCase())
}

export function parseOutcomePrices(value: unknown): number[] {
  return (parseArrayLike(value) ?? []).map((item) => Number(item))
}

/**
 * Pure winner extraction. Returns a resolution only when the market has exactly
 * one outcome priced at >= 0.99 (a unique final winner). An unresolved or
 * ambiguous market returns null.
 */
export function outcomeResolutionFromMarket(market: unknown): MarketOutcomeResolution | null {
  if (!market || typeof market !== 'object') return null
  const record = market as Record<string, unknown>
  const outcomes = parseOutcomes(record.outcomes)
  const prices = parseOutcomePrices(record.outcomePrices)
  if (outcomes.length !== 2 || prices.length !== 2) return null
  const winners = outcomes.filter((outcome, index) => Number.isFinite(prices[index]) && (prices[index] as number) >= 0.99)
  if (winners.length !== 1) return null
  const outcome = winners[0] as string
  const winningOutcome = outcome === 'UP' ? 'UP' : outcome === 'DOWN' ? 'DOWN' : null
  if (!winningOutcome) return null
  return { resolved: true, winningOutcome, outcomes, outcomePrices: prices }
}

type CacheEntry = { resolution: MarketResolution; expiresAt: number }
const resolutionCache = new Map<string, CacheEntry>()
// A resolved binary market is immutable, so retain it for the life of the
// Worker process. Unresolved markets need a short TTL so the statistics page
// can pick up their winner shortly after settlement.
const RESOLVED_CACHE_TTL_MS = Number.POSITIVE_INFINITY
const UNRESOLVED_CACHE_TTL_MS = 60_000

function cacheResolution(resolution: MarketResolution, now: number) {
  resolutionCache.set(resolution.eventSlug, {
    resolution,
    expiresAt: now + (resolution.resolved ? RESOLVED_CACHE_TTL_MS : UNRESOLVED_CACHE_TTL_MS),
  })
}

function toResolution(eventSlug: string, market: unknown): MarketResolution {
  const parsed = outcomeResolutionFromMarket(market)
  if (!parsed) {
    return { eventSlug, resolved: false, winningOutcome: null, outcomes: [], outcomePrices: [], reason: 'no_unique_final_winner' }
  }
  return { ...parsed, eventSlug }
}

function missingResolution(eventSlug: string, reason: string): MarketResolution {
  return { eventSlug, resolved: false, winningOutcome: null, outcomes: [], outcomePrices: [], reason }
}

function resolutionHeaders() {
  return { Accept: 'application/json', 'User-Agent': 'poly-lite-crypto-stats/1.0' }
}

async function fetchSingleSlug(
  slug: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<MarketResolution> {
  try {
    const response = await fetchImpl(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, {
      cache: 'no-store',
      headers: resolutionHeaders(),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) throw new Error(`Gamma events returned HTTP ${response.status}`)
    const payload: unknown = await response.json()
    const events = Array.isArray(payload) ? payload : []
    const first = events[0]
    if (!first || typeof first !== 'object') return missingResolution(slug, 'event_not_found')
    const markets = Array.isArray((first as Record<string, unknown>).markets) ? (first as Record<string, unknown>).markets as unknown[] : []
    return toResolution(slug, markets[0])
  } catch (error) {
    return missingResolution(slug, error instanceof Error ? error.message : 'resolution_failed')
  }
}

/**
 * Resolve a batch of event slugs to their market winners. Returns one entry per
 * input slug. Network failures and unresolved markets degrade to
 * `resolved: false` so callers can still render execution statistics.
 *
 * It first tries a comma-separated batch request and falls back to per-slug
 * lookups for any slug the batch response omitted, so a partial batch response
 * never silently becomes an "unresolved" row.
 */
export async function fetchMarketResolutions(
  slugs: readonly string[],
  options: ResolutionFetchOptions = {},
): Promise<Map<string, MarketResolution>> {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 6_000
  const chunkSize = options.chunkSize ?? 25
  const batchConcurrency = options.batchConcurrency ?? 6
  const fallbackConcurrency = options.fallbackConcurrency ?? 6
  const now = Date.now()

  const result = new Map<string, MarketResolution>()
  const unique = Array.from(new Set(slugs.map((slug) => slug.trim()).filter(Boolean)))

  const toFetch: string[] = []
  for (const slug of unique) {
    const cached = resolutionCache.get(slug)
    if (cached && cached.expiresAt > now) {
      result.set(slug, cached.resolution)
      continue
    }
    toFetch.push(slug)
  }

  const chunks: string[][] = []
  for (let index = 0; index < toFetch.length; index += chunkSize) {
    chunks.push(toFetch.slice(index, index + chunkSize))
  }

  const missing: string[] = []
  // Process the comma-separated batches with bounded concurrency: an unbounded
  // `Promise.all` would fire one request per chunk at once, which storms Gamma
  // once a statistics page has many distinct markets.
  for (let index = 0; index < chunks.length; index += batchConcurrency) {
    const batch = chunks.slice(index, index + batchConcurrency)
    await Promise.all(batch.map(async (chunk) => {
      const url = `${GAMMA_EVENTS_API}?slug=${chunk.map((slug) => encodeURIComponent(slug)).join(',')}`
      try {
        const response = await fetchImpl(url, {
          cache: 'no-store',
          headers: resolutionHeaders(),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!response.ok) throw new Error(`Gamma events returned HTTP ${response.status}`)
        const payload: unknown = await response.json()
        const events = Array.isArray(payload) ? payload : []
        const returned = new Set<string>()
        for (const event of events) {
          if (!event || typeof event !== 'object') continue
          const record = event as Record<string, unknown>
          const slug = typeof record.slug === 'string' ? record.slug : ''
          if (!slug) continue
          returned.add(slug)
          const markets = Array.isArray(record.markets) ? record.markets : []
          const resolution = toResolution(slug, markets[0])
          result.set(slug, resolution)
          cacheResolution(resolution, now)
        }
        for (const slug of chunk) {
          if (!returned.has(slug)) missing.push(slug)
        }
      } catch (error) {
        for (const slug of chunk) {
          missing.push(slug)
        }
      }
    }))
  }

  // Fall back to per-slug lookups for anything the batch path did not resolve.
  for (let index = 0; index < missing.length; index += fallbackConcurrency) {
    const batch = missing.slice(index, index + fallbackConcurrency)
    const resolutions = await Promise.all(batch.map((slug) => fetchSingleSlug(slug, fetchImpl, timeoutMs)))
    for (const resolution of resolutions) {
      result.set(resolution.eventSlug, resolution)
      cacheResolution(resolution, now)
    }
  }

  return result
}
