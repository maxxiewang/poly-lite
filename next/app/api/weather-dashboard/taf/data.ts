import type { TafReport } from '@/app/weather/taf'

type AviationTaf = { icaoId?: string; rawTAF?: string; issueTime?: string; validTimeFrom?: number; validTimeTo?: number; mostRecent?: number }
type CacheEntry = { fetchedAt: number; reports: TafReport[] }
const state = globalThis as typeof globalThis & { __weatherTafCache?: Map<string, CacheEntry> }
const cache = state.__weatherTafCache ??= new Map<string, CacheEntry>()
const TTL_MS = 5 * 60_000

function iso(value: number | undefined) {
  const at = typeof value === 'number' ? new Date(value * 1_000) : null
  return at && Number.isFinite(at.getTime()) ? at.toISOString() : null
}

/** Batch public requests; cache empty responses too. Never present stale data after a failed refresh. */
export async function loadTafReports(airports: string[], forceRefresh = false) {
  const reports = new Map<string, TafReport[]>()
  const failed = new Set<string>()
  const pending: string[] = []
  for (const airport of Array.from(new Set(airports))) {
    const entry = cache.get(airport)
    if (!forceRefresh && entry && Date.now() - entry.fetchedAt < TTL_MS) reports.set(airport, entry.reports)
    else pending.push(airport)
  }
  const batches = Array.from({ length: Math.ceil(pending.length / 20) }, (_, i) => pending.slice(i * 20, i * 20 + 20))
  await Promise.all(batches.map(async (batch) => {
    try {
      const response = await fetch(`https://aviationweather.gov/api/data/taf?ids=${encodeURIComponent(batch.join(','))}&format=json`, { cache: 'no-store', signal: AbortSignal.timeout(8_000) })
      if (!response.ok) throw new Error(`AviationWeather ${response.status}`)
      const payload: AviationTaf[] = response.status === 204 ? [] : await response.json()
      if (!Array.isArray(payload)) throw new Error('Invalid TAF payload')
      for (const airport of batch) {
        const rows = payload.filter((row) => row.icaoId === airport && row.rawTAF?.trim()).map((row, index) => ({
          id: `${airport}-${row.issueTime || index}`, rawTaf: row.rawTAF!.trim(), issueTimeUtc: row.issueTime || null,
          validFromUtc: iso(row.validTimeFrom), validToUtc: iso(row.validTimeTo), mostRecent: row.mostRecent === 1,
        })).sort((a, b) => (b.issueTimeUtc || '').localeCompare(a.issueTimeUtc || ''))
        cache.set(airport, { fetchedAt: Date.now(), reports: rows })
        reports.set(airport, rows)
      }
    } catch {
      for (const airport of batch) { cache.delete(airport); failed.add(airport) }
    }
  }))
  return { reports, failed }
}
