import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { aviationTafForecastRepository } from '@/database/repositories/aviation-taf-forecast-repository'
import { learnTafIssueMinutes, tafPollIntervalMs } from '@/services/aviation-taf-polling-schedule'

export const dynamic = 'force-dynamic'

const AVIATION_TAF_URL = 'https://aviationweather.gov/api/data/taf'
const AVIATION_TAF_TIMEOUT_MS = 8_000
const AVIATION_TAF_RETRIES = 1
const TAF_STALE_TTL_MS = 60 * 60_000

type AviationTafRecord = {
  issueTime?: string
  validTimeFrom?: number
  validTimeTo?: number
  rawTAF?: string
}

type TafRow = {
  issue_at_utc: string
  issue_at_local: string
  valid_from_local: string | null
  valid_to_local: string | null
  raw_text: string
}

type TafCacheEntry = {
  fetchedAt: number
  rows: TafRow[]
}

const globalForTaf = globalThis as typeof globalThis & {
  __aviationTafCache?: Map<string, TafCacheEntry>
}

const aviationTafCache = globalForTaf.__aviationTafCache ?? new Map<string, TafCacheEntry>()
globalForTaf.__aviationTafCache = aviationTafCache

function toLocalTimestamp(value: string | number | undefined, timezone: string) {
  if (value == null) return null
  const date = new Date(typeof value === 'number' ? value * 1000 : value)
  if (Number.isNaN(date.getTime())) return null

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]))
  const hour = Number(parts.hour) === 24 ? '00' : parts.hour

  return {
    utc: date.toISOString(),
    local: `${parts.year}-${parts.month}-${parts.day} ${hour}:${parts.minute}`,
  }
}

function getCachedTafRows(cacheKey: string, maxAgeMs: number) {
  const cached = aviationTafCache.get(cacheKey)
  return cached && Date.now() - cached.fetchedAt <= maxAgeMs ? cached : null
}

async function fetchAviationTaf(airportCode: string) {
  let lastError: unknown = null
  const url = `${AVIATION_TAF_URL}?ids=${airportCode}&format=json`

  for (let attempt = 0; attempt <= AVIATION_TAF_RETRIES; attempt += 1) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), AVIATION_TAF_TIMEOUT_MS)
    try {
      const response = await fetch(url, {
        cache: 'no-store',
        headers: { 'User-Agent': 'Polylite-WeatherAnalysis/1.0' },
        signal: controller.signal,
      })
      if (response.status === 204) return []
      if (!response.ok) throw new Error(`AviationWeather returned ${response.status}`)
      return (await response.json()) as AviationTafRecord[]
    } catch (error) {
      lastError = error
      if (attempt < AVIATION_TAF_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)))
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

export async function GET(request: Request) {
  let cacheKey: string | null = null
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))
    const city = cities.find((entry) => entry.id === cityId)
    if (!city?.airportCode) {
      return NextResponse.json({ success: false, error: '未找到城市或机场代码' }, { status: 400 })
    }

    cacheKey = `${city.airportCode}:${city.timezone}`
    const now = new Date()
    const learnedIssueMinutes = learnTafIssueMinutes(
      aviationTafForecastRepository.getRecentForCity(city.id, 200).map((row) => ({
        issueTimeUtc: row.issue_time_utc,
        reportType: row.report_type,
      })),
      now,
    )
    const freshCached = getCachedTafRows(cacheKey, tafPollIntervalMs(city, now, learnedIssueMinutes))
    if (freshCached) {
      return NextResponse.json({ success: true, cityId: city.id, airportCode: city.airportCode, rows: freshCached.rows, cached: true })
    }

    const payload = await fetchAviationTaf(city.airportCode)
    const rows = payload
      .map((record) => {
        const issueTime = toLocalTimestamp(record.issueTime, city.timezone)
        if (!issueTime || !record.rawTAF) return null
        return {
          issue_at_utc: issueTime.utc,
          issue_at_local: issueTime.local,
          valid_from_local: toLocalTimestamp(record.validTimeFrom, city.timezone)?.local ?? null,
          valid_to_local: toLocalTimestamp(record.validTimeTo, city.timezone)?.local ?? null,
          raw_text: record.rawTAF,
        }
      })
      .filter((row): row is TafRow => row != null)
      .sort((left, right) => right.issue_at_utc.localeCompare(left.issue_at_utc))

    aviationTafCache.set(cacheKey, { fetchedAt: Date.now(), rows })
    return NextResponse.json({ success: true, cityId: city.id, airportCode: city.airportCode, rows })
  } catch (error) {
    const staleCached = cacheKey ? getCachedTafRows(cacheKey, TAF_STALE_TTL_MS) : null
    if (staleCached) {
      console.warn('[weather-analysis][taf] upstream failed, serving stale cache', error instanceof Error ? error.message : String(error))
      return NextResponse.json({
        success: true,
        rows: staleCached.rows,
        cached: true,
        stale: true,
        warning: error instanceof Error ? error.message : 'AviationWeather unavailable',
      })
    }

    console.warn('[weather-analysis][taf] upstream failed', error instanceof Error ? error.message : String(error))
    return NextResponse.json(
      { success: false, error: '无法获取机场 TAF 报文', detail: error instanceof Error ? error.message : 'Unknown error' },
      { status: 502 },
    )
  }
}
