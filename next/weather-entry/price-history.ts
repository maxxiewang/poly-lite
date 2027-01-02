export type HistoryPoint = { t: number; p: number }
export type HistorySample = { sampleAt: number; sourceAt: number; price: number }
export type HistoryFloorEvidence = { below: HistorySample[]; recovered?: HistorySample }
export type HistoryWindow = {
  samples: number; minimum: number | null; fetchedAt: number | null; newestAt: number | null
  floorEvidence?: HistoryFloorEvidence
}

const MINUTE = 60_000
export const HISTORY_WINDOW_MS = 60 * MINUTE
export const HISTORY_MAX_AGE_MS = 5 * MINUTE
const EMPTY: HistoryWindow = { samples: 0, minimum: null, fetchedAt: null, newestAt: null }

export function parsePriceHistory(payload: unknown): HistoryPoint[] {
  const raw = (payload as { history?: unknown } | null)?.history
  if (!Array.isArray(raw)) throw new Error('invalid_price_history')
  const points = new Map<number, number>()
  for (const point of raw) {
    if (!point || !Number.isSafeInteger(point.t) || point.t <= 0 ||
      typeof point.p !== 'number' || !Number.isFinite(point.p) || point.p < 0 || point.p > 1) {
      throw new Error('invalid_price_history')
    }
    const previous = points.get(point.t)
    if (previous !== undefined && previous !== point.p) throw new Error('conflicting_price_history')
    points.set(point.t, point.p)
  }
  return Array.from(points, ([t, p]) => ({ t, p })).sort((a, b) => a.t - b.t)
}

export function historicalWindow(points: readonly HistoryPoint[], at: number, fetchedAt: number, floor?: number, windowMs = HISTORY_WINDOW_MS): HistoryWindow {
  let index = -1
  let samples = 0
  let minimum = Infinity
  let newestAt: number | null = null
  const floorEvidence: HistoryFloorEvidence | undefined = floor === undefined ? undefined : { below: [] }
  for (let time = at - windowMs; time < at; time += MINUTE) {
    while (index + 1 < points.length && points[index + 1].t * 1000 <= time) index++
    const point = points[index]
    if (!point || time - point.t * 1000 > HISTORY_MAX_AGE_MS) continue
    samples++
    minimum = Math.min(minimum, point.p)
    newestAt = point.t * 1000
    if (floorEvidence && floor !== undefined) {
      if (point.p < floor) {
        floorEvidence.below.push({ sampleAt: time, sourceAt: newestAt, price: point.p })
        delete floorEvidence.recovered
      } else if (floorEvidence.below.length && !floorEvidence.recovered) {
        floorEvidence.recovered = { sampleAt: time, sourceAt: newestAt, price: point.p }
      }
    }
  }
  // Minute checkpoints measure coverage only. Every raw price inside the
  // half-open window must also participate, including the final minute.
  for (const point of points) {
    const sourceAt = point.t * 1000
    if (sourceAt < at - windowMs || sourceAt >= at) continue
    minimum = Math.min(minimum, point.p)
    newestAt = Math.max(newestAt ?? 0, sourceAt)
    if (floorEvidence && floor !== undefined && point.p < floor &&
        !floorEvidence.below.some(sample => sample.sourceAt === sourceAt)) {
      floorEvidence.below.push({ sampleAt: sourceAt, sourceAt, price: point.p })
    }
  }
  if (floorEvidence && floor !== undefined && floorEvidence.below.length) {
    floorEvidence.below.sort((a, b) => a.sampleAt - b.sampleAt)
    const lastLow = floorEvidence.below.at(-1)!
    const recovered = points.find(point => point.t * 1000 > lastLow.sampleAt && point.t * 1000 < at && point.p >= floor)
    if (recovered) floorEvidence.recovered = { sampleAt: recovered.t * 1000, sourceAt: recovered.t * 1000, price: recovered.p }
    else delete floorEvidence.recovered
  }
  return { samples, minimum: Number.isFinite(minimum) ? minimum : null, fetchedAt, newestAt, ...(floorEvidence && { floorEvidence }) }
}

export function recentHistoricalCross(points: readonly HistoryPoint[], threshold: number, now: number, after?: number) {
  let i = points.length - 1
  while (i >= 0 && points[i].t * 1000 > now) i--
  if (i < 1 || points[i].p < threshold || now - points[i].t * 1000 > HISTORY_MAX_AGE_MS) return null
  while (i > 0 && points[i - 1].p >= threshold) i--
  if (i === 0) return null
  const previous = points[i - 1], cross = points[i]
  const at = cross.t * 1000
  // A historical retry needs a new below-threshold observation after an ambiguous live crossing.
  if (after !== undefined && previous.t * 1000 <= after) return null
  if (now - at > HISTORY_MAX_AGE_MS || at - previous.t * 1000 > HISTORY_MAX_AGE_MS || cross.p >= 1) return null
  return { at, previousPrice: previous.p, price: cross.p }
}

type HistoryEntry = { points: HistoryPoint[]; fetchedAt: number; end: number }
const REFRESH_AFTER = 30_000
const CACHE_LIFETIME = 120_000
const LOOKBACK_SECONDS = 3962

