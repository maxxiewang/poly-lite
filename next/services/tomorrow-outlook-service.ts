import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import {
  tomorrowOutlookRepository,
  type TomorrowOutlookDirection,
  type TomorrowOutlookInput,
} from '@/database/repositories/tomorrow-outlook-repository'
import { REPORT_WINDOW_BY_ICAO } from '@/services/market-data/report-window-config'
import {
  fetchLatestAviationMetars,
  type ParsedMetarObservation,
} from '@/services/metar-trader/aviation-metar-client'
import { metarCityLocalDate } from '@/services/metar-trader/metar-temperature-state'
import {
  isTomorrowIoEnabled,
  loadTomorrowForecast,
  type TomorrowMinutelyRow,
} from '@/services/tomorrow-forecast-service'

const ACTIVE_START_HOUR = 10
const ACTIVE_END_HOUR = 17
const ALGORITHM_VERSION = 'tomorrow-next-report-v1'
const DIRECTION_THRESHOLD_C = 0.5
const WORKER_POLL_INTERVAL_MS = 60_000

function formatInTimezone(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  const hour = get('hour') === '24' ? '00' : get('hour')
  return `${get('year')}-${get('month')}-${get('day')} ${hour}:${get('minute')}:${get('second')}`
}

function localHour(city: City, date: Date) {
  const value = new Intl.DateTimeFormat('en-US', {
    timeZone: city.timezone,
    hour: 'numeric',
    hour12: false,
  }).format(date)
  const parsed = Number(value)
  return parsed === 24 ? 0 : parsed
}

function inActiveHours(city: City, date: Date) {
  const hour = localHour(city, date)
  return hour >= ACTIVE_START_HOUR && hour <= ACTIVE_END_HOUR
}

function reportMinuteMatches(observation: ParsedMetarObservation, city: City) {
  const rule = city.airportCode ? REPORT_WINDOW_BY_ICAO[city.airportCode.toUpperCase()] : undefined
  if (!rule) return false
  const minute = new Date(observation.observedAt).getUTCMinutes()
  return rule.reportMinutes.includes(minute)
}

function nextReportAt(observedAt: Date, city: City) {
  const rule = city.airportCode ? REPORT_WINDOW_BY_ICAO[city.airportCode.toUpperCase()] : undefined
  if (!rule) return null
  const observedMs = observedAt.getTime()
  const hourStart = Date.UTC(
    observedAt.getUTCFullYear(),
    observedAt.getUTCMonth(),
    observedAt.getUTCDate(),
    observedAt.getUTCHours(),
  )
  const candidates: number[] = []
  for (const offset of [0, 1, 2]) {
    for (const minute of rule.reportMinutes) {
      const candidate = hourStart + offset * 60 * 60_000 + minute * 60_000
      if (candidate > observedMs + 60_000) candidates.push(candidate)
    }
  }
  return candidates.length ? new Date(Math.min(...candidates)) : null
}

export function classifyTomorrowOutlook(deltaC: number): TomorrowOutlookDirection {
  if (deltaC >= DIRECTION_THRESHOLD_C) return 'up'
  if (deltaC <= -DIRECTION_THRESHOLD_C) return 'down'
  return 'flat'
}

function closestPoint(rows: TomorrowMinutelyRow[], targetMs: number) {
  return rows.reduce<TomorrowMinutelyRow | null>((closest, row) => {
    const rowMs = Date.parse(row.time)
    if (!Number.isFinite(rowMs)) return closest
    if (!closest) return row
    return Math.abs(rowMs - targetMs) < Math.abs(Date.parse(closest.time) - targetMs) ? row : closest
  }, null)
}

function finiteValues(values: Array<number | null>) {
  return values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
}

