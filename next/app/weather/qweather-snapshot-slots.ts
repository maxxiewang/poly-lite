import { nextForecastHour } from '../api/weather-dashboard/nwp/forecast-time'

export type QWeatherSnapshot = {
  capturedAtUtc: string
  capturedAtLocal: string
  points: Array<{ time: string; temperature: number }>
}

export type QWeatherSnapshotSlot = { hour: number; snapshot: QWeatherSnapshot }

/** A 09:50 capture belongs to the 10:00 forecast cohort; use its last successful capture. */
export function hourlyForecastSnapshotSlots(snapshots: QWeatherSnapshot[], date: string, timezone: string): QWeatherSnapshotSlot[] {
  const latest = new Map<number, QWeatherSnapshot>()
  for (const snapshot of snapshots) {
    const firstHour = nextForecastHour(snapshot.capturedAtUtc, snapshot.capturedAtLocal, timezone)
    if (!firstHour?.startsWith(`${date}T`) || !snapshot.points.some((point) => point.time === firstHour)) continue
    const hour = Number(firstHour.slice(11, 13))
    const previous = latest.get(hour)
    if (!previous || snapshot.capturedAtUtc > previous.capturedAtUtc) latest.set(hour, snapshot)
  }
  return Array.from(latest, ([hour, snapshot]) => ({ hour, snapshot })).sort((a, b) => a.hour - b.hour)
}

export const qweatherSnapshotSlots = hourlyForecastSnapshotSlots
