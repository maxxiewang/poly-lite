import { NextRequest, NextResponse } from 'next/server'
import getDatabase from '@/database/db'

export const dynamic = 'force-dynamic'

type QWeatherHourlyForecastRow = {
  id: number
  city_key: string
  request_time_utc: string
  update_time_raw: string | null
  update_time_utc: string | null
  fx_time_raw: string
  fx_time_utc: string
  fx_time_local: string
  temp_c: number | null
  dewpoint_c: number | null
  rh_pct: number | null
  pressure_hpa: number | null
  precip_mm: number | null
  pop_pct: number | null
  cloud_pct: number | null
  weather_code: string | null
  weather_text: string | null
  wind_dir_deg: number | null
  wind_dir: string | null
  wind_scale: string | null
  wind_speed_kmh: number | null
  wind_speed_mps: number | null
  created_at: string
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
    const localDate = parseLocalDate(request.nextUrl.searchParams.get('date'))

    if (!cityKey) {
      return NextResponse.json({ success: false, error: 'cityKey is required' }, { status: 400 })
    }

    if (!localDate) {
      return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })
    }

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
            id, city_key, request_time_utc, update_time_raw, update_time_utc,
            fx_time_raw, fx_time_utc, fx_time_local,
            temp_c, dewpoint_c, rh_pct, pressure_hpa,
            precip_mm, pop_pct, cloud_pct,
            weather_code, weather_text,
            wind_dir_deg, wind_dir, wind_scale, wind_speed_kmh, wind_speed_mps,
            created_at
          FROM qweather_hourly_forecasts
          WHERE UPPER(city_key) = ?
            AND forecast_hours = '24h'
            AND date(datetime(COALESCE(update_time_utc, request_time_utc)), '+8 hours') = ?
          ORDER BY COALESCE(update_time_utc, request_time_utc) ASC, fx_time_utc ASC, id ASC
        `,
      )
      .all(cityKey, localDate) as QWeatherHourlyForecastRow[]

    const batchMap = new Map<string, QWeatherHourlyForecastRow[]>()
    for (const row of rows) {
      const versionKey = row.update_time_utc || row.request_time_utc
      const existing = batchMap.get(versionKey) ?? []
      existing.push(row)
      batchMap.set(versionKey, existing)
    }

    const batches = Array.from(batchMap.entries()).map(([versionTimeUtc, batchRows]) => ({
      requestTimeUtc: batchRows[0]?.request_time_utc ?? versionTimeUtc,
      requestTimeMs: parseSqliteDateMs(batchRows[0]?.request_time_utc ?? versionTimeUtc),
      updateTimeRaw: batchRows[0]?.update_time_raw ?? null,
      updateTimeUtc: batchRows[0]?.update_time_utc ?? versionTimeUtc,
      rows: batchRows.map((row) => ({
        id: row.id,
        cityKey: row.city_key,
        requestTimeUtc: row.request_time_utc,
        updateTimeRaw: row.update_time_raw,
        updateTimeUtc: row.update_time_utc,
        fxTimeRaw: row.fx_time_raw,
        fxTimeUtc: row.fx_time_utc,
        fxTimeLocal: row.fx_time_local,
        fxTimeMs: parseSqliteDateMs(row.fx_time_utc),
        tempC: row.temp_c,
        dewpointC: row.dewpoint_c,
        rhPct: row.rh_pct,
        pressureHpa: row.pressure_hpa,
        precipMm: row.precip_mm,
        popPct: row.pop_pct,
        cloudPct: row.cloud_pct,
        weatherCode: row.weather_code,
        weatherText: row.weather_text,
        windDirDeg: row.wind_dir_deg,
        windDir: row.wind_dir,
        windScale: row.wind_scale,
        windSpeedKmh: row.wind_speed_kmh,
        windSpeedMps: row.wind_speed_mps,
        createdAt: row.created_at,
      })),
    }))

    return NextResponse.json({
      success: true,
      city,
      localDate,
      batches,
      count: rows.length,
      batchCount: batches.length,
    })
  } catch (error) {
    console.error('[weather:hourly-forecasts] API request failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to get QWeather hourly forecasts',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
