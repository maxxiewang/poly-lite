import { checkpoint } from '@/database/db'
import { weatherObservationRepository } from '@/database/repositories/weather-observation-repository'
import { BEIJING_CITY_KEY, BEIJING_CITY_NAME, BEIJING_STATION_ID, BEIJING_STATION_NAME, BEIJING_TIMEZONE } from '@/services/beijing-weather-service'
import { MUNICH_CITY_KEY, MUNICH_CITY_NAME, MUNICH_STATION_ID, MUNICH_STATION_NAME, MUNICH_TIMEZONE } from '@/services/munich-weather-service'
import { TORONTO_CITY_KEY, TORONTO_CITY_NAME, TORONTO_STATION_ID, TORONTO_TIMEZONE } from '@/services/toronto-weather-service'

const METAR_URL = 'https://aviationweather.gov/api/data/metar'

type MetarCloudLayer = {
  cover?: string
}

type MetarRecord = {
  icaoId?: string
  obsTime?: number | string
  reportTime?: string
  receiptTime?: string
  temp?: number
  dewp?: number
  wdir?: number | string
  wspd?: number
  wgst?: number
  wxString?: string
  rawOb?: string
  clouds?: MetarCloudLayer[]
}

type AnchorMetarConfig = {
  cityKey: string
  cityName: string
  stationId: string
  stationName: string
  timezone: string
}

const ANCHOR_METAR_CONFIGS: AnchorMetarConfig[] = [
  {
    cityKey: 'chengdu',
    cityName: 'Chengdu',
    stationId: 'ZUUU',
    stationName: 'Chengdu Shuangliu International Airport',
    timezone: 'Asia/Shanghai',
  },
  {
    cityKey: BEIJING_CITY_KEY,
    cityName: BEIJING_CITY_NAME,
    stationId: BEIJING_STATION_ID,
    stationName: BEIJING_STATION_NAME,
    timezone: BEIJING_TIMEZONE,
  },
  {
    cityKey: TORONTO_CITY_KEY,
    cityName: TORONTO_CITY_NAME,
    stationId: TORONTO_STATION_ID,
    stationName: 'Toronto Pearson International Airport',
    timezone: TORONTO_TIMEZONE,
  },
  {
    cityKey: MUNICH_CITY_KEY,
    cityName: MUNICH_CITY_NAME,
    stationId: MUNICH_STATION_ID,
    stationName: MUNICH_STATION_NAME,
    timezone: MUNICH_TIMEZONE,
  },
]

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function parseWindDir(value: unknown): number | null {
  if (value === 'VRB' || value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function cloudCodeFromMetar(clouds: MetarCloudLayer[] | undefined): number {
  if (!clouds || clouds.length === 0) return 0
  const covers = clouds.map((layer) => layer.cover)
  if (covers.includes('OVC')) return 3
  if (covers.includes('BKN')) return 2
  if (covers.includes('SCT')) return 1
  return 0
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    cache: 'no-store',
    headers: {
      'User-Agent': 'poly-lite-next/0.1',
    },
  })
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`)
  }
  return response.json() as Promise<T>
}

function localIso(utcIso: string, timeZone: string) {
  return new Date(utcIso).toLocaleString('sv-SE', { timeZone }).replace(' ', 'T')
}

function normalizeMetarObservedAt(record: MetarRecord): string | null {
  if (typeof record.reportTime === 'string' && record.reportTime) {
    const parsed = new Date(record.reportTime)
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
  }

  if (typeof record.receiptTime === 'string' && record.receiptTime) {
    const parsed = new Date(record.receiptTime)
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
  }

  if (record.obsTime === null || record.obsTime === undefined || record.obsTime === '') return null
  const numeric =
    typeof record.obsTime === 'number'
      ? record.obsTime
      : Number(record.obsTime)

  if (!Number.isFinite(numeric)) return null

  const millis = numeric < 1_000_000_000_000 ? numeric * 1000 : numeric
  const parsed = new Date(millis)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

export async function collectAnchorMetars() {
  const ids = ANCHOR_METAR_CONFIGS.map((item) => item.stationId).join(',')
  const payload = await fetchJson<MetarRecord[]>(`${METAR_URL}?ids=${ids}&format=json&hours=6`)
  const latestByStation = new Map<string, MetarRecord>()

  for (const record of payload) {
    const stationId = String(record.icaoId || '')
    if (!stationId || latestByStation.has(stationId)) continue
    latestByStation.set(stationId, record)
  }

  weatherObservationRepository.ensureTables()

  const saved: Array<{ cityKey: string; stationId: string; observedAt: string | null; tempC: number | null }> = []

  for (const config of ANCHOR_METAR_CONFIGS) {
    const record = latestByStation.get(config.stationId)
    const observedAtUtc = record ? normalizeMetarObservedAt(record) : null
    if (!record || !observedAtUtc) continue

    const tempC = toNumber(record.temp)
    const dewpointC = toNumber(record.dewp)
    const spreadC = tempC !== null && dewpointC !== null ? Number((tempC - dewpointC).toFixed(2)) : null

    weatherObservationRepository.upsertCityConfig({
      city_key: config.cityKey,
      city_name: config.cityName,
      timezone: config.timezone,
      anchor_station_id: config.stationId,
      anchor_station_name: config.stationName,
    })

    weatherObservationRepository.insertObservation({
      city_key: config.cityKey,
      station_group: 'anchor_truth',
      source: 'metar',
      source_station_id: config.stationId,
      source_station_name: config.stationName,
      timezone: config.timezone,
      source_time_raw: String(record.obsTime),
      observed_at_utc: observedAtUtc,
      observed_at_local: localIso(observedAtUtc, config.timezone),
      temp_c: tempC,
      dewpoint_c: dewpointC,
      spread_c: spreadC,
      wind_dir_deg: parseWindDir(record.wdir),
      wind_speed_mps: toNumber(record.wspd),
      wind_gust_mps: toNumber(record.wgst),
      cloud_code: cloudCodeFromMetar(record.clouds),
      weather_text: typeof record.wxString === 'string' ? record.wxString : null,
      payload_json: JSON.stringify(record),
    })

    saved.push({
      cityKey: config.cityKey,
      stationId: config.stationId,
      observedAt: observedAtUtc,
      tempC,
    })
  }

  checkpoint()
  return saved
}
