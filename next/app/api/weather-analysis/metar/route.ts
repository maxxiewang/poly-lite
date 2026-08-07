import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'

export const dynamic = 'force-dynamic'

const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'
const AVIATION_METAR_TIMEOUT_MS = 8_000
const AVIATION_METAR_RETRIES = 1
const METAR_CACHE_TTL_MS = 60_000
const METAR_STALE_TTL_MS = 20 * 60_000
const SKYVIEWER_ZSJN_CACHE_TTL_MS = 30 * 60_000
const SKYVIEWER_ZSJN_STALE_TTL_MS = 2 * 60 * 60_000
const SKYVIEWER_STANDARD_METAR_URL = 'https://standard.data-api.skyviewor.host/v1/metar/observation'
const SKYVIEWER_FALLBACK_STATION = 'ZSJN'

type AviationMetarRecord = {
  reportTime?: string
  rawOb?: string
}

type SkyviewerMetarResponse = {
  code?: number
  message?: string
  data?: {
    records?: Array<{
      observation_time?: string
      raw_metar?: string
    }>
  }
}

type MetarRow = {
  observed_at_utc: string
  observed_at_local: string
  temp_c: number | null
  dewpoint_c: number | null
  spread_c: number | null
  raw_text: string
}

type MetarCacheEntry = {
  fetchedAt: number
  rows: MetarRow[]
}

const globalForMetar = globalThis as typeof globalThis & {
  __aviationMetarCache?: Map<string, MetarCacheEntry>
}

const aviationMetarCache = globalForMetar.__aviationMetarCache ?? new Map<string, MetarCacheEntry>()
globalForMetar.__aviationMetarCache = aviationMetarCache

function parseSignedMetarNumber(token: string) {
  if (!token) return null
  const normalized = token.startsWith('M') ? `-${token.slice(1)}` : token
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

function parseMetarTemperaturePair(rawText: string) {
  const match = rawText.match(/\s(M?\d{2})\/(M?\d{2})\s/)
  if (!match) {
    return {
      temp_c: null,
      dewpoint_c: null,
      spread_c: null,
    }
  }

  const tempC = parseSignedMetarNumber(match[1])
  const dewpointC = parseSignedMetarNumber(match[2])

  return {
    temp_c: tempC,
    dewpoint_c: dewpointC,
    spread_c:
      tempC !== null && dewpointC !== null && Number.isFinite(tempC - dewpointC)
        ? Number((tempC - dewpointC).toFixed(1))
        : null,
  }
}

function getLocalDateParts(date: Date, timezone: string) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = formatter.formatToParts(date)
  const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return {
    year: lookup.year,
    month: lookup.month,
    day: lookup.day,
    hour: Number(lookup.hour),
    minute: Number(lookup.minute),
  }
}

function toLocalTimestamp(utcString: string, timezone: string) {
  const date = new Date(utcString)
  if (Number.isNaN(date.getTime())) return null

  const parts = getLocalDateParts(date, timezone)
  const normalizedHour = parts.hour === 24 ? 0 : parts.hour
  return {
    observed_at_utc: date.toISOString(),
    observed_at_local: `${parts.year}-${parts.month}-${parts.day} ${String(normalizedHour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`,
    localDateKey: `${parts.year}-${parts.month}-${parts.day}`,
    localHour: normalizedHour,
  }
}

function getCachedMetarRows(cacheKey: string, maxAgeMs: number) {
  const cached = aviationMetarCache.get(cacheKey)
  if (!cached) return null
  return Date.now() - cached.fetchedAt <= maxAgeMs ? cached : null
}

async function fetchAviationMetar(airportCode: string) {
  let lastError: unknown = null
  const url = `${AVIATION_METAR_URL}?ids=${airportCode}&format=json&hours=24`

  for (let attempt = 0; attempt <= AVIATION_METAR_RETRIES; attempt += 1) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), AVIATION_METAR_TIMEOUT_MS)
    try {
      const response = await fetch(url, {
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!response.ok) {
        throw new Error(`AviationWeather returned ${response.status}`)
      }
      return (await response.json()) as AviationMetarRecord[]
    } catch (error) {
      lastError = error
      if (attempt < AVIATION_METAR_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)))
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

/**
 * ZSJN is not currently published by AviationWeather. Skyviewer is a paid,
 * China-only fallback and must never be used for any other airport.
 */
