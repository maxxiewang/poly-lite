export type FinePoint = { time: string; temperature: number }
export type FineObservation = FinePoint & { firstSeenAt: string; rawText: string }
export type FineSnapshot = { capturedAtUtc: string; points: FinePoint[] }
export type FineArchive = {
  date: string; timezone: string; snapshots: FineSnapshot[]; observations: FineObservation[]
  polls: Array<{ capturedAtUtc: string; forecastError: string | null; observationError: string | null }>
}
export const FINE_STALE_MS = 10 * 60_000
export const OBSERVATION_STALE_MS = 60 * 60_000

export function selectFineSnapshot(snapshots: FineSnapshot[], decision: string) {
  const at = Date.parse(decision)
  return snapshots.filter((s) => Date.parse(s.capturedAtUtc) <= at && at - Date.parse(s.capturedAtUtc) <= FINE_STALE_MS)
    .sort((a, b) => Date.parse(b.capturedAtUtc) - Date.parse(a.capturedAtUtc))[0] ?? null
}

/** Only reports first seen by the checkpoint may set its reference high. */
export function fineReview(archive: FineArchive, decision: string, now: number) {
  const at = Date.parse(decision)
  const until = at + 30 * 60_000
  const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: archive.timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const sameDay = (time: string) => dayFormat.format(new Date(time)) === archive.date
  const snapshot = selectFineSnapshot(archive.snapshots, decision)
  const known = archive.observations.filter((p) => Date.parse(p.time) <= at && Date.parse(p.firstSeenAt) <= at)
  const latest = Math.max(...known.map((p) => Date.parse(p.time)))
  const baseline = known.length && at - latest <= OBSERVATION_STALE_MS ? Math.max(...known.map((p) => p.temperature)) : null
  const future = snapshot?.points.filter((p) => sameDay(p.time) && Date.parse(p.time) >= at && Date.parse(p.time) <= until) ?? []
  const grid = [...future].sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
  const complete = dayFormat.format(new Date(until)) === archive.date && grid.length >= 6 && Date.parse(grid[0].time) <= Math.ceil(at / 300_000) * 300_000
    && Date.parse(grid[grid.length - 1].time) >= Math.floor(until / 300_000) * 300_000
    && grid.every((p, i) => !i || Date.parse(p.time) - Date.parse(grid[i - 1].time) <= 5 * 60_000)
  const predicted = future.length ? Math.max(...future.map((p) => p.temperature)) : null
  const actual = archive.observations.filter((p) => Date.parse(p.time) > at && Date.parse(p.time) <= until && Date.parse(p.firstSeenAt) <= now)
  const observed = actual.length ? Math.max(...actual.map((p) => p.temperature)) : null
  const target = actual.find((p) => Date.parse(p.time) === until) ?? null
  const predictedTarget = future.find((p) => Date.parse(p.time) === until) ?? null
  return { snapshot, baseline, latest: Number.isFinite(latest) ? latest : null, predicted, complete, observed, target, predictedTarget,
    predictedNewHigh: baseline !== null && predicted !== null && complete ? predicted > baseline : null,
    observedNewHigh: baseline !== null && observed !== null ? observed > baseline : null,
    verifiedThrough: actual.length ? Math.max(...actual.map((p) => Date.parse(p.time))) : null,
    settled: now >= until,
  }
}

/** Generate UTC checkpoints, then label in the city zone (including repeated DST hours). */
export function fineCheckpoints(date: string, timezone: string, now: number) {
  const start = Date.parse(`${date}T00:00:00Z`) - 14 * 3600_000
  const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const result: Array<{ utc: string; label: string }> = []
  for (let t = start; t <= start + 50 * 3600_000 && t <= now; t += 5 * 60_000) {
    const label = formatter.format(t)
    if (label.slice(0, 10) === date) result.push({ utc: new Date(t).toISOString(), label: `${label.slice(11)} · ${new Date(t).toISOString().slice(11, 16)} UTC` })
  }
  return result
}
