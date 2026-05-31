import getDatabase from '@/database/db'
import type { WeatherCollectionTask } from '@/database/repositories/weather-collection-task-repository'

const MGM_API_BASE = 'https://servis.mgm.gov.tr/web'
const TURKEY_TIMEZONE = 'Europe/Istanbul'
const TURKISH_MONTHS = [
  'Ocak',
  'Şubat',
  'Mart',
  'Nisan',
  'Mayıs',
  'Haziran',
  'Temmuz',
  'Ağustos',
  'Eylül',
  'Ekim',
  'Kasım',
  'Aralik',
]

type MgmTaskConfig = {
  city: string
  district?: string
  timezone?: string
  airportCode?: string
}

type MgmStation = {
  merkezId?: number
  sonDurumIstNo?: number
  sondurumIstNo?: number
  il?: string
  ilce?: string
  boylam?: number
  enlem?: number
  yukseklik?: number
}

type MgmCurrentWeather = {
  veriZamani?: string
  sicaklik?: number
  hissedilenSicaklik?: number
  nem?: number
  ruzgarHiz?: number
  ruzgarYon?: number
  aktuelBasinc?: number
  denizeIndirgenmisBasinc?: number
  gorus?: number
  hadiseKodu?: string
  rasatMetar?: string
}

export type MgmCollectResult = {
  cityKey: string
  source: 'mgm'
  observedAtUtc: string | null
  observedAtLocal: string | null
  observedDisplayTime: string | null
  tempC: number | null
  payloadJson: string
}

function toNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value !== -9999 ? value : null
}

function parseTaskConfig(task: WeatherCollectionTask): MgmTaskConfig {
  if (!task.config_json) {
    throw new Error(`MGM task ${task.city_key} is missing config_json`)
  }

  const parsed = JSON.parse(task.config_json) as MgmTaskConfig
  if (!parsed.city) {
    throw new Error(`MGM task ${task.city_key} config_json.city is required`)
  }

  return parsed
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      Accept: 'application/json',
      Origin: 'https://www.mgm.gov.tr',
      Referer: 'https://www.mgm.gov.tr/',
    },
  })

  if (!response.ok) {
    throw new Error(`MGM HTTP ${response.status}: ${response.statusText}`)
  }

  return response.json() as Promise<T>
}

function buildStationUrl(config: MgmTaskConfig) {
  const params = new URLSearchParams({ il: config.city })
  if (config.district) params.set('ilce', config.district)
  return `${MGM_API_BASE}/merkezler?${params.toString()}`
}

function pickStation(stations: MgmStation[], config: MgmTaskConfig) {
  if (!stations.length) return null
  if (!config.district) return stations[0]
  return stations.find((station) => station.ilce === config.district) ?? stations[0]
}

function formatLocalIso(utcIso: string | null, timezone: string) {
  if (!utcIso) return null
  const date = new Date(utcIso)
  if (!Number.isFinite(date.getTime())) return null

  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(date)
    .replace(' ', 'T')
}

function formatTurkishDisplayTime(utcIso: string | null, timezone: string) {
  if (!utcIso) return null
  const date = new Date(utcIso)
  if (!Number.isFinite(date.getTime())) return null

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)

  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  const monthIndex = Math.max(0, Number(part('month')) - 1)
  return `${Number(part('day'))} ${TURKISH_MONTHS[monthIndex]} - ${part('hour')}.${part('minute')}`
}

function insertMgmObservation(
  task: WeatherCollectionTask,
  config: MgmTaskConfig,
  station: MgmStation,
  current: MgmCurrentWeather,
): MgmCollectResult {
  const timezone = config.timezone || TURKEY_TIMEZONE
  const observedAtUtc = current.veriZamani ?? null
  const observedAtLocal = formatLocalIso(observedAtUtc, timezone)
  const observedDisplayTime = formatTurkishDisplayTime(observedAtUtc, timezone)
  const payloadJson = JSON.stringify({
    station,
    current,
    config,
    observedDisplayTime,
  })

  const db = getDatabase()
  db.prepare(`
    INSERT INTO weather_observations (
      city_key, source, temp_c, rh_pct, pressure_hpa,
      weather_code, weather_text, wind_desc, wind_speed_desc, payload_json,
      source_time_raw, observed_at_utc, observed_at_local,
      wind_dir_deg, wind_speed_kmh, visibility_m, sea_level_pressure_hpa
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE NOT EXISTS (
      SELECT 1
      FROM weather_observations
      WHERE UPPER(city_key) = UPPER(?)
        AND source = ?
        AND IFNULL(observed_at_utc, '') = IFNULL(?, '')
    )
  `).run(
    task.city_key,
    'mgm',
    toNumber(current.sicaklik),
    toNumber(current.nem),
    toNumber(current.aktuelBasinc),
    current.hadiseKodu ?? null,
    current.hadiseKodu ?? null,
    current.ruzgarYon == null ? null : `${current.ruzgarYon}°`,
    current.ruzgarHiz == null ? null : `${current.ruzgarHiz} km/h`,
    payloadJson,
    observedAtUtc,
    observedAtUtc,
    observedAtLocal,
    toNumber(current.ruzgarYon),
    toNumber(current.ruzgarHiz),
    toNumber(current.gorus),
    toNumber(current.denizeIndirgenmisBasinc),
    task.city_key,
    'mgm',
    observedAtUtc,
  )

  return {
    cityKey: task.city_key,
    source: 'mgm',
    observedAtUtc,
    observedAtLocal,
    observedDisplayTime,
    tempC: toNumber(current.sicaklik),
    payloadJson,
  }
}

export async function collectMgmCurrent(task: WeatherCollectionTask): Promise<MgmCollectResult> {
  const config = parseTaskConfig(task)
  const stations = await fetchJson<MgmStation[]>(buildStationUrl(config))
  const station = pickStation(Array.isArray(stations) ? stations : [], config)

  if (!station?.merkezId) {
    throw new Error(`MGM station not found for ${config.city}${config.district ? ` / ${config.district}` : ''}`)
  }

  const currentRows = await fetchJson<MgmCurrentWeather[]>(
    `${MGM_API_BASE}/sondurumlar?merkezid=${encodeURIComponent(String(station.merkezId))}`,
  )
  const current = Array.isArray(currentRows) ? currentRows[0] : null

  if (!current) {
    throw new Error(`MGM current weather not found for merkezId=${station.merkezId}`)
  }

  const result = insertMgmObservation(task, config, station, current)
  console.log(
    `[MGM] ${task.city_key} 完成: temp=${result.tempC ?? '--'}°C observed=${result.observedDisplayTime ?? result.observedAtUtc ?? '--'}`,
  )
  return result
}
