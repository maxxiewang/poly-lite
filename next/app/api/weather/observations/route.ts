import { NextRequest, NextResponse } from 'next/server'
import getDatabase from '@/database/db'
import { weatherObservationRepository } from '@/database/repositories/weather-observation-repository'

export const dynamic = 'force-dynamic'

type WeatherObservationRow = {
  id: number
  city_key: string
  source: string
  temp_c: number | null
  dewpoint_c: number | null
  spread_c: number | null
  real_temp_c: number | null
  rh_pct: number | null
  pressure_hpa: number | null
  wind_dir_deg: number | null
  wind_speed_mps: number | null
  cloud_cover_pct: number | null
  precip_1h_mm: number | null
  visibility_m: number | null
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

function formatChinaDate(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function getChinaDayRange(localDate: string) {
  const start = new Date(`${localDate}T00:00:00+08:00`)
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return {
    localStart: `${localDate} 00:00:00`,
    localEnd: `${formatChinaDate(end)} 00:00:00`,
    utcStart: start.toISOString().slice(0, 19).replace('T', ' '),
    utcEnd: end.toISOString().slice(0, 19).replace('T', ' '),
  }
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
    const includeHourlyForecast = request.nextUrl.searchParams.get('includeHourlyForecast') === '1'

    if (!cityKey) {
      return NextResponse.json({ success: false, error: 'cityKey is required' }, { status: 400 })
    }

    if (!localDate) {
      return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })
    }

    weatherObservationRepository.ensureTables()
    const db = getDatabase()
    const dayRange = getChinaDayRange(localDate)
    const city = db
      .prepare(
        `
          SELECT airport_code, name_cn, name_en, country
          FROM weather_cities
          WHERE airport_code = ?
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
            id, city_key, source,
            temp_c, dewpoint_c, spread_c, real_temp_c, rh_pct,
            pressure_hpa, wind_dir_deg, wind_speed_mps,
            cloud_cover_pct, precip_1h_mm, visibility_m,
            weather_code, weather_text, wind_desc, wind_speed_desc,
            payload_json, source_time_raw, observed_at_utc, observed_at_local, created_at
          FROM weather_observations
          WHERE city_key = ?
            AND (? IS NULL OR source = ?)
            AND (
              (observed_at_utc IS NOT NULL AND observed_at_utc >= ? AND observed_at_utc < ?)
              OR (observed_at_utc IS NULL AND observed_at_local IS NOT NULL AND observed_at_local >= ? AND observed_at_local < ?)
              OR (observed_at_utc IS NULL AND observed_at_local IS NULL AND created_at >= ? AND created_at < ?)
            )
          ORDER BY created_at DESC, id DESC
          LIMIT ?
        `,
      )
      .all(
        cityKey,
        source || null,
        source || null,
        dayRange.utcStart,
        dayRange.utcEnd,
        dayRange.localStart,
        dayRange.localEnd,
        dayRange.utcStart,
        dayRange.utcEnd,
        limit,
      ) as WeatherObservationRow[]

    let hourlyForecast: {
      requestTimeUtc: string
      updateTimeRaw: string | null
      updateTimeUtc: string | null
      rows: Array<Record<string, unknown>>
    } | null = null

    if (includeHourlyForecast) {
      const latest = db
        .prepare(
          `
            SELECT
              COALESCE(update_time_utc, request_time_utc) AS version_time_utc,
              request_time_utc,
              update_time_utc
            FROM qweather_hourly_forecasts
            WHERE city_key = ?
              AND forecast_hours = '24h'
              AND fx_time_utc >= ?
              AND fx_time_utc < ?
            ORDER BY COALESCE(update_time_utc, request_time_utc) DESC, request_time_utc DESC
            LIMIT 1
          `,
        )
        .get(cityKey, dayRange.utcStart, dayRange.utcEnd) as { version_time_utc: string | null; request_time_utc: string | null; update_time_utc: string | null } | undefined

      if (latest?.version_time_utc) {
        const forecastRows = db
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
              WHERE city_key = ?
                AND forecast_hours = '24h'
                AND COALESCE(update_time_utc, request_time_utc) = ?
              ORDER BY fx_time_utc ASC, id ASC
            `,
          )
          .all(cityKey, latest.version_time_utc) as QWeatherHourlyForecastRow[]

        hourlyForecast = {
          requestTimeUtc: forecastRows[0]?.request_time_utc ?? latest.request_time_utc ?? latest.version_time_utc,
          updateTimeRaw: forecastRows[0]?.update_time_raw ?? null,
          updateTimeUtc: forecastRows[0]?.update_time_utc ?? latest.update_time_utc ?? latest.version_time_utc,
          rows: forecastRows.map((row) => ({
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
        }
      }
    }

    return NextResponse.json({
      success: true,
      city,
      localDate,
      data: rows.map((row) => ({
        id: row.id,
        cityKey: row.city_key,
        source: row.source,
        tempC: row.temp_c,
        dewpointC: row.dewpoint_c,
        spreadC: row.spread_c,
        realTempC: row.real_temp_c,
        rhPct: row.rh_pct,
        pressureHpa: row.pressure_hpa,
        windDirDeg: row.wind_dir_deg,
        windSpeedMps: row.wind_speed_mps,
        cloudCoverPct: row.cloud_cover_pct,
        precip1hMm: row.precip_1h_mm,
        visibilityM: row.visibility_m,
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
      hourlyForecast,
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