function baseInput(city: City, observation: ParsedMetarObservation, nextReport: Date): Omit<TomorrowOutlookInput,
  | 'tomorrow_run_id'
  | 'requested_at_utc'
  | 'model_current_temp_c'
  | 'model_next_temp_c'
  | 'model_delta_c'
  | 'anchored_next_temp_c'
  | 'interval_max_temp_c'
  | 'interval_min_temp_c'
  | 'cloud_cover_current_pct'
  | 'cloud_cover_next_pct'
  | 'precipitation_probability_max_pct'
  | 'wind_speed_current_mps'
  | 'wind_speed_next_mps'
  | 'direction'
  | 'status'
  | 'algorithm_version'
  | 'error'
> {
  const observedAt = new Date(observation.observedAt)
  return {
    city_id: city.id,
    icao: observation.icao,
    local_date: metarCityLocalDate(city, observedAt),
    metar_observed_at_utc: observation.observedAt,
    metar_observed_at_local: formatInTimezone(observedAt, city.timezone),
    metar_temp_c: observation.temperatureC,
    metar_raw: observation.raw,
    metar_temperature_source: observation.temperatureSource,
    next_report_at_utc: nextReport.toISOString(),
    next_report_at_local: formatInTimezone(nextReport, city.timezone),
  }
}

