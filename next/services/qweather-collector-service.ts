import crypto from 'crypto'
import fs from 'fs'

import getDatabase from '@/database/db'
import { weatherObservationRepository } from '@/database/repositories/weather-observation-repository'

const TOKEN_TTL_SECONDS = 3600
const TOKEN_REFRESH_MARGIN_SECONDS = 60

type QWeatherJwtCache = {
  token: string
  exp: number
  privateKeyPath: string
  keyId: string
  projectId: string
}

let jwtCache: QWeatherJwtCache | null = null
let qweatherConfigLogged = false

type QWeatherNowResponse = {
  code: string
  updateTime?: string
  fxLink?: string
  now?: {
    obsTime?: string
    temp?: string
    feelsLike?: string
    icon?: string
    text?: string
    wind360?: string
    windDir?: string
    windScale?: string
    windSpeed?: string
    humidity?: string
    precip?: string
    pressure?: string
    vis?: string
    cloud?: string
    dew?: string
  }
  refer?: Record<string, unknown>
}

type QWeatherHourlyForecastResponse = {
  code: string
  updateTime?: string
  fxLink?: string
  hourly?: Array<{
    fxTime?: string
    temp?: string
    icon?: string
    text?: string
    wind360?: string
    windDir?: string
    windScale?: string
    windSpeed?: string
    humidity?: string
    pop?: string
    precip?: string
    pressure?: string
    cloud?: string
    dew?: string
  }>
  refer?: Record<string, unknown>
}

export interface QWeatherCollectResult {
  success: boolean
  city_key: string
  city_name: string
  error?: string
}

export interface QWeatherHourlyCollectResult extends QWeatherCollectResult {
  rows?: number
}

