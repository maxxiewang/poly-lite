import { formatTemperature, type TemperatureUnit } from './temperature-display'

export type NwpPeak = {
  temperatureC: number
  firstLocal: string
  lastLocal: string
  tiedHoursLocal: string[]
}

export type NwpOpinion = {
  capturedAtUtc: string
  capturedAtLocal: string
  firstCoveredLocal: string | null
  lastCoveredLocal: string | null
  pointCount: number
  points: Array<{ time: string; temperature: number }>
  peak: NwpPeak | null
}

export type NwpSourceOverview = {
  status: 'available' | 'no_archive'
  captureCount: number
  hourlyCount: number
  current: Pick<NwpOpinion, 'capturedAtUtc' | 'capturedAtLocal' | 'firstCoveredLocal' | 'lastCoveredLocal' | 'peak'> | null
  previousPeak: NwpPeak | null
  firstPeak: NwpPeak | null
  lastHourly: { hourLocal: string; capturedAtLocal: string; peak: NwpPeak | null } | null
  notableChanges: Array<{
    capturedAtUtc: string
    capturedAtLocal: string
    peakTimeChanged: boolean
    temperatureChangeC: number
    beforePeak: NwpPeak
    afterPeak: NwpPeak
  }>
  briefPeakTimeShifts: Array<{ capturedAtLocal: string; revertedAtLocal: string; peak: NwpPeak }>
}

export type NwpCityOverview = {
  cityId: number
  date: string | null
  status: 'available' | 'unavailable'
  sources?: { qweather: NwpSourceOverview; tomorrow: NwpSourceOverview }
}

export type NwpModelPeakSource = {
  status: 'available' | 'no_today' | 'failed'
  capturedAtUtc: string | null
  capturedAtLocal: string | null
  peak: NwpPeak | null
}

export type NwpModelPeaks = {
  cityId: number
  date: string
  sources: { ecmwf_ifs: NwpModelPeakSource; dwd_icon: NwpModelPeakSource }
}

export type NwpSourceHistory = {
  captureCount: number
  latestCapture: NwpOpinion | null
  hourly: Array<NwpOpinion & { hourLocal: string }>
  captures: NwpOpinion[]
}

export type NwpHistory = {
  cityId: number
  cityName: string
  date: string
  timezone: string
  checkedAtUtc: string
  sources: { qweather: NwpSourceHistory; tomorrow: NwpSourceHistory }
}

export function formatNwpPeak(peak: NwpPeak | null, unit: TemperatureUnit = 'C') {
  if (!peak) return '暂无可用预报'
  const time = peak.firstLocal === peak.lastLocal ? peak.firstLocal : `${peak.firstLocal}–${peak.lastLocal}`
  return `${formatTemperature(peak.temperatureC, unit)} · ${time}`
}