async function fetchHistoryJson(endpoint: URL, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(endpoint.toString(), { signal })
  if (!response.ok) throw Object.assign(new Error('price_history_http_error'), { status: response.status })
  return response.json()
}

export function fetchClobPriceHistory(token: string, end: number, signal = AbortSignal.timeout(1_500), lookbackSeconds = LOOKBACK_SECONDS) {
  const url = new URL('https://clob.polymarket.com/prices-history')
  url.search = new URLSearchParams({ market: token, startTs: String(end - lookbackSeconds), endTs: String(end), fidelity: '1' }).toString()
  return fetchHistoryJson(url, signal).then(parsePriceHistory)
}

type DataPricePoint = { timestamp: number; price: number; resolution_seconds: number }

export async function fetchDataApiPriceHistory(token: string, end: number, signal = AbortSignal.timeout(10_000), lookbackSeconds = LOOKBACK_SECONDS) {
  const url = new URL('https://data-api.polymarket.com/v2/prices-history')
  const start = end - lookbackSeconds
  url.search = new URLSearchParams({ token_id: token, start: String(start), end: String(end), bucket_seconds: '60' }).toString()
  const history: HistoryPoint[] = []
  const exactPoints: HistoryPoint[] = []
  const cursors = new Set<string>()
  for (;;) {
    const page = await fetchHistoryJson(url, signal) as {
      data?: DataPricePoint[]; pagination?: { next_cursor?: unknown; has_more?: boolean }
    } | null
    const cursor = page?.pagination?.next_cursor
    if (!Array.isArray(page?.data) || (cursor !== null && (typeof cursor !== 'string' || !cursor))) {
      throw new Error('invalid_price_history')
    }
    if (page.pagination?.has_more !== undefined && page.pagination.has_more !== (cursor !== null)) {
      throw new Error('invalid_price_history')
    }
    for (const point of page.data) {
      if (!point || (point.resolution_seconds !== 0 && point.resolution_seconds !== 60)) {
        throw new Error('invalid_price_history')
      }
      const { timestamp, price, resolution_seconds: resolution } = point
      if (!Number.isSafeInteger(timestamp) || timestamp <= 0) throw new Error('invalid_price_history')
      // Treat the bucket price as known only at its last possible second.
      // Exact points are reported separately: the API also uses this shape for synthetic settlement.
      const rows = resolution === 0 ? exactPoints : history
      rows.push({ t: resolution === 0 ? timestamp : timestamp + resolution - 1, p: price })
    }
    if (cursor === null) break
    if (cursors.has(cursor)) throw new Error('invalid_price_history')
    cursors.add(cursor)
    url.searchParams.set('cursor', cursor)
  }
  return {
    points: parsePriceHistory({ history }).filter(({ t }) => t >= start && t < end),
    exactPoints: parsePriceHistory({ history: exactPoints }),
  }
}

// Only minute buckets feed strategy history. Unbucketed points may include settlement.
export async function fetchMinutePriceHistory(token: string, end: number, signal = AbortSignal.timeout(1_500), lookbackSeconds = LOOKBACK_SECONDS) {
  const { points } = await fetchDataApiPriceHistory(token, end, signal, lookbackSeconds)
  return points
}

export class PriceHistoryCache {
  private readonly entries = new Map<string, HistoryEntry>()
  private readonly pending = new Map<string, Promise<void>>()
  private readonly attempts = new Map<string, number>()

  lastAttempt(token: string) { return this.attempts.get(token) ?? 0 }

  shouldRefresh(token: string, now: number) {
    return !this.pending.has(token) && now - this.lastAttempt(token) >= REFRESH_AFTER
  }

  window(token: string, at: number, now = Date.now(), floor?: number, windowMs = HISTORY_WINDOW_MS): HistoryWindow {
    const entry = this.entries.get(token)
    return entry && now - entry.fetchedAt <= CACHE_LIFETIME
      ? historicalWindow(entry.points, at, entry.fetchedAt, floor, windowMs) : { ...EMPTY }
  }

  crossing(token: string, threshold: number, now: number, after?: number) {
    const entry = this.entries.get(token)
    return entry && now - entry.fetchedAt <= CACHE_LIFETIME
      ? recentHistoricalCross(entry.points, threshold, now, after) : null
  }

  prune(active: ReadonlyMap<string, unknown>) {
    for (const token of Array.from(this.attempts.keys())) {
      if (active.has(token) || this.pending.has(token)) continue
      this.attempts.delete(token)
      this.entries.delete(token)
    }
  }

  coversMinute(token: string, at: number) {
    const entry = this.entries.get(token)
    return !!entry && entry.end * 1000 >= Math.floor(at / MINUTE) * MINUTE
  }

  refresh(token: string) {
    const existing = this.pending.get(token)
    if (existing) return existing
    const now = Date.now()
    this.attempts.set(token, now)
    const end = Math.ceil(now / 1000)
    const request = fetchMinutePriceHistory(token, end).then(points => {
      this.entries.set(token, { points, end, fetchedAt: Date.now() })
    }).finally(() => this.pending.delete(token))
    this.pending.set(token, request)
    return request
  }
}
