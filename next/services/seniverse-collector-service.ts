import crypto from 'crypto'

import getDatabase from '@/database/db'

type SeniverseHourlyResponse = {
  results?: Array<{
    location?: {
      id?: string
      name?: string
      country?: string
      path?: string
      timezone?: string
      timezone_offset?: string
    }
    hourly?: SeniverseHourlyRow[]
  }>
}

type SeniverseHourlyRow = {
  time?: string
  text?: string
  code?: string
  temperature?: string
  humidity?: string
  wind_direction?: string
  wind_speed?: string
}

export type SeniverseAirport = {
  city_key: string
  city_name: string
  name_en: string
  timezone: string
  latitude: number
  longitude: number
}

export interface SeniverseHourlyCollectResult {
  success: boolean
  city_key: string
  city_name: string
  rows?: number
  skipped?: boolean
  payload_hash?: string
  error?: string
}

function requireEnv(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

function toNumber(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function toUtcSqlite(value: string | undefined) {
  if (!value) return new Date().toISOString()
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString()
}

function formatInTimezone(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const hour = values.hour === '24' ? '00' : values.hour
  return `${values.year}-${values.month}-${values.day} ${hour}:${values.minute}:${values.second}`
}

function getLocalDateKey(date: Date, timezone: string) {
  return formatInTimezone(date, timezone).slice(0, 10).replace(/-/g, '')
}

function buildHourlyPayloadHash(hourly: SeniverseHourlyRow[]) {
  const normalized = hourly
    .map((row) => ({
      time: row.time ?? '',
      text: row.text ?? '',
      code: row.code ?? '',
      temperature: row.temperature ?? '',
      humidity: row.humidity ?? '',
      wind_direction: row.wind_direction ?? '',
      wind_speed: row.wind_speed ?? '',
    }))
    .sort((a, b) => a.time.localeCompare(b.time))

  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

export function ensureSeniverseHourlyForecastTable() {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS seniverse_hourly_forecasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      city_key TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'seniverse',
      forecast_hours TEXT NOT NULL DEFAULT '24h',
      request_time_utc TEXT NOT NULL,
      request_time_local TEXT,
      request_local_date_key TEXT,
      payload_hash TEXT NOT NULL,
      location_id TEXT,
      location_name TEXT,
      location_country TEXT,
      location_path TEXT,
      timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
      timezone_offset TEXT,
      fx_time_raw TEXT NOT NULL,
      fx_time_utc TEXT NOT NULL,
      fx_time_local TEXT NOT NULL,
      temp_c REAL,
      rh_pct REAL,
      weather_code TEXT,
      weather_text TEXT,
      wind_dir TEXT,
      wind_speed_kmh REAL,
      wind_speed_mps REAL,
      payload_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(city_key, forecast_hours, payload_hash, fx_time_utc)
    );

    CREATE INDEX IF NOT EXISTS idx_seniverse_hourly_city_fx
      ON seniverse_hourly_forecasts(city_key, fx_time_utc DESC);

    CREATE INDEX IF NOT EXISTS idx_seniverse_hourly_city_request
      ON seniverse_hourly_forecasts(city_key, request_time_utc DESC);

    CREATE INDEX IF NOT EXISTS idx_seniverse_hourly_city_hash
      ON seniverse_hourly_forecasts(city_key, forecast_hours, payload_hash);

    CREATE INDEX IF NOT EXISTS idx_seniverse_hourly_source_request
      ON seniverse_hourly_forecasts(source, request_time_utc DESC);
  `)

  const columns = new Set(
    (db.prepare(`PRAGMA table_info(seniverse_hourly_forecasts)`).all() as Array<{ name: string }>).map((column) => column.name),
  )
  if (!columns.has('request_local_date_key')) {
    db.exec(`
      ALTER TABLE seniverse_hourly_forecasts ADD COLUMN request_local_date_key TEXT;

      UPDATE seniverse_hourly_forecasts
      SET request_local_date_key = strftime('%Y%m%d', datetime(request_time_utc, '+8 hours'))
      WHERE request_local_date_key IS NULL;
    `)
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_seniverse_hourly_city_request_date
      ON seniverse_hourly_forecasts(city_key, forecast_hours, request_local_date_key, request_time_utc);
  `)
}

export function getSeniverseAirports() {
  const db = getDatabase()
  return db.prepare(`
    SELECT
      airport_code as city_key,
      name_cn as city_name,
      name_en,
      timezone,
      latitude,
      longitude
    FROM weather_cities
    WHERE country = '中国'
      AND is_active = 1
      AND airport_code IS NOT NULL
      AND latitude IS NOT NULL
      AND longitude IS NOT NULL
    ORDER BY sort_order, id
  `).all() as SeniverseAirport[]
}

export async function collectSeniverseHourly24h(
  city: SeniverseAirport,
  requestTime = new Date(),
): Promise<SeniverseHourlyCollectResult> {
  const startTime = Date.now()

  try {
    ensureSeniverseHourlyForecastTable()
    const apiKey = requireEnv('SENIVERSE_API_KEY')
    const url = new URL('https://api.seniverse.com/v3/weather/hourly.json')
    url.searchParams.set('key', apiKey)
    url.searchParams.set('location', `${city.latitude}:${city.longitude}`)
    url.searchParams.set('language', 'zh-Hans')
    url.searchParams.set('unit', 'c')
    url.searchParams.set('start', '0')
    url.searchParams.set('hours', '24')

    const response = await fetch(url.toString(), {
      headers: {
        Accept: 'application/json',
      },
    })
    const text = await response.text()
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`)
    }

    const payload = JSON.parse(text) as SeniverseHourlyResponse
    const result = payload.results?.[0]
    const hourly = result?.hourly ?? []
    if (!hourly.length) {
      throw new Error('API returned no hourly rows')
    }

    const payloadHash = buildHourlyPayloadHash(hourly)
    const db = getDatabase()
    const latest = db
      .prepare(
        `
          SELECT payload_hash
          FROM seniverse_hourly_forecasts
          WHERE city_key = ?
            AND forecast_hours = '24h'
          ORDER BY request_time_utc DESC
          LIMIT 1
        `,
      )
      .get(city.city_key) as { payload_hash: string } | undefined

    if (latest?.payload_hash === payloadHash) {
      const duration = Date.now() - startTime
      console.log(`[SENIVERSE-24H] ${city.city_key} 跳过: payload_hash 未变化 (${duration}ms)`)
      return {
        success: true,
        city_key: city.city_key,
        city_name: city.city_name,
        rows: 0,
        skipped: true,
        payload_hash: payloadHash,
      }
    }

    const requestTimeUtc = requestTime.toISOString()
    const timezone = result?.location?.timezone || city.timezone || 'Asia/Shanghai'
    const requestTimeLocal = formatInTimezone(requestTime, timezone)
    const requestLocalDateKey = getLocalDateKey(requestTime, timezone)
    const insert = db.prepare(`
      INSERT OR IGNORE INTO seniverse_hourly_forecasts (
        city_key, source, forecast_hours,
        request_time_utc, request_time_local, request_local_date_key, payload_hash,
        location_id, location_name, location_country, location_path,
        timezone, timezone_offset,
        fx_time_raw, fx_time_utc, fx_time_local,
        temp_c, rh_pct, weather_code, weather_text,
        wind_dir, wind_speed_kmh, wind_speed_mps,
        payload_json
      )
      VALUES (?, 'seniverse', '24h', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    let inserted = 0
    const insertRows = db.transaction(() => {
      for (const row of hourly) {
        if (!row.time) continue
        const fxTimeUtc = toUtcSqlite(row.time)
        const fxDate = new Date(fxTimeUtc)
        const windSpeedKmh = toNumber(row.wind_speed)
        const insertResult = insert.run(
          city.city_key,
          requestTimeUtc,
          requestTimeLocal,
          requestLocalDateKey,
          payloadHash,
          result?.location?.id ?? null,
          result?.location?.name ?? city.city_name,
          result?.location?.country ?? null,
          result?.location?.path ?? null,
          timezone,
          result?.location?.timezone_offset ?? null,
          row.time,
          fxTimeUtc,
          formatInTimezone(fxDate, timezone),
          toNumber(row.temperature),
          toNumber(row.humidity),
          row.code ?? null,
          row.text ?? null,
          row.wind_direction ?? null,
          windSpeedKmh,
          windSpeedKmh === null ? null : Number((windSpeedKmh / 3.6).toFixed(2)),
          JSON.stringify(row),
        )
        inserted += Number(insertResult.changes)
      }
    })
    insertRows()

    const duration = Date.now() - startTime
    console.log(`[SENIVERSE-24H] ${city.city_key} 完成: rows=${inserted}/${hourly.length} hash=${payloadHash.slice(0, 8)} (${duration}ms)`)

    return {
      success: true,
      city_key: city.city_key,
      city_name: city.city_name,
      rows: inserted,
      payload_hash: payloadHash,
    }
  } catch (error) {
    const duration = Date.now() - startTime
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[SENIVERSE-24H] ${city.city_key} 失败 (${duration}ms): ${message}`)

    return {
      success: false,
      city_key: city.city_key,
      city_name: city.city_name,
      error: message,
    }
  }
}

export async function collectSeniverseHourly24hBatch(
  cities: SeniverseAirport[],
  requestTime = new Date(),
) {
  let success = 0
  let error = 0
  let rows = 0
  let skipped = 0

  for (const city of cities) {
    const result = await collectSeniverseHourly24h(city, requestTime)
    if (result.success) {
      success += 1
      rows += result.rows ?? 0
      if (result.skipped) skipped += 1
    } else {
      error += 1
    }
  }

  return {
    total: cities.length,
    success,
    error,
    rows,
    skipped,
  }
}
