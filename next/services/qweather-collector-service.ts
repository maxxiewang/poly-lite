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

export interface QWeatherCollectResult {
  success: boolean
  city_key: string
  city_name: string
  error?: string
}

function requireEnv(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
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
    hour12: false,
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`
}

function toUtcSqlite(value: string | undefined) {
  if (!value) return new Date().toISOString()
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString()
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

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    })
    const text = await response.text()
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
    console.log(
      `[QWEATHER] ${city.city_key} 完成: temp=${tempC ?? '--'}°C rh=${payload.now.humidity ?? '--'}% text=${payload.now.text ?? '--'} (${duration}ms)`
    )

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
