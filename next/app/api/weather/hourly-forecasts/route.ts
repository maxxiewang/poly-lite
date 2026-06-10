import { NextRequest, NextResponse } from 'next/server'
import getDatabase from '@/database/db'
import { ensureQWeatherHourlyForecastTable } from '@/services/qweather-collector-service'
import { ensureSeniverseHourlyForecastTable } from '@/services/seniverse-collector-service'

export const dynamic = 'force-dynamic'

type QWeatherHourlyForecastRow = {
  id: number
  city_key: string
  source?: string
  request_time_utc: string
  update_time_raw: string | null
  update_time_utc: string | null
  payload_hash?: string | null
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

function toLocalDateKey(localDate: string) {
  return localDate.replace(/-/g, '')
}

function getChinaDayUtcRange(localDate: string) {
  const start = new Date(`${localDate}T00:00:00+08:00`)
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return {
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

function hasTable(db: ReturnType<typeof getDatabase>, tableName: string) {
  const row = db
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`)
    .get(tableName) as { 1: number } | undefined
  return Boolean(row)
}

function mapHourlyRow(row: QWeatherHourlyForecastRow) {
  return {
    id: row.id,
    source: row.source ?? 'qweather',
    cityKey: row.city_key,
    requestTimeUtc: row.request_time_utc,
    updateTimeRaw: row.update_time_raw,
    updateTimeUtc: row.update_time_utc,
    payloadHash: row.payload_hash ?? null,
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
  }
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
    ensureQWeatherHourlyForecastTable()
    ensureSeniverseHourlyForecastTable()
    const dayRange = getChinaDayUtcRange(localDate)
    const localDateKey = toLocalDateKey(localDate)
    console.log('[weather:hourly-forecasts] request', {
      cityKey,
      localDate,
      utcStart: dayRange.utcStart,
      utcEnd: dayRange.utcEnd,
    })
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
            AND version_local_date_key = ?
          ORDER BY COALESCE(update_time_utc, request_time_utc) ASC, fx_time_utc ASC, id ASC
        `,
      )
      .all(cityKey, localDateKey) as QWeatherHourlyForecastRow[]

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
      rows: batchRows.map(mapHourlyRow),
    }))

    let seniverseBatches: Array<{
      requestTimeUtc: string
      requestTimeMs: number | null
      updateTimeRaw: string | null
      updateTimeUtc: string | null
      payloadHash: string | null
      rows: Array<Record<string, unknown>>
    }> = []

    if (hasTable(db, 'seniverse_hourly_forecasts')) {
      const seniverseRows = db
        .prepare(
          `
            SELECT
              id, city_key, source, request_time_utc,
              NULL AS update_time_raw,
              request_time_utc AS update_time_utc,
              payload_hash,
              fx_time_raw, fx_time_utc, fx_time_local,
              temp_c,
              NULL AS dewpoint_c,
              rh_pct,
              NULL AS pressure_hpa,
              NULL AS precip_mm,
              NULL AS pop_pct,
              NULL AS cloud_pct,
              weather_code, weather_text,
              NULL AS wind_dir_deg,
              wind_dir,
              NULL AS wind_scale,
              wind_speed_kmh, wind_speed_mps,
              created_at
            FROM seniverse_hourly_forecasts
            WHERE city_key = ?
              AND forecast_hours = '24h'
              AND request_local_date_key = ?
            ORDER BY request_time_utc ASC, fx_time_utc ASC, id ASC
          `,
        )
        .all(cityKey, localDateKey) as QWeatherHourlyForecastRow[]

      const seniverseBatchMap = new Map<string, QWeatherHourlyForecastRow[]>()
      for (const row of seniverseRows) {
        const versionKey = row.payload_hash || row.request_time_utc
        const existing = seniverseBatchMap.get(versionKey) ?? []
        existing.push(row)
        seniverseBatchMap.set(versionKey, existing)
      }

      seniverseBatches = Array.from(seniverseBatchMap.entries()).map(([versionKey, batchRows]) => ({
        requestTimeUtc: batchRows[0]?.request_time_utc ?? versionKey,
        requestTimeMs: parseSqliteDateMs(batchRows[0]?.request_time_utc ?? versionKey),
        updateTimeRaw: null,
        updateTimeUtc: batchRows[0]?.request_time_utc ?? versionKey,
        payloadHash: batchRows[0]?.payload_hash ?? versionKey,
        rows: batchRows.map(mapHourlyRow),
      }))
    }

    console.log('[weather:hourly-forecasts] result', {
      cityKey,
      localDate,
      qweatherRows: rows.length,
      qweatherBatches: batches.length,
      seniverseRows: seniverseBatches.reduce((sum, batch) => sum + batch.rows.length, 0),
      seniverseBatches: seniverseBatches.length,
      firstQweatherUpdateTimeUtc: batches[0]?.updateTimeUtc ?? null,
      lastQweatherUpdateTimeUtc: batches[batches.length - 1]?.updateTimeUtc ?? null,
    })

    return NextResponse.json({
      success: true,
      city,
      localDate,
      batches,
      seniverseBatches,
      count: rows.length,
      batchCount: batches.length,
      seniverseCount: seniverseBatches.reduce((sum, batch) => sum + batch.rows.length, 0),
      seniverseBatchCount: seniverseBatches.length,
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
