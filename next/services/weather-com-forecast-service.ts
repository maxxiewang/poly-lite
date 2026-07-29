import { createHash } from 'node:crypto'

import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { checkpoint } from '@/database/db'
import { aviationTafForecastRepository } from '@/database/repositories/aviation-taf-forecast-repository'
import { weatherComForecastRepository } from '@/database/repositories/weather-com-forecast-repository'
import { collectAviationTafForecasts } from '@/services/aviation-taf-forecast-service'
import {
  learnTafIssueMinutes,
  tafPollIntervalMs,
  TAF_WORKER_TICK_INTERVAL_MS,
} from '@/services/aviation-taf-polling-schedule'

const WEATHER_COM_DAILY_FORECAST_URL = 'https://api.weather.com/v3/wx/forecast/daily/7day'
const WEATHER_COM_CURRENT_OBSERVATION_URL = 'https://api.weather.com/v3/wx/observations/current'
const WUNDERGROUND_KEY_SOURCE_URL = 'https://www.wunderground.com/weather/LEMD'
const COLLECTION_INTERVAL_MS = 5 * 60_000
const TAF_SCHEDULE_CACHE_TTL_MS = 6 * 60 * 60_000
const REQUEST_TIMEOUT_MS = 12_000
const REQUEST_RETRIES = 2
const DEFAULT_CONCURRENCY = 4
const KEY_CACHE_TTL_MS = 60 * 60_000

let cachedDiscoveredApiKey: { value: string; expiresAt: number } | null = null

type DailyForecastPayload = {
  calendarDayTemperatureMax?: Array<number | null>
  calendarDayTemperatureMin?: Array<number | null>
  dayOfWeek?: string[]
  daypart?: Array<Record<string, unknown> | null>
  expirationTimeUtc?: number[]
  narrative?: string[]
  temperatureMax?: Array<number | null>
  temperatureMin?: Array<number | null>
  validTimeLocal?: string[]
  validTimeUtc?: number[]
}

type CurrentObservationPayload = {
  expirationTimeUtc?: number
  temperature?: number
  validTimeLocal?: string
  validTimeUtc?: number
}

export type WeatherComCollectionResult = {
  cityId: number
  airportCode: string
  success: boolean
  snapshotId?: number
  inserted?: boolean
  forecastChanged?: boolean
  changedFields?: string[]
  error?: string
}

