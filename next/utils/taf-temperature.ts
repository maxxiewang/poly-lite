export type TafTemperatureHigh = {
  temperatureC: number
  atUtc: string
}

function resolveTafTimestamp(issueTimeUtc: string | null | undefined, day: number, hour: number) {
  const issue = issueTimeUtc ? new Date(issueTimeUtc) : new Date()
  if (!Number.isFinite(issue.getTime())) return null

  let candidate = new Date(Date.UTC(issue.getUTCFullYear(), issue.getUTCMonth(), day, hour, 0, 0))
  if (candidate.getTime() < issue.getTime() - 36 * 60 * 60_000) {
    candidate = new Date(Date.UTC(issue.getUTCFullYear(), issue.getUTCMonth() + 1, day, hour, 0, 0))
  } else if (candidate.getTime() > issue.getTime() + 20 * 24 * 60 * 60_000) {
    candidate = new Date(Date.UTC(issue.getUTCFullYear(), issue.getUTCMonth() - 1, day, hour, 0, 0))
  }
  return candidate.toISOString()
}

function dateInTimezone(value: string, timezone: string) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return null
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function parseTafTemperatureHighs(rawTaf: string, issueTimeUtc?: string | null) {
  const highs: TafTemperatureHigh[] = []
  for (const match of Array.from(rawTaf.toUpperCase().matchAll(/\bTX(M?\d{2})\/(\d{2})(\d{2})Z\b/g))) {
    const temperatureC = match[1].startsWith('M') ? -Number(match[1].slice(1)) : Number(match[1])
    const atUtc = resolveTafTimestamp(issueTimeUtc, Number(match[2]), Number(match[3]))
    if (!Number.isFinite(temperatureC) || !atUtc) continue
    highs.push({ temperatureC, atUtc })
  }
  return highs
}

export function tafHighForLocalDate(
  rawTaf: string,
  issueTimeUtc: string | null | undefined,
  timezone: string,
  targetLocalDate: string,
) {
  return parseTafTemperatureHighs(rawTaf, issueTimeUtc)
    .filter((high) => dateInTimezone(high.atUtc, timezone) === targetLocalDate)
    .sort((left, right) => right.temperatureC - left.temperatureC)[0] ?? null
}
