import { createHash } from 'node:crypto'

import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { checkpoint } from '@/database/db'
import { aviationTafForecastRepository } from '@/database/repositories/aviation-taf-forecast-repository'

const AVIATION_TAF_URL = 'https://aviationweather.gov/api/data/taf'
const REQUEST_TIMEOUT_MS = 12_000
const REQUEST_RETRIES = 2
const DEFAULT_CONCURRENCY = 6

type AviationTafRecord = {
  issueTime?: string
  validTimeFrom?: number
  validTimeTo?: number
  rawTAF?: string
}

type TafReportType = 'normal' | 'amd' | 'cor' | 'cnl'

export type AviationTafCollectionResult = {
  cityId: number
  airportCode: string
  success: boolean
  inserted?: boolean
  issueTimeUtc?: string | null
  snapshotId?: number
  durationMs?: number
  error?: string
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function toIso(value: string | number | undefined) {
  if (value == null) return null
  const date = new Date(typeof value === 'number' ? value * 1000 : value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function getReportType(rawTaf: string): TafReportType {
  const normalized = rawTaf.toUpperCase()
  if (/\bCNL\b/.test(normalized)) return 'cnl'
  if (/\bCOR\b/.test(normalized)) return 'cor'
  if (/\bAMD\b/.test(normalized)) return 'amd'
  return 'normal'
}

function localDate(date: Date, timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

function resolveTxTime(issueTime: string | undefined, day: number, hour: number) {
  const issue = issueTime ? new Date(issueTime) : new Date()
  if (Number.isNaN(issue.getTime())) return null
  let candidate = new Date(Date.UTC(issue.getUTCFullYear(), issue.getUTCMonth(), day, hour, 0, 0))
  // TAFs normally span one day.  Adjust month at month boundaries without
  // guessing a local timezone; TX groups are always expressed in UTC.
  if (candidate.getTime() < issue.getTime() - 36 * 60 * 60_000) {
    candidate = new Date(Date.UTC(issue.getUTCFullYear(), issue.getUTCMonth() + 1, day, hour, 0, 0))
  } else if (candidate.getTime() > issue.getTime() + 20 * 24 * 60 * 60_000) {
    candidate = new Date(Date.UTC(issue.getUTCFullYear(), issue.getUTCMonth() - 1, day, hour, 0, 0))
  }
  return candidate.toISOString()
}

export type TafTxForecast = { temperatureC: number; atUtc: string }

export function parseTafTxForecasts(rawTaf: string, issueTime: string | undefined) {
  const forecasts: TafTxForecast[] = []
  for (const match of Array.from(rawTaf.matchAll(/\bTX(M?\d{2})\/(\d{2})(\d{2})Z\b/g))) {
    const temperatureC = match[1].startsWith('M') ? -Number(match[1].slice(1)) : Number(match[1])
    const atUtc = resolveTxTime(issueTime, Number(match[2]), Number(match[3]))
    if (Number.isFinite(temperatureC) && atUtc) forecasts.push({ temperatureC, atUtc })
  }
  return forecasts
}

export function tafHighForLocalDate(rawTaf: string, issueTime: string | undefined, targetLocalDate: string, timezone: string) {
  const matching = parseTafTxForecasts(rawTaf, issueTime).filter((forecast) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(forecast.atUtc)).map((part) => [part.type, part.value]))
    return `${parts.year}-${parts.month}-${parts.day}` === targetLocalDate
  })
  return matching.reduce<TafTxForecast | null>((maximum, forecast) => (
    !maximum || forecast.temperatureC > maximum.temperatureC ? forecast : maximum
  ), null)
}

async function fetchTaf(airportCode: string) {
  let lastError: unknown = null
  const url = new URL(AVIATION_TAF_URL)
  url.search = new URLSearchParams({ ids: airportCode, format: 'json' }).toString()
  for (let attempt = 0; attempt <= REQUEST_RETRIES; attempt += 1) {
    const attemptStartedAt = Date.now()
    try {
      const response = await fetch(url, {
        cache: 'no-store',
        headers: { 'User-Agent': 'poly-lite-weather-worker/1.0' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (response.status === 204) {
        console.warn(`[AVIATION-TAF-FETCH] airport=${airportCode} status=204 attempt=${attempt + 1}/${REQUEST_RETRIES + 1} duration_ms=${Date.now() - attemptStartedAt} url=${url.toString()}`)
        return [] as AviationTafRecord[]
      }
      if (!response.ok) {
        const responseBody = (await response.text()).replace(/\s+/g, ' ').slice(0, 300)
        throw new Error(`AviationWeather returned HTTP ${response.status}${responseBody ? ` body=${responseBody}` : ''}`)
      }
      return (await response.json()) as AviationTafRecord[]
    } catch (error) {
      lastError = error
      console.error(
        `[AVIATION-TAF-FETCH] airport=${airportCode} attempt=${attempt + 1}/${REQUEST_RETRIES + 1} duration_ms=${Date.now() - attemptStartedAt} url=${url.toString()} error=${error instanceof Error ? error.message : String(error)}`,
      )
      if (attempt < REQUEST_RETRIES) await wait(350 * (attempt + 1))
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

async function collectCity(city: City): Promise<AviationTafCollectionResult> {
  const startedAt = Date.now()
  const airportCode = city.airportCode?.trim().toUpperCase()
  if (!airportCode) return { cityId: city.id, airportCode: '--', success: false, durationMs: Date.now() - startedAt, error: 'Missing ICAO code' }
  try {
    const records = await fetchTaf(airportCode)
    const latest = records
      .filter((record) => record.rawTAF)
      .sort((left, right) => (toIso(right.issueTime) ?? '').localeCompare(toIso(left.issueTime) ?? ''))[0]
    if (!latest?.rawTAF) throw new Error('No TAF report returned')

    const reportType = getReportType(latest.rawTAF)
    const issueTimeUtc = toIso(latest.issueTime)
    const high = reportType === 'cnl' ? null : tafHighForLocalDate(
      latest.rawTAF,
      latest.issueTime,
      localDate(new Date(), city.timezone),
      city.timezone,
    )
    const contentHash = createHash('sha256').update(JSON.stringify({
      issueTime: issueTimeUtc, rawTaf: latest.rawTAF,
    })).digest('hex')
    const inserted = aviationTafForecastRepository.insertSnapshot({
      cityId: city.id,
      cityName: city.nameEn,
      airportCode,
      reportType,
      issueTimeUtc,
      validFromUtc: toIso(latest.validTimeFrom),
      validToUtc: toIso(latest.validTimeTo),
      forecastHighC: high?.temperatureC ?? null,
      forecastHighAtUtc: high?.atUtc ?? null,
      contentHash,
      rawTaf: latest.rawTAF,
      collectedAtUtc: new Date().toISOString(),
    })
    if (inserted.inserted) {
      const persisted = aviationTafForecastRepository.getLatestForCity(city.id)
      if (!persisted || persisted.id !== inserted.id || persisted.content_hash !== contentHash) {
        throw new Error(`TAF write verification failed: expected snapshot=${inserted.id} hash=${contentHash.slice(0, 12)}`)
      }
      console.log(
        `[AVIATION-TAF-DB] inserted airport=${airportCode} snapshot=${inserted.id} issue=${issueTimeUtc ?? 'unknown'} type=${reportType} records=${records.length} duration_ms=${Date.now() - startedAt} hash=${contentHash.slice(0, 12)}`,
      )
    }
    return {
      cityId: city.id,
      airportCode,
      success: true,
      inserted: inserted.inserted,
      issueTimeUtc,
      snapshotId: inserted.id,
      durationMs: Date.now() - startedAt,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[AVIATION-TAF-COLLECT] airport=${airportCode} duration_ms=${Date.now() - startedAt} error=${message}`)
    return { cityId: city.id, airportCode, success: false, durationMs: Date.now() - startedAt, error: message }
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

export async function collectAviationTafForecasts(options: { cityIds?: number[]; concurrency?: number } = {}) {
  aviationTafForecastRepository.ensureTables()
  const selectedCities = options.cityIds?.length ? cities.filter((city) => options.cityIds?.includes(city.id)) : cities
  const results = await mapWithConcurrency(selectedCities, options.concurrency ?? DEFAULT_CONCURRENCY, collectCity)
  checkpoint()
  return {
    collectedAtUtc: new Date().toISOString(), total: results.length,
    success: results.filter((result) => result.success).length,
    failed: results.filter((result) => !result.success).length,
    inserted: results.filter((result) => result.inserted).length,
    skipped: results.filter((result) => result.success && !result.inserted).length,
    results,
  }
}
