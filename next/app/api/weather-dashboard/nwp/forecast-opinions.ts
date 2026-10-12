import { hourlyForecastSnapshotSlots, type QWeatherSnapshot } from '@/app/weather/qweather-snapshot-slots'

type ForecastPoint = { time: string; temperature: number }
type ForecastSnapshot = QWeatherSnapshot & { points: ForecastPoint[] }

export type ForecastPeak = {
  temperatureC: number
  firstLocal: string
  lastLocal: string
  tiedHoursLocal: string[]
}

export type ForecastOpinion = {
  capturedAtUtc: string
  capturedAtLocal: string
  firstCoveredLocal: string | null
  lastCoveredLocal: string | null
  pointCount: number
  points: ForecastPoint[]
  peak: ForecastPeak | null
}

function opinion(snapshot: ForecastSnapshot, date: string, fromLocal: string): ForecastOpinion {
  const points = snapshot.points.filter((point) => point.time.startsWith(`${date}T`)
    && point.time >= fromLocal && point.time.slice(11, 16) <= '21:00'
    && Number.isFinite(point.temperature)).sort((a, b) => a.time.localeCompare(b.time))
  const highest = points.length ? Math.max(...points.map((point) => point.temperature)) : null
  const tiedHoursLocal = highest === null ? [] : points.filter((point) => point.temperature === highest)
    .map((point) => point.time.slice(11, 16))
  return {
    capturedAtUtc: snapshot.capturedAtUtc,
    capturedAtLocal: snapshot.capturedAtLocal,
    firstCoveredLocal: points[0]?.time.slice(11, 16) ?? null,
    lastCoveredLocal: points.at(-1)?.time.slice(11, 16) ?? null,
    pointCount: points.length,
    points,
    peak: highest === null ? null : {
      temperatureC: highest,
      firstLocal: tiedHoursLocal[0],
      lastLocal: tiedHoursLocal.at(-1)!,
      tiedHoursLocal,
    },
  }
}

/** Match the chart's hourly cohorts, while retaining every poll for short-lived revisions. */
export function forecastOpinions(snapshots: ForecastSnapshot[], date: string) {
  const captures = snapshots.filter((snapshot) => snapshot.capturedAtLocal.startsWith(`${date}T`))
    .sort((a, b) => a.capturedAtUtc.localeCompare(b.capturedAtUtc))
    .map((snapshot) => opinion(snapshot, date, snapshot.capturedAtLocal))
  const hourly = hourlyForecastSnapshotSlots(snapshots, date).map(({ hour, snapshot }) => ({
    hourLocal: `${String(hour).padStart(2, '0')}:00`,
    ...opinion(snapshot, date, `${date}T${String(hour).padStart(2, '0')}:00`),
  }))
  return {
    captureCount: captures.length,
    latestCapture: captures.at(-1) ?? null,
    hourly,
    captures,
  }
}

/** A missing cohort means there is no usable archived curve for that hour, not that the provider failed. */
export function missingHourlyCohorts(hourly: Array<{ hourLocal: string }>, localNow: string) {
  const currentHour = Number(localNow.slice(11, 13))
  const lastDueHour = Math.min(21, currentHour)
  const available = new Set(hourly.map((item) => item.hourLocal))
  return Array.from({ length: Math.max(0, lastDueHour - 5) }, (_, index) => `${String(index + 6).padStart(2, '0')}:00`)
    .filter((hour) => !available.has(hour))
}
