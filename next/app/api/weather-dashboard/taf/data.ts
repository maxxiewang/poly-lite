import type { TafReport } from '@/app/weather/taf'

type AviationTaf = { icaoId?: string; rawTAF?: string; issueTime?: string; validTimeFrom?: number; validTimeTo?: number; mostRecent?: number }

function iso(value: number | undefined) {
  const at = typeof value === 'number' ? new Date(value * 1_000) : null
  return at && Number.isFinite(at.getTime()) ? at.toISOString() : null
}

/** Worker-only public request. Web routes must use archive.ts instead. */
export async function fetchTafBatch(airports: string[]) {
  const response = await fetch(`https://aviationweather.gov/api/data/taf?ids=${encodeURIComponent(airports.join(','))}&format=json`, {
    cache: 'no-store', signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error(`AviationWeather TAF ${response.status}`)
  const payload: AviationTaf[] = response.status === 204 ? [] : await response.json()
  if (!Array.isArray(payload) || payload.some((row) => !row || typeof row.icaoId !== 'string' || typeof row.rawTAF !== 'string')) {
    throw new Error('Invalid TAF payload')
  }
  const reports = new Map<string, TafReport[]>()
  for (const airport of airports) {
    reports.set(airport, payload.filter((row) => row.icaoId === airport && row.rawTAF?.trim()).map((row, index) => ({
      id: `${airport}-${row.issueTime || index}`, rawTaf: row.rawTAF!.trim(), issueTimeUtc: row.issueTime || null,
      validFromUtc: iso(row.validTimeFrom), validToUtc: iso(row.validTimeTo), mostRecent: row.mostRecent === 1,
    })).sort((a, b) => (b.issueTimeUtc || '').localeCompare(a.issueTimeUtc || '')))
  }
  return reports
}