async function readApiKey() {
  const apiKey = process.env.WEATHER_COM_API_KEY?.trim()
  if (apiKey) return apiKey

  if (cachedDiscoveredApiKey && cachedDiscoveredApiKey.expiresAt > Date.now()) {
    return cachedDiscoveredApiKey.value
  }

  const response = await fetch(WUNDERGROUND_KEY_SOURCE_URL, {
    cache: 'no-store',
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; poly-lite-weather-worker/1.0)',
      Accept: 'text/html,application/xhtml+xml',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Unable to load Wunderground key source: HTTP ${response.status}`)

  const html = await response.text()
  const match = html.match(/[?&]apiKey=([a-z0-9]{32})(?:&|["'])/i)
  const discoveredApiKey = match?.[1]
  if (!discoveredApiKey) {
    throw new Error('Missing WEATHER_COM_API_KEY and no Weather.com key was found in the Wunderground page')
  }

  cachedDiscoveredApiKey = { value: discoveredApiKey, expiresAt: Date.now() + KEY_CACHE_TTL_MS }
  console.warn('[WEATHER-COM-FORECAST] WEATHER_COM_API_KEY not configured; using a temporary key discovered from Wunderground')
  return discoveredApiKey
}

function finiteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function targetLocalDate(value: string | null) {
  return value?.slice(0, 10) ?? null
}

function createRequestUrl(baseUrl: string, geocode: string, apiKey: string) {
  const url = new URL(baseUrl)
  url.search = new URLSearchParams({
    apiKey,
    geocode,
    language: 'en-US',
    units: 'e',
    format: 'json',
  }).toString()
  return url
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchJson<T>(url: URL): Promise<T> {
  let lastError: unknown = null
  for (let attempt = 0; attempt <= REQUEST_RETRIES; attempt += 1) {
    try {
      const response = await fetch(url, {
        cache: 'no-store',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`Weather.com returned HTTP ${response.status}`)
      return (await response.json()) as T
    } catch (error) {
      lastError = error
      if (attempt < REQUEST_RETRIES) await wait(500 * 2 ** attempt)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

function forecastContentHash(payload: DailyForecastPayload) {
  const content = {
    calendarDayTemperatureMax: payload.calendarDayTemperatureMax?.[0] ?? null,
    calendarDayTemperatureMin: payload.calendarDayTemperatureMin?.[0] ?? null,
    dayOfWeek: payload.dayOfWeek?.[0] ?? null,
    daypart: payload.daypart?.[0] ?? null,
    narrative: payload.narrative?.[0] ?? null,
    temperatureMax: payload.temperatureMax?.[0] ?? null,
    temperatureMin: payload.temperatureMin?.[0] ?? null,
    validTimeLocal: payload.validTimeLocal?.[0] ?? null,
  }
  return createHash('sha256').update(JSON.stringify(content)).digest('hex')
}

async function collectCity(city: City, apiKey: string): Promise<WeatherComCollectionResult> {
  const airportCode = city.airportCode?.trim().toUpperCase()
  if (!airportCode || !city.geocode) {
    return { cityId: city.id, airportCode: airportCode ?? '--', success: false, error: 'Missing ICAO code or geocode' }
  }

  try {
    const dailyUrl = createRequestUrl(WEATHER_COM_DAILY_FORECAST_URL, city.geocode, apiKey)
    const observationUrl = createRequestUrl(WEATHER_COM_CURRENT_OBSERVATION_URL, city.geocode, apiKey)
    const [daily, observation] = await Promise.all([
      fetchJson<DailyForecastPayload>(dailyUrl),
      fetchJson<CurrentObservationPayload>(observationUrl),
    ])
    const forecastValidTimeLocal = daily.validTimeLocal?.[0] ?? null
    const date = targetLocalDate(forecastValidTimeLocal)
    if (!date) throw new Error('Daily forecast response has no validTimeLocal[0]')

    const inserted = weatherComForecastRepository.insertSnapshot({
      cityId: city.id,
      cityName: city.nameEn,
      airportCode,
      geocode: city.geocode,
      targetLocalDate: date,
      forecastHighF: finiteNumber(daily.temperatureMax?.[0]) ?? finiteNumber(daily.calendarDayTemperatureMax?.[0]),
      forecastLowF: finiteNumber(daily.temperatureMin?.[0]) ?? finiteNumber(daily.calendarDayTemperatureMin?.[0]),
      calendarDayHighF: finiteNumber(daily.calendarDayTemperatureMax?.[0]),
      calendarDayLowF: finiteNumber(daily.calendarDayTemperatureMin?.[0]),
      forecastValidTimeLocal,
      forecastValidTimeUtc: finiteNumber(daily.validTimeUtc?.[0]),
      forecastExpirationTimeUtc: finiteNumber(daily.expirationTimeUtc?.[0]),
      forecastContentHash: forecastContentHash(daily),
      rawForecastJson: JSON.stringify(daily),
      observationTemperatureF: finiteNumber(observation.temperature),
      observationValidTimeLocal: observation.validTimeLocal ?? null,
      observationValidTimeUtc: finiteNumber(observation.validTimeUtc),
      observationExpirationTimeUtc: finiteNumber(observation.expirationTimeUtc),
      rawObservationJson: JSON.stringify(observation),
      collectedAtUtc: new Date().toISOString(),
    })

    return {
      cityId: city.id,
      airportCode,
      success: true,
      snapshotId: inserted.id,
      inserted: inserted.inserted,
      forecastChanged: inserted.forecastChanged,
      changedFields: inserted.changedFields,
    }
  } catch (error) {
    return {
      cityId: city.id,
      airportCode,
      success: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, task: (item: T) => Promise<R>) {
  const results = new Array<R>(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await task(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
  return results
}

export async function collectWeatherComForecasts(options: { cityIds?: number[]; concurrency?: number } = {}) {
  const apiKey = await readApiKey()
  weatherComForecastRepository.ensureTables()
  const selectedCities = options.cityIds?.length
    ? cities.filter((city) => options.cityIds?.includes(city.id))
    : cities
  const results = await mapWithConcurrency(
    selectedCities,
    options.concurrency ?? DEFAULT_CONCURRENCY,
    (city) => collectCity(city, apiKey),
  )
  checkpoint()
  return {
    collectedAtUtc: new Date().toISOString(),
    total: results.length,
    success: results.filter((result) => result.success).length,
    failed: results.filter((result) => !result.success).length,
    inserted: results.filter((result) => result.inserted).length,
    skipped: results.filter((result) => result.success && !result.inserted).length,
    changed: results.filter((result) => result.forecastChanged).length,
    results,
  }
}

export class WeatherComForecastWorker {
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private lastWeatherComCollectionAt = 0
  private readonly lastTafCollectionAt = new Map<number, number>()
  private tafScheduleCache: { expiresAt: number; issueMinutesByCity: Map<number, number[]> } | null = null

  start() {
    if (this.timer) return
    void this.run()
    this.timer = setInterval(() => void this.run(), TAF_WORKER_TICK_INTERVAL_MS)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private async run() {
    if (this.running) return
    this.running = true
    const now = new Date()
    try {
      if (now.getTime() - this.lastWeatherComCollectionAt >= COLLECTION_INTERVAL_MS) {
        this.lastWeatherComCollectionAt = now.getTime()
        try {
          const summary = await collectWeatherComForecasts()
          console.log(`[WEATHER-COM-FORECAST] total=${summary.total} success=${summary.success} failed=${summary.failed} inserted=${summary.inserted} skipped=${summary.skipped} changed=${summary.changed}`)
          const firstFailure = summary.results.find((result) => !result.success)
          if (firstFailure) {
            console.error(`[WEATHER-COM-FORECAST] sample failure city=${firstFailure.airportCode} error=${firstFailure.error ?? 'Unknown error'}`)
          }
        } catch (error) {
          console.error('[WEATHER-COM-FORECAST] collection failed', error)
        }
      }

      try {
        const issueMinutesByCity = this.getTafIssueMinutesByCity(now)
        const dueCities = cities.filter((city) => {
          const lastCollectedAt = this.lastTafCollectionAt.get(city.id) ?? 0
          const intervalMs = tafPollIntervalMs(city, now, issueMinutesByCity.get(city.id) ?? [])
          return now.getTime() - lastCollectedAt >= intervalMs
        })
        if (dueCities.length) {
          for (const city of dueCities) this.lastTafCollectionAt.set(city.id, now.getTime())
          const summary = await collectAviationTafForecasts({ cityIds: dueCities.map((city) => city.id) })
          console.log(`[AVIATION-TAF-FORECAST] due=${dueCities.length} total=${summary.total} success=${summary.success} failed=${summary.failed} inserted=${summary.inserted} skipped=${summary.skipped}`)
          for (const failure of summary.results.filter((result) => !result.success)) {
            console.error(
              `[AVIATION-TAF-FORECAST] failure airport=${failure.airportCode} duration_ms=${failure.durationMs ?? 'unknown'} error=${failure.error ?? 'Unknown error'}`,
            )
          }
        }
      } catch (error) {
        console.error('[AVIATION-TAF-FORECAST] collection failed', error)
      }
    } finally {
      this.running = false
    }
  }

  private getTafIssueMinutesByCity(now: Date) {
    if (this.tafScheduleCache && this.tafScheduleCache.expiresAt > now.getTime()) {
      return this.tafScheduleCache.issueMinutesByCity
    }

    const issueMinutesByCity = new Map<number, number[]>()
    for (const city of cities) {
      const history = aviationTafForecastRepository.getRecentForCity(city.id, 200)
      issueMinutesByCity.set(
        city.id,
        learnTafIssueMinutes(
          history.map((row) => ({ issueTimeUtc: row.issue_time_utc, reportType: row.report_type })),
          now,
        ),
      )
    }
    this.tafScheduleCache = { expiresAt: now.getTime() + TAF_SCHEDULE_CACHE_TTL_MS, issueMinutesByCity }
    return issueMinutesByCity
  }
}
