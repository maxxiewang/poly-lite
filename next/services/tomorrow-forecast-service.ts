import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { tomorrowForecastRepository, type TomorrowTrackedCity } from '@/database/repositories/tomorrow-forecast-repository'
import {
  isTomorrowRateLimited,
  markTomorrowApiKeyRateLimited,
  selectTomorrowApiKeySlots,
} from '@/services/tomorrow-api-key-pool'

type TomorrowForecastResponse = {
  timelines?: {
    minutely?: Array<TomorrowTimelineEntry>
    hourly?: Array<TomorrowTimelineEntry>
    daily?: Array<{
      time: string
      values: {
        temperatureMax?: number | null
        temperatureMin?: number | null
        temperatureAvg?: number | null
      }
    }>
  }
  location?: {
    lat?: number | null
    lon?: number | null
    name?: string | null
    type?: string | null
  }
}

type TomorrowTimelineEntry = {
  time: string
  values: {
    temperature?: number | null
    temperatureApparent?: number | null
  } & Record<string, number | null | undefined>
}

export type TomorrowMinutelyRow = {
  time: string
  localTime: string
  temperature: number | null
  apparent: number | null
  cloudCover: number | null
  cloudBase: number | null
  cloudCeiling: number | null
  precipitationProbability: number | null
  rainIntensity: number | null
  humidity: number | null
  dewPoint: number | null
  windSpeed: number | null
  windDirection: number | null
  windGust: number | null
}

export type TomorrowForecastData = {
  cityId: number
  date: string
  resolvedLocation: string
  coordinates: {
    lat: number | null
    lon: number | null
  }
  todayHighTempC: number | null
  todayLowTempC: number | null
  todayAvgTempC: number | null
  peakTimeLocal: string | null
  rawMinutelyFirst: {
    time: string
    values: Record<string, number | string | null>
  } | null
  rawHourlyFirst: {
    time: string
    values: Record<string, number | string | null>
  } | null
  minutelyRows: TomorrowMinutelyRow[]
  currentHour: {
    time: string
    localTime: string
    temperature: number | null
    apparent: number | null
  } | null
  hourlyRows: Array<{
    time: string
    localTime: string
    temperature: number | null
    apparent: number | null
  }>
  peakHours: Array<{
    time: string
    localTime: string
    temperature: number | null
    apparent: number | null
  }>
}

export type TomorrowForecastResult = {
  data: TomorrowForecastData
  runId?: number
  apiKeySlot: string
}

function formatLocalDateKey(isoString: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(isoString))
}

function formatLocalTime(isoString: string, timeZone: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(isoString))
}

function formatLocalTimestamp(isoString: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(isoString))
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

