import getDatabase from '@/database/db'

const API_URL = 'https://api.open.geovisearth.com/v2/cn/area/basic'
const TOKEN = '1773b5754a36d8f057b2d284bd8030e2'

export interface GeovisObservation {
  city_key: string
  source: string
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

    const observation: GeovisObservation = {
      city_key: cityKey,
      source: 'geovis',
      temp_c: result.tem ?? null,
      rh_pct: result.rh ?? null,
      pressure_hpa: result.prs ?? null,
      weather_code: result.wp_code ?? null,
      weather_text: result.wp ?? null,
      wind_desc: result.wd_desc ?? null,
      wind_speed_desc: result.ws_desc ?? null,
      payload_json: JSON.stringify(json),
    }

    // 保存到数据库
    saveObservation(observation)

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

function saveObservation(obs: GeovisObservation) {
  const db = getDatabase()
  db.prepare(`
    INSERT INTO weather_observations (
      city_key, source, temp_c, rh_pct, pressure_hpa,
      weather_code, weather_text, wind_desc, wind_speed_desc, payload_json
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    obs.city_key,
    obs.source,
    obs.temp_c,
    obs.rh_pct,
    obs.pressure_hpa,
    obs.weather_code,
    obs.weather_text,
    obs.wind_desc,
    obs.wind_speed_desc,
    obs.payload_json
  )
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
