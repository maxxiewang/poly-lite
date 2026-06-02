import { NextRequest, NextResponse } from 'next/server'
import getDatabase from '@/database/db'
import { weatherObservationRepository } from '@/database/repositories/weather-observation-repository'

export const dynamic = 'force-dynamic'

type WeatherObservationRow = {
  id: number
  city_key: string
  source: string
  temp_c: number | null
  rh_pct: number | null
  pressure_hpa: number | null
  weather_code: string | null
  weather_text: string | null
  wind_desc: string | null
  wind_speed_desc: string | null
  payload_json: string | null
  source_time_raw: string | null
  observed_at_utc: string | null
  observed_at_local: string | null
  created_at: string
}

function clampLimit(value: string | null) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return 24
  return Math.min(Math.max(Math.trunc(parsed), 1), 500)
}

function getChinaLocalDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function parseLocalDate(value: string | null) {
  if (!value) return getChinaLocalDate()
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
}

function parseSqliteDateMs(value: string | null) {
  if (!value) return null
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

export async function GET(request: NextRequest) {
  try {
    const cityKey = request.nextUrl.searchParams.get('cityKey')?.trim().toUpperCase()
    const source = request.nextUrl.searchParams.get('source')?.trim().toLowerCase()
    const limit = clampLimit(request.nextUrl.searchParams.get('limit'))
    const localDate = parseLocalDate(request.nextUrl.searchParams.get('date'))

    if (!cityKey) {
      return NextResponse.json({ success: false, error: 'cityKey is required' }, { status: 400 })
    }

    if (!localDate) {
      return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })
    }

    weatherObservationRepository.ensureTables()
    const db = getDatabase()
    const city = db
      .prepare(
        `
          SELECT airport_code, name_cn, name_en, country
          FROM weather_cities
          WHERE UPPER(airport_code) = ?
            AND is_active = 1
          LIMIT 1
        `,
      )
      .get(cityKey) as { airport_code: string; name_cn: string; name_en: string; country: string } | undefined

    if (!city) {
      return NextResponse.json({ success: false, error: 'City not found' }, { status: 404 })
    }

    const rows = db
      .prepare(
        `
          SELECT
            id, city_key, source, temp_c, rh_pct, pressure_hpa,
            weather_code, weather_text, wind_desc, wind_speed_desc,
            payload_json, source_time_raw, observed_at_utc, observed_at_local, created_at
          FROM weather_observations
          WHERE UPPER(city_key) = ?
            AND (? IS NULL OR source = ?)
            AND date(COALESCE(observed_at_local, datetime(created_at, '+8 hours'))) = ?
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `,
      )
      .all(cityKey, source || null, source || null, localDate, limit) as WeatherObservationRow[]

    return NextResponse.json({
      success: true,
      city,
      localDate,
      data: rows.map((row) => ({
        id: row.id,
        cityKey: row.city_key,
        source: row.source,
        tempC: row.temp_c,
        rhPct: row.rh_pct,
        pressureHpa: row.pressure_hpa,
        weatherCode: row.weather_code,
        weatherText: row.weather_text,
        windDesc: row.wind_desc,
        windSpeedDesc: row.wind_speed_desc,
        sourceTimeRaw: row.source_time_raw,
        observedAtUtc: row.observed_at_utc,
        observedAtLocal: row.observed_at_local,
        observedAtMs: parseSqliteDateMs(row.observed_at_utc),
        createdAt: row.created_at,
        createdAtMs: parseSqliteDateMs(row.created_at),
      })),
      count: rows.length,
    })
  } catch (error) {
    console.error('[weather:observations] API request failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to get weather observations',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