function formatUtcTimestamp(date = new Date()) {
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

function addMinutes(date: Date, minutes: number) {
  return new Date(date.getTime() + minutes * 60_000)
}

export function isTomorrowIoEnabled() {
  return process.env.TOMORROW_IO_ENABLED?.trim().toLowerCase() === 'true'
}

function assertTomorrowIoEnabled() {
  if (!isTomorrowIoEnabled()) {
    throw new Error('Tomorrow.io requests are disabled by TOMORROW_IO_ENABLED')
  }
}

function getCity(cityId: number) {
  return cities.find((item) => item.id === cityId) ?? null
}

function assertCityCanUseTomorrow(city: City | null) {
  if (!city) throw new Error('City not found')
  if (city.latitude == null || city.longitude == null) {
    throw new Error('Missing city coordinates')
  }
}

function parseTomorrowForecast(city: City, payload: TomorrowForecastResponse, requestedAtIso: string): TomorrowForecastData {
  const localToday = formatLocalDateKey(requestedAtIso, city.timezone)
  const rawMinutelyFirst = (payload.timelines?.minutely ?? [])[0] ?? null
  const rawHourlyFirst = (payload.timelines?.hourly ?? [])[0] ?? null
  const minutelyRows = (payload.timelines?.minutely ?? []).map((entry) => ({
    time: entry.time,
    localTime: formatLocalTime(entry.time, city.timezone),
    temperature: entry.values.temperature ?? null,
    apparent: entry.values.temperatureApparent ?? null,
    cloudCover: entry.values.cloudCover ?? null,
    cloudBase: entry.values.cloudBase ?? null,
    cloudCeiling: entry.values.cloudCeiling ?? null,
    precipitationProbability: entry.values.precipitationProbability ?? null,
    rainIntensity: entry.values.rainIntensity ?? null,
    humidity: entry.values.humidity ?? null,
    dewPoint: entry.values.dewPoint ?? null,
    windSpeed: entry.values.windSpeed ?? null,
    windDirection: entry.values.windDirection ?? null,
    windGust: entry.values.windGust ?? null,
  }))
  const todayHourly = (payload.timelines?.hourly ?? [])
    .filter((entry) => formatLocalDateKey(entry.time, city.timezone) === localToday)
    .map((entry) => ({
      time: entry.time,
      localTime: formatLocalTime(entry.time, city.timezone),
      temperature: entry.values.temperature ?? null,
      apparent: entry.values.temperatureApparent ?? null,
    }))

  const sortedPeakHours = [...todayHourly]
    .filter((entry) => typeof entry.temperature === 'number')
    .sort((left, right) => (right.temperature ?? -999) - (left.temperature ?? -999))
    .slice(0, 3)

  const todayDaily = (payload.timelines?.daily ?? []).find(
    (entry) => formatLocalDateKey(entry.time, city.timezone) === localToday,
  )
  const peakHour = sortedPeakHours[0] ?? null

  return {
    cityId: city.id,
    date: localToday,
    resolvedLocation: payload.location?.name ?? city.airportName ?? city.nameEn,
    coordinates: {
      lat: payload.location?.lat ?? city.latitude ?? null,
      lon: payload.location?.lon ?? city.longitude ?? null,
    },
    todayHighTempC: todayDaily?.values.temperatureMax ?? peakHour?.temperature ?? null,
    todayLowTempC: todayDaily?.values.temperatureMin ?? null,
    todayAvgTempC: todayDaily?.values.temperatureAvg ?? null,
    peakTimeLocal: peakHour?.localTime ?? null,
    rawMinutelyFirst: rawMinutelyFirst
      ? {
          time: rawMinutelyFirst.time,
          values: {
            temperature: rawMinutelyFirst.values.temperature ?? null,
          },
        }
      : null,
    rawHourlyFirst: rawHourlyFirst
      ? {
          time: rawHourlyFirst.time,
          values: {
            temperature: rawHourlyFirst.values.temperature ?? null,
          },
        }
      : null,
    minutelyRows,
    currentHour: null,
    hourlyRows: todayHourly,
    peakHours: sortedPeakHours,
  }
}

async function fetchTomorrowPayload(city: City) {
  assertTomorrowIoEnabled()
  const forecastUrl = new URL('https://api.tomorrow.io/v4/weather/forecast')
  forecastUrl.searchParams.set('location', `${city.latitude},${city.longitude}`)
  forecastUrl.searchParams.set('units', 'metric')

  const candidates = selectTomorrowApiKeySlots(city)
  let lastRateLimitedSlot: string | null = null
  for (const slot of candidates) {
    const response = await fetch(forecastUrl, {
      cache: 'no-store',
      headers: { apikey: slot.value },
    })
    const payload = (await response.json()) as TomorrowForecastResponse
    if (response.ok) return { payload, apiKeySlot: slot.name }
    if (isTomorrowRateLimited(response)) {
      markTomorrowApiKeyRateLimited(slot, response)
      lastRateLimitedSlot = slot.name
      continue
    }
    throw new Error(`Tomorrow.io request failed on key slot ${slot.name}: ${JSON.stringify(payload)}`)
  }

  throw new Error(`Tomorrow.io rate limited on all configured key slots${lastRateLimitedSlot ? `; last slot ${lastRateLimitedSlot}` : ''}`)
}

function saveForecastRun(
  city: City,
  data: TomorrowForecastData,
  payload: TomorrowForecastResponse,
  requestedAt: Date,
  apiKeySlot: string,
  source: 'manual' | 'scheduled' | 'metar-triggered',
) {
  const requestedAtIso = requestedAt.toISOString()
  return tomorrowForecastRepository.insertRun({
    city_id: city.id,
    requested_at_utc: formatUtcTimestamp(requestedAt),
    requested_at_local: formatLocalTimestamp(requestedAtIso, city.timezone),
    target_local_date: data.date,
    today_high_temp_c: data.todayHighTempC,
    peak_temp_c: data.peakHours[0]?.temperature ?? null,
    peak_time_local: data.peakTimeLocal,
    api_key_slot: apiKeySlot,
    source,
    raw_json: JSON.stringify(payload),
    points: data.hourlyRows.map((row) => ({
      city_id: city.id,
      forecast_time_utc: row.time,
      forecast_time_local: row.localTime,
      forecast_local_date: formatLocalDateKey(row.time, city.timezone),
      temp_c: row.temperature,
      apparent_c: row.apparent,
    })),
  })
}

export async function loadTomorrowForecast(
  cityId: number,
  options: { source?: 'manual' | 'scheduled' | 'metar-triggered'; save?: boolean } = {},
): Promise<TomorrowForecastResult> {
  const city = getCity(cityId)
  assertCityCanUseTomorrow(city)

  const requestedAt = new Date()
  const { payload, apiKeySlot } = await fetchTomorrowPayload(city!)
  const data = parseTomorrowForecast(city!, payload, requestedAt.toISOString())
  const runId = options.save === false ? undefined : saveForecastRun(city!, data, payload, requestedAt, apiKeySlot, options.source ?? 'manual')

  return { data, runId, apiKeySlot }
}

export function trackTomorrowCity(cityId: number, intervalMinutes = 20) {
  assertTomorrowIoEnabled()
  const city = getCity(cityId)
  assertCityCanUseTomorrow(city)

  tomorrowForecastRepository.upsertTrackedCity({
    city_id: city!.id,
    city_name: city!.nameEn,
    airport_code: city!.airportCode ?? null,
    timezone: city!.timezone,
    interval_minutes: intervalMinutes,
    next_requested_at_utc: formatUtcTimestamp(new Date()),
  })

  return tomorrowForecastRepository.getTrackedCities().find((item) => item.city_id === cityId) ?? null
}

export async function startTomorrowTracking(cityId: number, intervalMinutes = 20) {
  trackTomorrowCity(cityId, intervalMinutes)
  const requestedAt = new Date()
  const forecast = await loadTomorrowForecast(cityId, { source: 'manual', save: true })
  const nextAt = addMinutes(requestedAt, intervalMinutes)

  tomorrowForecastRepository.markTrackedSuccess(
    cityId,
    formatUtcTimestamp(requestedAt),
    formatUtcTimestamp(nextAt),
  )

  return {
    trackedCity: tomorrowForecastRepository.getTrackedCities().find((item) => item.city_id === cityId) ?? null,
    forecast,
  }
}

export function untrackTomorrowCity(cityId: number) {
  tomorrowForecastRepository.disableTrackedCity(cityId)
}

export function getTomorrowTrackedCities() {
  return tomorrowForecastRepository.getTrackedCities()
}

export async function runDueTomorrowForecasts(now = new Date()) {
  if (!isTomorrowIoEnabled()) {
    return {
      checkedAtUtc: formatUtcTimestamp(now),
      due: 0,
      disabled: true,
      results: [],
    }
  }

  const dueCities = tomorrowForecastRepository.getDueTrackedCities(formatUtcTimestamp(now))
  const results: Array<{ cityId: number; success: boolean; runId?: number; error?: string }> = []

  for (const tracked of dueCities) {
    results.push(await runTrackedCity(tracked))
  }

  return {
    checkedAtUtc: formatUtcTimestamp(now),
    due: dueCities.length,
    results,
  }
}

export function getTomorrowForecastHistory(cityId: number, date?: string, limit = 6) {
  const city = getCity(cityId)
  assertCityCanUseTomorrow(city)

  const targetDate = date || formatLocalDateKey(new Date().toISOString(), city!.timezone)
  const runs = tomorrowForecastRepository.getRecentRuns(cityId, targetDate, limit)
  const points = tomorrowForecastRepository.getPointsForRuns(runs.map((run) => run.id))
  const pointsByRun = new Map<number, typeof points>()

  for (const point of points) {
    const existing = pointsByRun.get(point.run_id) ?? []
    existing.push(point)
    pointsByRun.set(point.run_id, existing)
  }

  return {
    cityId,
    date: targetDate,
    runs: runs.map((run) => ({
      id: run.id,
      requestedAtUtc: run.requested_at_utc,
      requestedAtLocal: run.requested_at_local,
      todayHighTempC: run.today_high_temp_c,
      peakTempC: run.peak_temp_c,
      peakTimeLocal: run.peak_time_local,
      source: run.source,
      points: (pointsByRun.get(run.id) ?? []).map((point) => ({
        time: point.forecast_time_utc,
        localTime: point.forecast_time_local,
        localDate: point.forecast_local_date,
        temperature: point.temp_c,
        apparent: point.apparent_c,
      })),
    })),
  }
}

async function runTrackedCity(tracked: TomorrowTrackedCity) {
  const requestedAt = new Date()
  try {
    const result = await loadTomorrowForecast(tracked.city_id, { source: 'scheduled', save: true })
    const nextAt = addMinutes(requestedAt, tracked.interval_minutes || 20)
    tomorrowForecastRepository.markTrackedSuccess(
      tracked.city_id,
      formatUtcTimestamp(requestedAt),
      formatUtcTimestamp(nextAt),
    )
    return { cityId: tracked.city_id, success: true, runId: result.runId }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const retryAt = addMinutes(requestedAt, 5)
    tomorrowForecastRepository.markTrackedError(tracked.city_id, message, formatUtcTimestamp(retryAt))
    return { cityId: tracked.city_id, success: false, error: message }
  }
}