function requireEnv(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

function maskValue(value: string, visible = 4) {
  if (!value) return ''
  if (value.length <= visible * 2) return `${value.slice(0, 1)}***`
  return `${value.slice(0, visible)}...${value.slice(-visible)}`
}

function getPublicUrlForLog(url: URL) {
  const copy = new URL(url.toString())
  copy.searchParams.delete('key')
  return copy.toString()
}

function base64urlJson(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function getQWeatherJwt() {
  const apiHost = requireEnv('QWEATHER_API_HOST')
  const projectId = requireEnv('QWEATHER_PROJECT_ID')
  const keyId = requireEnv('QWEATHER_KEY_ID')
  const privateKeyPath = requireEnv('QWEATHER_PRIVATE_KEY_PATH')
  const now = Math.floor(Date.now() / 1000)

  if (!qweatherConfigLogged) {
    qweatherConfigLogged = true
    console.log('[QWEATHER-CONFIG] loaded', {
      apiHost,
      projectId: maskValue(projectId),
      keyId: maskValue(keyId),
      privateKeyPath,
      privateKeyExists: fs.existsSync(privateKeyPath),
    })
  }

  if (
    jwtCache &&
    jwtCache.exp - now > TOKEN_REFRESH_MARGIN_SECONDS &&
    jwtCache.privateKeyPath === privateKeyPath &&
    jwtCache.keyId === keyId &&
    jwtCache.projectId === projectId
  ) {
    return { token: jwtCache.token, apiHost }
  }

  const iat = now - 30
  const exp = iat + TOKEN_TTL_SECONDS
  const signingInput = [
    base64urlJson({ alg: 'EdDSA', kid: keyId }),
    base64urlJson({ sub: projectId, iat, exp }),
  ].join('.')
  const privateKey = crypto.createPrivateKey(fs.readFileSync(privateKeyPath, 'utf8'))
  const signature = crypto.sign(null, Buffer.from(signingInput), privateKey).toString('base64url')
  const token = `${signingInput}.${signature}`

  jwtCache = { token, exp, privateKeyPath, keyId, projectId }
  return { token, apiHost }
}

function toNumber(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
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

function toUtcSqlite(value: string | undefined) {
  if (!value) return new Date().toISOString()
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString()
}

export function ensureQWeatherHourlyForecastTable() {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS qweather_hourly_forecasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      city_key TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'qweather',
      forecast_hours TEXT NOT NULL DEFAULT '24h',
      request_time_utc TEXT NOT NULL,
      version_local_date_key TEXT,
      update_time_raw TEXT,
      update_time_utc TEXT,
      fx_time_raw TEXT NOT NULL,
      fx_time_utc TEXT NOT NULL,
      fx_time_local TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
      temp_c REAL,
      dewpoint_c REAL,
      rh_pct REAL,
      pressure_hpa REAL,
      precip_mm REAL,
      pop_pct REAL,
      cloud_pct REAL,
      weather_code TEXT,
      weather_text TEXT,
      wind_dir_deg REAL,
      wind_dir TEXT,
      wind_scale TEXT,
      wind_speed_kmh REAL,
      wind_speed_mps REAL,
      payload_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(city_key, forecast_hours, request_time_utc, fx_time_utc)
    );

    CREATE INDEX IF NOT EXISTS idx_qweather_hourly_city_fx
      ON qweather_hourly_forecasts(city_key, fx_time_utc DESC);

    CREATE INDEX IF NOT EXISTS idx_qweather_hourly_city_request
      ON qweather_hourly_forecasts(city_key, request_time_utc DESC);

    CREATE INDEX IF NOT EXISTS idx_qweather_hourly_city_update
      ON qweather_hourly_forecasts(city_key, update_time_utc DESC);

    CREATE INDEX IF NOT EXISTS idx_qweather_hourly_source_request
      ON qweather_hourly_forecasts(source, request_time_utc DESC);
  `)

  const columns = new Set(
    (db.prepare(`PRAGMA table_info(qweather_hourly_forecasts)`).all() as Array<{ name: string }>).map((column) => column.name),
  )
  if (!columns.has('version_local_date_key')) {
    db.exec(`
      ALTER TABLE qweather_hourly_forecasts ADD COLUMN version_local_date_key TEXT;

      UPDATE qweather_hourly_forecasts
      SET version_local_date_key = strftime('%Y%m%d', datetime(COALESCE(update_time_utc, request_time_utc), '+8 hours'))
      WHERE version_local_date_key IS NULL;
    `)
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_qweather_hourly_city_version_date
      ON qweather_hourly_forecasts(city_key, forecast_hours, version_local_date_key, update_time_utc, request_time_utc);
  `)
}

export function getQWeatherAirports() {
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
      AND geovis_area_code IS NOT NULL
      AND latitude IS NOT NULL
      AND longitude IS NOT NULL
    ORDER BY sort_order, id
  `).all() as Array<{
    city_key: string
    city_name: string
    name_en: string
    timezone: string
    latitude: number
    longitude: number
  }>
}

export async function collectQWeatherNow(city: ReturnType<typeof getQWeatherAirports>[number]): Promise<QWeatherCollectResult> {
  const startTime = Date.now()

  try {
    const { token, apiHost } = getQWeatherJwt()
    const url = new URL('/v7/weather/now', apiHost)
    url.searchParams.set('location', `${city.longitude},${city.latitude}`)

    console.log('[QWEATHER] request', {
      cityKey: city.city_key,
      cityName: city.city_name,
      url: getPublicUrlForLog(url),
      timezone: city.timezone || 'Asia/Shanghai',
    })

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    })
    const text = await response.text()
    console.log('[QWEATHER] response', {
      cityKey: city.city_key,
      status: response.status,
      ok: response.ok,
      bytes: text.length,
      sample: text.slice(0, 160),
    })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`)
    }

    const payload = JSON.parse(text) as QWeatherNowResponse
    if (payload.code !== '200' || !payload.now) {
      throw new Error(`API code=${payload.code}`)
    }

    const observedUtc = toUtcSqlite(payload.now.obsTime)
    const observedDate = new Date(observedUtc)
    const tempC = toNumber(payload.now.temp)
    const dewpointC = toNumber(payload.now.dew)
    const windSpeedKmh = toNumber(payload.now.windSpeed)

    weatherObservationRepository.insertObservation({
      city_key: city.city_key,
      station_group: 'primary',
      source: 'qweather',
      source_station_id: city.city_key,
      source_station_name: city.city_name,
      timezone: city.timezone || 'Asia/Shanghai',
      source_time_raw: payload.now.obsTime ?? payload.updateTime ?? null,
      observed_at_utc: observedUtc,
      observed_at_local: formatInTimezone(observedDate, city.timezone || 'Asia/Shanghai'),
      temp_c: tempC,
      dewpoint_c: dewpointC,
      spread_c: tempC !== null && dewpointC !== null ? Number((tempC - dewpointC).toFixed(2)) : null,
      real_temp_c: toNumber(payload.now.feelsLike),
      rh_pct: toNumber(payload.now.humidity),
      wind_dir_deg: toNumber(payload.now.wind360),
      wind_speed_mps: windSpeedKmh === null ? null : Number((windSpeedKmh / 3.6).toFixed(2)),
      visibility_m: toNumber(payload.now.vis) === null ? null : Number((toNumber(payload.now.vis)! * 1000).toFixed(0)),
      pressure_hpa: toNumber(payload.now.pressure),
      precip_1h_mm: toNumber(payload.now.precip),
      cloud_cover_pct: toNumber(payload.now.cloud),
      weather_code: payload.now.icon ?? null,
      weather_text: payload.now.text ?? null,
      payload_json: JSON.stringify(payload),
    })

    const duration = Date.now() - startTime
    console.log('[QWEATHER] inserted', {
      cityKey: city.city_key,
      obsTime: payload.now.obsTime ?? null,
      observedUtc,
      tempC,
      humidity: payload.now.humidity ?? null,
      text: payload.now.text ?? null,
      durationMs: duration,
    })

    return {
      success: true,
      city_key: city.city_key,
      city_name: city.city_name,
    }
  } catch (error) {
    const duration = Date.now() - startTime
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[QWEATHER] ${city.city_key} 失败 (${duration}ms): ${message}`)

    return {
      success: false,
      city_key: city.city_key,
      city_name: city.city_name,
      error: message,
    }
  }
}

export async function collectQWeatherHourly24h(
  city: ReturnType<typeof getQWeatherAirports>[number],
  requestTime = new Date(),
): Promise<QWeatherHourlyCollectResult> {
  const startTime = Date.now()

  try {
    ensureQWeatherHourlyForecastTable()
    const { token, apiHost } = getQWeatherJwt()
    const url = new URL('/v7/weather/24h', apiHost)
    url.searchParams.set('location', `${city.longitude},${city.latitude}`)

    console.log('[QWEATHER-24H] request', {
      cityKey: city.city_key,
      cityName: city.city_name,
      requestTimeUtc: requestTime.toISOString(),
      url: getPublicUrlForLog(url),
      timezone: city.timezone || 'Asia/Shanghai',
    })

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    })
    const text = await response.text()
    console.log('[QWEATHER-24H] response', {
      cityKey: city.city_key,
      status: response.status,
      ok: response.ok,
      bytes: text.length,
      sample: text.slice(0, 160),
    })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`)
    }

    const payload = JSON.parse(text) as QWeatherHourlyForecastResponse
    console.log('[QWEATHER-24H] parsed', {
      cityKey: city.city_key,
      apiCode: payload.code,
      updateTime: payload.updateTime ?? null,
      hourlyCount: Array.isArray(payload.hourly) ? payload.hourly.length : null,
      firstFxTime: Array.isArray(payload.hourly) ? payload.hourly[0]?.fxTime ?? null : null,
      lastFxTime: Array.isArray(payload.hourly) ? payload.hourly[payload.hourly.length - 1]?.fxTime ?? null : null,
    })
    if (payload.code !== '200' || !Array.isArray(payload.hourly)) {
      throw new Error(`API code=${payload.code}`)
    }

    const db = getDatabase()
    const requestTimeUtc = requestTime.toISOString()
    const updateTimeUtc = payload.updateTime ? toUtcSqlite(payload.updateTime) : null
    const versionDate = new Date(updateTimeUtc ?? requestTimeUtc)
    const versionLocalDateKey = getLocalDateKey(versionDate, city.timezone || 'Asia/Shanghai')
    if (updateTimeUtc) {
      const existingVersion = db
        .prepare(
          `
            SELECT COUNT(*) AS count
            FROM qweather_hourly_forecasts
            WHERE city_key = ?
              AND forecast_hours = '24h'
              AND update_time_utc = ?
          `,
        )
        .get(city.city_key, updateTimeUtc) as { count: number }

      if (existingVersion.count > 0) {
        const duration = Date.now() - startTime
        console.log('[QWEATHER-24H] skip existing version', {
          cityKey: city.city_key,
          updateTime: payload.updateTime ?? null,
          updateTimeUtc,
          existingRows: existingVersion.count,
          durationMs: duration,
        })
        return {
          success: true,
          city_key: city.city_key,
          city_name: city.city_name,
          rows: 0,
        }
      }
    }

    const insert = db.prepare(`
      INSERT OR IGNORE INTO qweather_hourly_forecasts (
        city_key, source, forecast_hours,
        request_time_utc, version_local_date_key, update_time_raw, update_time_utc,
        fx_time_raw, fx_time_utc, fx_time_local, timezone,
        temp_c, dewpoint_c, rh_pct, pressure_hpa,
        precip_mm, pop_pct, cloud_pct,
        weather_code, weather_text,
        wind_dir_deg, wind_dir, wind_scale, wind_speed_kmh, wind_speed_mps,
        payload_json
      )
      VALUES (?, 'qweather', '24h', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    let inserted = 0
    const insertRows = db.transaction(() => {
      for (const row of payload.hourly ?? []) {
        if (!row.fxTime) continue
        const fxTimeUtc = toUtcSqlite(row.fxTime)
        const fxDate = new Date(fxTimeUtc)
        const windSpeedKmh = toNumber(row.windSpeed)
        const result = insert.run(
          city.city_key,
          requestTimeUtc,
          versionLocalDateKey,
          payload.updateTime ?? null,
          updateTimeUtc,
          row.fxTime,
          fxTimeUtc,
          formatInTimezone(fxDate, city.timezone || 'Asia/Shanghai'),
          city.timezone || 'Asia/Shanghai',
          toNumber(row.temp),
          toNumber(row.dew),
          toNumber(row.humidity),
          toNumber(row.pressure),
          toNumber(row.precip),
          toNumber(row.pop),
          toNumber(row.cloud),
          row.icon ?? null,
          row.text ?? null,
          toNumber(row.wind360),
          row.windDir ?? null,
          row.windScale ?? null,
          windSpeedKmh,
          windSpeedKmh === null ? null : Number((windSpeedKmh / 3.6).toFixed(2)),
          JSON.stringify(row),
        )
        inserted += Number(result.changes)
      }
    })
    insertRows()

    const duration = Date.now() - startTime
    console.log('[QWEATHER-24H] inserted', {
      cityKey: city.city_key,
      insertedRows: inserted,
      responseRows: payload.hourly.length,
      updateTime: payload.updateTime ?? null,
      updateTimeUtc,
      requestTimeUtc,
      durationMs: duration,
    })

    return {
      success: true,
      city_key: city.city_key,
      city_name: city.city_name,
      rows: inserted,
    }
  } catch (error) {
    const duration = Date.now() - startTime
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[QWEATHER-24H] ${city.city_key} 失败 (${duration}ms): ${message}`)

    return {
      success: false,
      city_key: city.city_key,
      city_name: city.city_name,
      error: message,
    }
  }
}

export async function collectQWeatherHourly24hBatch(
  cities: ReturnType<typeof getQWeatherAirports>,
  requestTime = new Date(),
) {
  let success = 0
  let error = 0
  let rows = 0

  for (const city of cities) {
    const result = await collectQWeatherHourly24h(city, requestTime)
    if (result.success) {
      success += 1
      rows += result.rows ?? 0
    } else {
      error += 1
    }
  }

  console.log('[QWEATHER-24H-BATCH] finished', {
    total: cities.length,
    success,
    error,
    rows,
    requestTimeUtc: requestTime.toISOString(),
  })

  return {
    total: cities.length,
    success,
    error,
    rows,
  }
}
