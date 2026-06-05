import getDatabase from '@/database/db'
import { weatherObservationRepository } from '@/database/repositories/weather-observation-repository'

const API_URL = 'https://api.open.geovisearth.com/v2/cn/area/basic'
const TOKEN = process.env.GEOVIS_TOKEN || '1773b5754a36d8f057b2d284bd8030e2'

export interface GeovisObservation {
  city_key: string
  source: string
  geovis_area_code: string
  temp_c: number | null
  rh_pct: number | null
  pressure_hpa: number | null
  weather_code: string | null
  weather_text: string | null
  wind_desc: string | null
  wind_speed_desc: string | null
  payload_json: string
}

export interface GeovisCollectResult {
  success: boolean
  city_key: string
  city_name: string
  data?: GeovisObservation
  error?: string
}

export async function collectGeovisData(cityKey: string, areaCode: string): Promise<GeovisCollectResult> {
  const startTime = Date.now()
  
  try {
    const url = `${API_URL}?token=${TOKEN}&location=${encodeURIComponent(areaCode)}`
    
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'poly-lite-geovis-collector/1.0',
        'Accept': 'application/json',
      },
    })

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`)
    }

    const json = await response.json()
    const duration = Date.now() - startTime

    if (json.status !== 0) {
      throw new Error(`API error: status=${json.status}`)
    }

    const result = json.result || {}
    const date = json.date || {}
    const observedDate = getObservationDate(date, result)

    const observation: GeovisObservation = {
      city_key: cityKey,
      source: 'geovis',
      geovis_area_code: areaCode,
      temp_c: toNumber(result.tem),
      rh_pct: toNumber(result.rh),
      pressure_hpa: toNumber(result.prs),
      weather_code: result.wp_code == null ? null : String(result.wp_code),
      weather_text: result.wp == null ? null : String(result.wp),
      wind_desc: result.wd_desc == null ? null : String(result.wd_desc),
      wind_speed_desc: result.ws_desc == null ? null : String(result.ws_desc),
      payload_json: JSON.stringify(json),
    }

    saveObservation(observation, observedDate, date?.time ?? result?.time ?? null)

    console.log(
      `[GEOVIS] ${cityKey} 完成: temp=${observation.temp_c ?? '--'}°C rh=${observation.rh_pct ?? '--'}% prs=${observation.pressure_hpa ?? '--'}hPa (${duration}ms)`
    )

    return {
      success: true,
      city_key: cityKey,
      city_name: cityKey,
      data: observation,
    }
  } catch (error: any) {
    const duration = Date.now() - startTime
    const message = error?.message || String(error)
    console.error(`[GEOVIS] ${cityKey} 失败 (${duration}ms): ${message}`)
    
    return {
      success: false,
      city_key: cityKey,
      city_name: cityKey,
      error: message,
    }
  }
}

function toNumber(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function toUtcSqlite(date: Date) {
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

function formatInTimezone(date: Date, timeZone = 'Asia/Shanghai') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

function getObservationDate(date: Record<string, unknown>, result: Record<string, unknown>) {
  const candidates = [date?.time, result?.time, result?.obsTime, result?.observe_time]
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue
    const compact = candidate.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/)
    if (compact) {
      const [, year, month, day, hour, minute, second] = compact
      const ms = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}+08:00`)
      if (Number.isFinite(ms)) return new Date(ms)
    }
    const normalized = candidate.includes('T') ? candidate : candidate.replace(' ', 'T')
    const ms = Date.parse(normalized.includes('+') || normalized.endsWith('Z') ? normalized : `${normalized}+08:00`)
    if (Number.isFinite(ms)) return new Date(ms)
  }
  return new Date()
}

function saveObservation(obs: GeovisObservation, observedDate: Date, sourceTimeRaw: string | null) {
  weatherObservationRepository.insertObservation({
    city_key: obs.city_key,
    station_group: 'primary',
    source: obs.source,
    source_station_id: obs.city_key,
    source_station_name: obs.city_key,
    geovis_area_code: obs.geovis_area_code,
    geovis_location_key: obs.geovis_area_code,
    geovis_location_type: 'area_basic',
    timezone: 'Asia/Shanghai',
    source_time_raw: sourceTimeRaw,
    observed_at_utc: toUtcSqlite(observedDate),
    observed_at_local: formatInTimezone(observedDate),
    temp_c: obs.temp_c,
    rh_pct: obs.rh_pct,
    pressure_hpa: obs.pressure_hpa,
    weather_code: obs.weather_code,
    weather_text: obs.weather_text,
    payload_json: obs.payload_json,
  })
}

export function getGeovisAirports() {
  const db = getDatabase()
  return db.prepare(`
    SELECT 
      airport_code as city_key,
      name_cn as city_name,
      geovis_area_code,
      geovis_label
    FROM weather_cities
    WHERE country = '中国'
      AND is_active = 1
      AND airport_code IS NOT NULL
      AND geovis_area_code IS NOT NULL
    ORDER BY sort_order, id
  `).all() as Array<{
    city_key: string
    city_name: string
    geovis_area_code: string
    geovis_label: string
  }>
}
