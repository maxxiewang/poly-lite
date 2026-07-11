import type { City } from '@/app/weatherlist/types'
import { REPORT_WINDOW_BY_ICAO, type CitySignalWindowRule } from '../market-data/report-window-config'

export type MetarPollingRegion = 'asia' | 'europe' | 'americas' | 'other'
export type MarketTemperatureUnit = 'C' | 'F'

export type MetarPollingOptions = {
  regions?: ReadonlyArray<MetarPollingRegion | 'all'>
  localActiveStartHour?: number
  localActiveEndHour?: number
  startBeforeReportMinutes?: number
  endAfterReportMinutes?: number
}

export type MetarStationPollingState = {
  eligible: boolean
  reason: 'eligible' | 'missing_icao' | 'unmapped_schedule' | 'region_disabled' | 'outside_local_hours' | 'outside_report_window'
  icao: string | null
  region: MetarPollingRegion
  temperatureUnit: MarketTemperatureUnit
  reportMinutes: number[]
  activeReportMinute: number | null
  windowStartAt: Date | null
  windowEndAt: Date | null
}

const DEFAULT_OPTIONS = {
  regions: ['all'],
  localActiveStartHour: 8,
  localActiveEndHour: 19,
  startBeforeReportMinutes: 2,
  endAfterReportMinutes: 12,
} as const satisfies Required<MetarPollingOptions>

const US_ICAO_PREFIX = 'K'

function finiteMinute(value: number | undefined, fallback: number) {
  return Number.isFinite(value) && value != null && value >= 0 ? value : fallback
}

function finiteHour(value: number | undefined, fallback: number) {
  return Number.isInteger(value) && value != null && value >= 0 && value <= 23 ? value : fallback
}

function resolveOptions(options: MetarPollingOptions) {
  return {
    regions: options.regions?.length ? options.regions : DEFAULT_OPTIONS.regions,
    localActiveStartHour: finiteHour(options.localActiveStartHour, DEFAULT_OPTIONS.localActiveStartHour),
    localActiveEndHour: finiteHour(options.localActiveEndHour, DEFAULT_OPTIONS.localActiveEndHour),
    startBeforeReportMinutes: finiteMinute(options.startBeforeReportMinutes, DEFAULT_OPTIONS.startBeforeReportMinutes),
    endAfterReportMinutes: finiteMinute(options.endAfterReportMinutes, DEFAULT_OPTIONS.endAfterReportMinutes),
  }
}

export function metarPollingRegion(city: Pick<City, 'timezone'>): MetarPollingRegion {
  if (city.timezone.startsWith('Asia/')) return 'asia'
  if (city.timezone.startsWith('Europe/')) return 'europe'
  if (city.timezone.startsWith('America/')) return 'americas'
  return 'other'
}

export function marketTemperatureUnit(icao: string | null | undefined): MarketTemperatureUnit {
  return icao?.trim().toUpperCase().startsWith(US_ICAO_PREFIX) ? 'F' : 'C'
}

function cityLocalHour(city: Pick<City, 'timezone'>, date: Date) {
  try {
    const hour = new Intl.DateTimeFormat('en-US', {
      timeZone: city.timezone,
      hour: 'numeric',
      hour12: false,
    }).format(date)
    const parsed = Number(hour)
    if (!Number.isInteger(parsed)) return null
    return parsed === 24 ? 0 : parsed
  } catch {
    return null
  }
}

function isWithinLocalHours(hour: number | null, startHour: number, endHour: number) {
  if (hour == null || startHour === endHour) return true
  if (startHour < endHour) return hour >= startHour && hour < endHour
  return hour >= startHour || hour < endHour
}

function reportWindowAt(date: Date, reportMinute: number, startBeforeMinutes: number, endAfterMinutes: number) {
  const hourStart = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    0,
    0,
    0,
  )
  const reportAt = hourStart + reportMinute * 60_000
  return {
    reportAt,
    startAt: reportAt - startBeforeMinutes * 60_000,
    endAt: reportAt + endAfterMinutes * 60_000,
  }
}

function activeReportWindow(
  date: Date,
  rule: CitySignalWindowRule,
  startBeforeMinutes: number,
  endAfterMinutes: number,
) {
  const now = date.getTime()
  for (const hourOffset of [-1, 0, 1]) {
    const shifted = new Date(now + hourOffset * 60 * 60_000)
    for (const reportMinute of rule.reportMinutes) {
      const window = reportWindowAt(shifted, reportMinute, startBeforeMinutes, endAfterMinutes)
      if (now >= window.startAt && now <= window.endAt) return { reportMinute, ...window }
    }
  }
  return null
}

function baseState(city: Pick<City, 'airportCode' | 'timezone'>) {
  const icao = city.airportCode?.trim().toUpperCase() || null
  return {
    icao,
    region: metarPollingRegion(city),
    temperatureUnit: marketTemperatureUnit(icao),
  }
}

export function metarStationPollingState(
  city: Pick<City, 'airportCode' | 'timezone'>,
  date = new Date(),
  options: MetarPollingOptions = {},
): MetarStationPollingState {
  const base = baseState(city)
  const resolved = resolveOptions(options)
  const emptyWindow = {
    reportMinutes: [] as number[],
    activeReportMinute: null,
    windowStartAt: null,
    windowEndAt: null,
  }
  if (!base.icao) return { eligible: false, reason: 'missing_icao', ...base, ...emptyWindow }

  const rule = REPORT_WINDOW_BY_ICAO[base.icao]
  if (!rule) return { eligible: false, reason: 'unmapped_schedule', ...base, ...emptyWindow }

  const inactiveWindow = {
    reportMinutes: [...rule.reportMinutes],
    activeReportMinute: null,
    windowStartAt: null,
    windowEndAt: null,
  }
  if (!resolved.regions.includes('all') && !resolved.regions.includes(base.region)) {
    return { eligible: false, reason: 'region_disabled', ...base, ...inactiveWindow }
  }

  const localHour = cityLocalHour(city, date)
  if (!isWithinLocalHours(localHour, resolved.localActiveStartHour, resolved.localActiveEndHour)) {
    return { eligible: false, reason: 'outside_local_hours', ...base, ...inactiveWindow }
  }

  const activeWindow = activeReportWindow(
    date,
    rule,
    resolved.startBeforeReportMinutes,
    resolved.endAfterReportMinutes,
  )
  if (!activeWindow) return { eligible: false, reason: 'outside_report_window', ...base, ...inactiveWindow }

  return {
    eligible: true,
    reason: 'eligible',
    ...base,
    reportMinutes: [...rule.reportMinutes],
    activeReportMinute: activeWindow.reportMinute,
    windowStartAt: new Date(activeWindow.startAt),
    windowEndAt: new Date(activeWindow.endAt),
  }
}

export function eligibleMetarPollingStations(
  cities: ReadonlyArray<City>,
  date = new Date(),
  options: MetarPollingOptions = {},
) {
  return cities
    .map((city) => ({ city, polling: metarStationPollingState(city, date, options) }))
    .filter((item) => item.polling.eligible)
}
