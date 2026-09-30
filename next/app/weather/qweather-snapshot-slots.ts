export type QWeatherSnapshot = {
  capturedAtUtc: string
  capturedAtLocal: string
  points: Array<{ time: string; temperature: number }>
}

export type QWeatherSnapshotSlot = { hour: number; snapshot: QWeatherSnapshot }

/** A 09:50 capture belongs to the 10:00 forecast cohort; use its last successful capture. */
export function hourlyForecastSnapshotSlots(snapshots: QWeatherSnapshot[], date: string): QWeatherSnapshotSlot[] {
  const latest = new Map<number, QWeatherSnapshot>()
  for (const snapshot of snapshots) {
    if (!snapshot.capturedAtLocal.startsWith(`${date}T`)) continue
    const hour = Number(snapshot.capturedAtLocal.slice(11, 13)) + 1
    if (!Number.isInteger(hour) || hour < 6 || hour > 21) continue
    const firstHour = `${date}T${String(hour).padStart(2, '0')}:00`
    if (!snapshot.points.some((point) => point.time === firstHour)) continue
    const previous = latest.get(hour)
    if (!previous || snapshot.capturedAtUtc > previous.capturedAtUtc) latest.set(hour, snapshot)
  }
  return Array.from(latest, ([hour, snapshot]) => ({ hour, snapshot })).sort((a, b) => a.hour - b.hour)
}

export const qweatherSnapshotSlots = hourlyForecastSnapshotSlots