async function fetchSkyviewerJinanMetar() {
  const apiKey = process.env.SKYVIEWER_API_KEY?.trim()
  if (!apiKey) throw new Error('ZSJN Skyviewer fallback is not configured')
  const endAt = new Date()
  const startAt = new Date(endAt.getTime() - 26 * 60 * 60_000)
  const url = new URL(SKYVIEWER_STANDARD_METAR_URL)
  url.searchParams.set('stations', SKYVIEWER_FALLBACK_STATION)
  url.searchParams.set('start_time', startAt.toISOString())
  url.searchParams.set('end_time', endAt.toISOString())
  url.searchParams.set('elements', 'all')
  url.searchParams.set('include_speci', 'true')

  const response = await fetch(url, {
    cache: 'no-store',
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  })
  const payload = await response.json() as SkyviewerMetarResponse
  if (!response.ok || payload.code !== 0) {
    throw new Error(`Skyviewer ZSJN METAR request failed: ${payload.message || `HTTP ${response.status}`}`)
  }
  return (payload.data?.records ?? []).map((record) => ({
    reportTime: record.observation_time,
    rawOb: record.raw_metar,
  }))
}

export async function GET(request: Request) {
  let cacheKey: string | null = null
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))
    const city = cities.find((entry) => entry.id === cityId)

    if (!city?.airportCode) {
      return NextResponse.json(
        {
          success: false,
          error: '未找到城市或机场代码',
        },
        { status: 400 },
      )
    }

    cacheKey = `${city.airportCode}:${city.timezone}`
    const freshCached = getCachedMetarRows(
      cacheKey,
      city.airportCode === SKYVIEWER_FALLBACK_STATION ? SKYVIEWER_ZSJN_CACHE_TTL_MS : METAR_CACHE_TTL_MS,
    )
    if (freshCached) {
      return NextResponse.json({
        success: true,
        cityId: city.id,
        cityName: city.nameEn,
        airportCode: city.airportCode,
        rows: freshCached.rows,
        cached: true,
      })
    }

    let payload: AviationMetarRecord[]
    let usedSkyviewerFallback = false
    try {
      payload = await fetchAviationMetar(city.airportCode)
    } catch (error) {
      if (city.airportCode !== SKYVIEWER_FALLBACK_STATION) throw error
      console.warn('[weather-analysis][metar] AviationWeather ZSJN unavailable; using Skyviewer fallback', error)
      payload = await fetchSkyviewerJinanMetar()
      usedSkyviewerFallback = true
    }
    if (city.airportCode === SKYVIEWER_FALLBACK_STATION && !payload.length) {
      payload = await fetchSkyviewerJinanMetar()
      usedSkyviewerFallback = true
    }
    const nowParts = getLocalDateParts(new Date(), city.timezone)
    const todayKey = `${nowParts.year}-${nowParts.month}-${nowParts.day}`

    const rows = payload
      .map((record) => {
        const time = toLocalTimestamp(String(record.reportTime || ''), city.timezone)
        if (!time || !record.rawOb) return null
        const metrics = parseMetarTemperaturePair(record.rawOb)
        return {
          ...time,
          ...metrics,
          raw_text: record.rawOb,
        }
      })
      .filter((row): row is NonNullable<typeof row> => Boolean(row))
      .filter((row) => row.localDateKey === todayKey && row.localHour >= 5)
      .sort((left, right) => right.observed_at_utc.localeCompare(left.observed_at_utc))
      .map(({ localDateKey, localHour, ...row }) => row)

    aviationMetarCache.set(cacheKey, {
      fetchedAt: Date.now(),
      rows,
    })

    return NextResponse.json({
      success: true,
      cityId: city.id,
      cityName: city.nameEn,
      airportCode: city.airportCode,
      rows,
      source: usedSkyviewerFallback ? 'skyviewer' : 'aviationweather',
    })
  } catch (error) {
    const isZsjn = cacheKey?.startsWith(`${SKYVIEWER_FALLBACK_STATION}:`) ?? false
    const staleCached = cacheKey
      ? getCachedMetarRows(cacheKey, isZsjn ? SKYVIEWER_ZSJN_STALE_TTL_MS : METAR_STALE_TTL_MS)
      : null
    if (staleCached) {
      console.warn('[weather-analysis][metar] upstream failed, serving stale cache', error instanceof Error ? error.message : String(error))
      return NextResponse.json({
        success: true,
        rows: staleCached.rows,
        cached: true,
        stale: true,
        warning: error instanceof Error ? error.message : 'AviationWeather unavailable',
      })
    }

    console.warn('[weather-analysis][metar] upstream failed', error instanceof Error ? error.message : String(error))
    return NextResponse.json(
      {
        success: false,
        error: '无法获取机场 METAR 报文',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 502 },
    )
  }
}
