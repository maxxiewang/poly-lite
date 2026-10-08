export type TafHigh = { temperatureC: number; atUtc: string }

function localDate(iso: string, timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(iso)).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function tafHighForLocalDate(rawTaf: string, issueTimeUtc: string | null, timezone: string, targetLocalDate: string): TafHigh | null {
  if (!issueTimeUtc || !Number.isFinite(Date.parse(issueTimeUtc))) return null
  const issue = new Date(issueTimeUtc)
  const highs: TafHigh[] = []
  for (const match of Array.from(rawTaf.toUpperCase().matchAll(/\bTX(M?\d{2})\/(\d{2})(\d{2})Z\b/g))) {
    const day = Number(match[2])
    const hour = Number(match[3])
    if (day < 1 || day > 31 || hour > 23) continue
    const candidates = [-1, 0, 1].map((offset) => new Date(Date.UTC(issue.getUTCFullYear(), issue.getUTCMonth() + offset, day, hour)))
      .filter((value) => value.getUTCDate() === day)
    const at = candidates.sort((left, right) => Math.abs(left.getTime() - issue.getTime()) - Math.abs(right.getTime() - issue.getTime()))[0]
    if (!at || localDate(at.toISOString(), timezone) !== targetLocalDate) continue
    highs.push({ temperatureC: match[1].startsWith('M') ? -Number(match[1].slice(1)) : Number(match[1]), atUtc: at.toISOString() })
  }
  return highs.sort((left, right) => right.temperatureC - left.temperatureC)[0] ?? null
}

export function currentTafHigh(reports: Array<{ rawTAF?: string; issueTime?: string; mostRecent?: number }>, timezone: string, targetLocalDate: string) {
  const sorted = [...reports].filter((report) => report.rawTAF && report.issueTime)
    .sort((left, right) => (right.issueTime || '').localeCompare(left.issueTime || ''))
  const latest = sorted.find((report) => report.mostRecent === 1) ?? sorted[0]
  if (!latest || /\bCNL\b/i.test(latest.rawTAF || '')) return null
  return tafHighForLocalDate(latest.rawTAF!, latest.issueTime!, timezone, targetLocalDate)
}
