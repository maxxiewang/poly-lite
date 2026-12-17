export type DshReport = { observedAtUtc: string; observedAtLocal?: string; tempC?: number | null; rawText?: string }

// Provider reportTime can round a late observation into the next local day.
// Reconstruct DDHHMMZ around that timestamp, including UTC month boundaries.
export function marketDayReports(
  reports: readonly DshReport[], airport: string, timezone: string, date: string, now: number,
) {
  const matches = []
  const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
  for (const row of reports) {
    const published = Date.parse(row.observedAtUtc)
    if (!Number.isFinite(published) || published > now ||
        localDate.format(new Date(published)) !== date) continue
    if (row.observedAtLocal && row.observedAtLocal.slice(0, 10) !== date) continue
    const raw = row.rawText?.trim().toUpperCase() ?? ''
    const header = raw.match(/^(?:(METAR|SPECI)\s+)?(?:COR\s+)?([A-Z0-9]{4})\s+(\d{2})(\d{2})(\d{2})Z\b/)
    if (!header || header[2] !== airport || /\bNIL\b/.test(raw)) continue
    const [, type, , day, hour, minute] = header
    if (Number(hour) > 23 || Number(minute) > 59) continue
    const midnight = Math.floor(published / 86_400_000) * 86_400_000
    const observed = [-1, 0, 1].map(offset => new Date(midnight + offset * 86_400_000 + Number(hour) * 3_600_000 + Number(minute) * 60_000))
      .find(t => t.getUTCDate() === Number(day) && Math.abs(t.getTime() - published) <= 60 * 60_000)
    if (!observed || observed.getTime() > now || localDate.format(observed) !== date) continue

    matches.push({ row, published, observed, raw, type })
  }
  return matches
}

export function reviewReports(
  reports: readonly DshReport[], airport: string, timezone: string, date: string, now: number,
) {
  return marketDayReports(reports, airport, timezone, date, now)
    .filter(({ row }) => Number.isFinite(row.tempC))
    .sort((a, b) => b.published - a.published)
    .map(({ row }) => row)
}