export async function analyzeTomorrowOutlook(city: City, observation: ParsedMetarObservation) {
  const observedAt = new Date(observation.observedAt)
  const nextReport = nextReportAt(observedAt, city)
  if (!nextReport) throw new Error(`No report schedule configured for ${observation.icao}`)
  const base = baseInput(city, observation, nextReport)
  const existing = tomorrowOutlookRepository.findByObservation(observation.icao, observation.observedAt)
  if (existing) return existing

  try {
    const requestedAt = new Date()
    const forecast = await loadTomorrowForecast(city.id, { source: 'metar-triggered', save: true })
    const rows = forecast.data.minutelyRows
    const current = closestPoint(rows, requestedAt.getTime())
    const target = closestPoint(rows, nextReport.getTime())
    const targetDistanceMs = target ? Math.abs(Date.parse(target.time) - nextReport.getTime()) : Number.POSITIVE_INFINITY
    if (
      !current ||
      !target ||
      targetDistanceMs > 10 * 60_000 ||
      current.temperature == null ||
      target.temperature == null
    ) {
      return tomorrowOutlookRepository.upsert({
        ...base,
        tomorrow_run_id: forecast.runId ?? null,
        requested_at_utc: requestedAt.toISOString(),
        model_current_temp_c: current?.temperature ?? null,
        model_next_temp_c: target?.temperature ?? null,
        model_delta_c: null,
        anchored_next_temp_c: null,
        interval_max_temp_c: null,
        interval_min_temp_c: null,
        cloud_cover_current_pct: current?.cloudCover ?? null,
        cloud_cover_next_pct: target?.cloudCover ?? null,
        precipitation_probability_max_pct: null,
        wind_speed_current_mps: current?.windSpeed ?? null,
        wind_speed_next_mps: target?.windSpeed ?? null,
        direction: null,
        status: 'no_data',
        algorithm_version: ALGORITHM_VERSION,
        error: 'Tomorrow.io minute forecast does not cover the next report window',
      })
    }

    const intervalRows = rows.filter((row) => {
      const ms = Date.parse(row.time)
      return Number.isFinite(ms) && ms >= requestedAt.getTime() - 60_000 && ms <= nextReport.getTime() + 60_000
    })
    const temperatures = finiteValues(intervalRows.map((row) => row.temperature))
    const precipitation = finiteValues(intervalRows.map((row) => row.precipitationProbability))
    const modelDelta = Number((target.temperature - current.temperature).toFixed(2))
    const anchoredNext = Number((observation.temperatureC + modelDelta).toFixed(2))

    return tomorrowOutlookRepository.upsert({
      ...base,
      tomorrow_run_id: forecast.runId ?? null,
      requested_at_utc: requestedAt.toISOString(),
      model_current_temp_c: current.temperature,
      model_next_temp_c: target.temperature,
      model_delta_c: modelDelta,
      anchored_next_temp_c: anchoredNext,
      interval_max_temp_c: temperatures.length ? Math.max(...temperatures) : null,
      interval_min_temp_c: temperatures.length ? Math.min(...temperatures) : null,
      cloud_cover_current_pct: current.cloudCover,
      cloud_cover_next_pct: target.cloudCover,
      precipitation_probability_max_pct: precipitation.length ? Math.max(...precipitation) : null,
      wind_speed_current_mps: current.windSpeed,
      wind_speed_next_mps: target.windSpeed,
      direction: classifyTomorrowOutlook(modelDelta),
      status: 'complete',
      algorithm_version: ALGORITHM_VERSION,
      error: null,
    })
  } catch (error) {
    return tomorrowOutlookRepository.upsert({
      ...base,
      tomorrow_run_id: null,
      requested_at_utc: new Date().toISOString(),
      model_current_temp_c: null,
      model_next_temp_c: null,
      model_delta_c: null,
      anchored_next_temp_c: null,
      interval_max_temp_c: null,
      interval_min_temp_c: null,
      cloud_cover_current_pct: null,
      cloud_cover_next_pct: null,
      precipitation_probability_max_pct: null,
      wind_speed_current_mps: null,
      wind_speed_next_mps: null,
      direction: null,
      status: 'error',
      algorithm_version: ALGORITHM_VERSION,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export async function runTomorrowOutlookTick(now = new Date()) {
  if (!isTomorrowIoEnabled()) {
    return { checkedAt: now.toISOString(), disabled: true, activeCities: 0, observations: 0, analyzed: 0, results: [] }
  }

  const activeCities = cities.filter((city) => {
    if (!city.airportCode || city.latitude == null || city.longitude == null) return false
    const hour = localHour(city, now)
    return hour >= ACTIVE_START_HOUR && hour <= ACTIVE_END_HOUR + 1
  })
  if (!activeCities.length) return { checkedAt: now.toISOString(), activeCities: 0, observations: 0, analyzed: 0, results: [] }
  const cityByIcao = new Map(activeCities.map((city) => [city.airportCode!.toUpperCase(), city]))
  const observations = await fetchLatestAviationMetars(Array.from(cityByIcao.keys()))
  const results: Array<{ icao: string; status: string; direction?: TomorrowOutlookDirection | null; error?: string | null }> = []

  for (const observation of observations) {
    const city = cityByIcao.get(observation.icao)
    if (!city) continue
    tomorrowOutlookRepository.verifyPending({
      icao: observation.icao,
      observedAtUtc: observation.observedAt,
      temperatureC: observation.temperatureC,
      classify: classifyTomorrowOutlook,
    })
    if (!inActiveHours(city, new Date(observation.observedAt)) || !reportMinuteMatches(observation, city)) continue
    const existing = tomorrowOutlookRepository.findByObservation(observation.icao, observation.observedAt)
    if (existing) continue
    const outcome = await analyzeTomorrowOutlook(city, observation)
    results.push({ icao: observation.icao, status: outcome.status, direction: outcome.direction, error: outcome.error })
  }

  return {
    checkedAt: now.toISOString(),
    activeCities: activeCities.length,
    observations: observations.length,
    analyzed: results.length,
    results,
  }
}

export class TomorrowOutlookWorker {
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private tickInFlight = false

  start() {
    if (this.running) return
    this.running = true
    void this.tick()
    this.timer = setInterval(() => void this.tick(), WORKER_POLL_INTERVAL_MS)
  }

  stop() {
    this.running = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private async tick() {
    if (!this.running || this.tickInFlight) return
    this.tickInFlight = true
    try {
      const result = await runTomorrowOutlookTick()
      if (result.analyzed) console.log(`[TOMORROW-OUTLOOK] ${JSON.stringify(result)}`)
    } catch (error) {
      console.error('[TOMORROW-OUTLOOK] tick failed', error)
    } finally {
      this.tickInFlight = false
    }
  }
}
