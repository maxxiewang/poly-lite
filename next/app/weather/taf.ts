export type TafReport = { id: string; rawTaf: string; issueTimeUtc: string | null; validFromUtc: string | null; validToUtc: string | null; mostRecent: boolean }
export type TafMaximum = { tempC: number; atUtc: string; token: string }
export type TafSummary = { status: 'available' | 'no_taf' | 'no_maximum' | 'expired' | 'cancelled' | 'failed' | 'pending'; maxima: TafMaximum[]; issueTimeUtc: string | null; validFromUtc: string | null; validToUtc: string | null; checkedAtUtc?: string | null; refreshError?: string | null; staleFallback?: boolean }

/** Resolve day/hour against the actual validity interval, including month/year rollover and 24Z. */
export function tafMaxima(report: TafReport): TafMaximum[] {
  const from = Date.parse(report.validFromUtc || '')
  const to = Date.parse(report.validToUtc || '')
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return []
  const anchor = new Date(from)
  const results: TafMaximum[] = []
  for (const match of Array.from(report.rawTaf.toUpperCase().matchAll(/(?:^|\s)(TX(M?\d{2})\/(\d{2})(\d{2})Z)(?=\s|=|$)/g))) {
    const day = Number(match[3])
    const hour = Number(match[4])
    if (day < 1 || day > 31 || hour > 24) continue
    const candidates = [-1, 0, 1].map((offset) => {
      const base = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + offset, day))
      // Date.UTC normalizes impossible dates such as February 31; reject those.
      return base.getUTCDate() === day ? base.getTime() + hour * 3_600_000 : NaN
    }).filter((at) => at >= from && at <= to)
    if (candidates.length !== 1) continue
    const tempC = match[2].startsWith('M') ? -Number(match[2].slice(1)) : Number(match[2])
    results.push({ tempC, atUtc: new Date(candidates[0]).toISOString(), token: match[1] })
  }
  return results.sort((a, b) => a.atUtc.localeCompare(b.atUtc))
}

export function summarizeTaf(reports: TafReport[], now = new Date()): TafSummary {
  const report = [...reports].sort((a, b) => (Date.parse(b.issueTimeUtc || '') || 0) - (Date.parse(a.issueTimeUtc || '') || 0))[0]
  const times = { issueTimeUtc: report?.issueTimeUtc ?? null, validFromUtc: report?.validFromUtc ?? null, validToUtc: report?.validToUtc ?? null }
  if (!report) return { ...times, status: 'no_taf', maxima: [] }
  if (/\bCNL\b/.test(report.rawTaf)) return { ...times, status: 'cancelled', maxima: [] }
  if (!(Date.parse(report.validToUtc || '') > now.getTime())) return { ...times, status: 'expired', maxima: [] }
  const maxima = tafMaxima(report)
  return { ...times, status: maxima.length ? 'available' : 'no_maximum', maxima }
}

export function tafMaximumLocalLabel(maximum: TafMaximum, timezone: string) {
  return new Intl.DateTimeFormat('zh-CN', { timeZone: timezone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(maximum.atUtc))
}
