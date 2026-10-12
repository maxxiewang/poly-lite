import type { ForecastOpinion, ForecastPeak } from './forecast-opinions'

type SourceOpinions = {
  captureCount: number
  captures: ForecastOpinion[]
  hourly: Array<ForecastOpinion & { hourLocal: string }>
  missingHourlyCohorts: string[]
}

const DISPLAY_TEMPERATURE_CHANGE_C = 0.5

function samePeakHour(left: ForecastPeak | null, right: ForecastPeak | null) {
  return left?.firstLocal === right?.firstLocal && left?.lastLocal === right?.lastLocal
}

export function summarizeNwpSource(source: SourceOpinions) {
  const { captures } = source
  const current = captures.at(-1) ?? null
  const first = captures[0] ?? null
  const previous = captures.at(-2) ?? null
  const lastHourly = source.hourly.at(-1) ?? null
  const notableChanges = captures.flatMap((item, index) => {
    if (index === 0) return []
    const before = captures[index - 1]
    if (!before.peak || !item.peak) return []
    const peakTimeChanged = !samePeakHour(before.peak, item.peak)
    const temperatureChangeC = item.peak.temperatureC - before.peak.temperatureC
    if (!peakTimeChanged && Math.abs(temperatureChangeC) < DISPLAY_TEMPERATURE_CHANGE_C) return []
    return [{ capturedAtUtc: item.capturedAtUtc, capturedAtLocal: item.capturedAtLocal,
      peakTimeChanged, temperatureChangeC, beforePeak: before.peak, afterPeak: item.peak }]
  })
  const briefPeakTimeShifts = captures.flatMap((item, index) => {
    if (index === 0 || index === captures.length - 1) return []
    const before = captures[index - 1]
    const after = captures[index + 1]
    if (!before.peak || !item.peak || !after.peak || samePeakHour(before.peak, item.peak) || !samePeakHour(before.peak, after.peak)) return []
    return [{
      capturedAtLocal: item.capturedAtLocal,
      revertedAtLocal: after.capturedAtLocal,
      peak: item.peak,
    }]
  })
  return {
    status: current ? 'available' as const : 'no_archive' as const,
    captureCount: source.captureCount,
    hourlyCount: source.hourly.length,
    missingHourlyCohorts: source.missingHourlyCohorts,
    current: current ? { capturedAtUtc: current.capturedAtUtc, capturedAtLocal: current.capturedAtLocal,
      peak: current.peak, firstCoveredLocal: current.firstCoveredLocal, lastCoveredLocal: current.lastCoveredLocal } : null,
    previousPeak: previous?.peak ?? null,
    firstPeak: first?.peak ?? null,
    lastHourly: lastHourly ? { hourLocal: lastHourly.hourLocal, capturedAtLocal: lastHourly.capturedAtLocal, peak: lastHourly.peak } : null,
    notableChanges,
    briefPeakTimeShifts,
  }
}
