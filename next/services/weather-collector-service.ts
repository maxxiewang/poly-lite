import { checkpoint } from '@/database/db'
import { weatherObservationRepository } from '@/database/repositories/weather-observation-repository'

const METAR_URL = 'https://aviationweather.gov/api/data/metar'
const GEOVIS_URL = 'https://api.open.geovisearth.com/v2/cn/area/professional'
const GEOVIS_TOKEN = process.env.GEOVIS_TOKEN || '1773b5754a36d8f057b2d284bd8030e2'

const CHENGDU_GEOVIS_POINTS = [
  { key: 'shuangliu', label: '双流区县', location: 'WTX_CH101270106' },
  { key: 'chengdu', label: '成都城区', location: 'WTX_CH101270101' },
  { key: 'zuuu_coord', label: 'ZUUU经纬度', location: '103.9471,30.5785' },
] as const

type ChengduPoint = (typeof CHENGDU_GEOVIS_POINTS)[number]

interface MetarCloudLayer {
  cover?: string
}

interface MetarRecord {
  obsTime?: number
  temp?: number
  dewp?: number
  wdir?: number | string
  wspd?: number
  wgst?: number
  rawOb?: string
  wxString?: string
  clouds?: MetarCloudLayer[]
}

interface GeovisResult {
  tem?: number
  dp_tem?: number
  wd?: number
  ws?: number
  gust_speed?: number
  cloud_cover?: number
  rad?: number
  pre_1h?: number
  vis?: number
  wp?: string
  real_tem?: number
  pre_3h?: number
  pre_6h?: number
  pre_12h?: number
  pre_24h?: number
  prs?: number
  prs_3h_chg?: number
  prs_24h_chg?: number
  tem_1h_max?: number
  tem_1h_max_time?: string
  tem_24h_chg?: number
  uv_level?: number
  wp_code?: string
}

export interface ChengduMetarSnapshot {
  source: 'ZUUU_METAR'
  obsTime: string | null
  tempC: number | null
  dewpointC: number | null
  spreadC: number | null
  windDirDeg: number | null
  windSpeedMps: number | null
  windGustMps: number | null
  cloudCode: number
  weather: string | null
  raw: string | null
}

export interface ChengduGeovisSnapshot {
  key: string
  label: string
  location: string
  obsTime: string | null
  tempC: number | null
  dewpointC: number | null
  spreadC: number | null
  windDirDeg: number | null
  windSpeedMps: number | null
  windGustMps: number | null
  cloudCoverPct: number | null
  cloudCode: number | null
  radiationWm2: number | null
  precip1hMm: number | null
  visibilityM: number | null
  weather: string | null
  weatherCode: string | null
  realTempC: number | null
  precip3hMm: number | null
  precip6hMm: number | null
  precip12hMm: number | null
  precip24hMm: number | null
  pressureHpa: number | null
  pressure3hChangeHpa: number | null
  pressure24hChangeHpa: number | null
  temp1hMaxC: number | null
  temp1hMaxTimeLocal: string | null
  temp24hChangeC: number | null
  uvLevel: number | null
}

export interface ChengduComparison {
  proxy: string
  tempBiasC: number | null
  dewpointBiasC: number | null
  spreadBiasC: number | null
  windDirDiffDeg: number | null
  windSpeedBiasMps: number | null
  cloudCodeBias: number | null
}

export interface ChengduCollectionResult {
  generatedAt: string
  marketContext: {
    stationId: string
    proxyFocus: string
    strategyNote: string
  }
  metar: ChengduMetarSnapshot
  geovis: ChengduGeovisSnapshot[]
  comparisons: ChengduComparison[]
  bestProxy: ChengduComparison | null
  recentStoredRows: Array<Record<string, unknown>>
}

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

function angularDiff(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null
  const diff = Math.abs(a - b) % 360
  return Math.min(diff, 360 - diff)
}

function cloudCodeFromMetar(clouds: MetarCloudLayer[] | undefined): number {
  if (!clouds || clouds.length === 0) return 0
  const covers = clouds.map((layer) => layer.cover)
  if (covers.includes('OVC')) return 3
  if (covers.includes('BKN')) return 2
  if (covers.includes('SCT')) return 1
  return 0
}

function cloudCodeFromPercent(value: number | null): number | null {
  if (value === null) return null
  if (value >= 87) return 3
  if (value >= 60) return 2
  if (value >= 20) return 1
  return 0
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      'User-Agent': 'poly-lite-next/0.1',
      ...(init?.headers || {}),
    },
  })
  if (!response.ok) {
    console.error('[weather:chengdu] upstream request failed', {
      url,
      status: response.status,
      statusText: response.statusText,
    })
    throw new Error(`Request failed: ${response.status}`)
  }
  return response.json() as Promise<T>
}

async function fetchMetar(): Promise<ChengduMetarSnapshot> {
  const query = new URLSearchParams({
    ids: 'ZUUU',
    format: 'json',
    hours: '6',
  })
  const payload = await fetchJson<MetarRecord[]>(`${METAR_URL}?${query.toString()}`)
  const latest = payload[0]
  if (!latest) throw new Error('No ZUUU METAR data')

  const temp = toNumber(latest.temp)
  const dewpoint = toNumber(latest.dewp)
  return {
    source: 'ZUUU_METAR',
    obsTime: latest.obsTime ? new Date(latest.obsTime * 1000).toISOString() : null,
    tempC: temp,
    dewpointC: dewpoint,
    spreadC: temp !== null && dewpoint !== null ? Number((temp - dewpoint).toFixed(2)) : null,
    windDirDeg: parseWindDir(latest.wdir),
    windSpeedMps: toNumber(latest.wspd),
    windGustMps: toNumber(latest.wgst),
    cloudCode: cloudCodeFromMetar(latest.clouds),
    weather: latest.wxString || null,
    raw: latest.rawOb || null,
  }
}

async function fetchGeovisPoint(point: ChengduPoint): Promise<ChengduGeovisSnapshot> {
  const query = new URLSearchParams({
    token: GEOVIS_TOKEN,
    location: point.location,
  })
  const payload = await fetchJson<{ status: number; date?: { time?: string }; result?: GeovisResult }>(
    `${GEOVIS_URL}?${query.toString()}`
  )
  if (payload.status !== 0 || !payload.result) {
    throw new Error(`No Geovis data for ${point.label}`)
  }

  const result = payload.result
  const temp = toNumber(result.tem)
  const dewpoint = toNumber(result.dp_tem)
  const cloudCover = toNumber(result.cloud_cover)
  return {
    key: point.key,
    label: point.label,
    location: point.location,
    obsTime: payload.date?.time || null,
    tempC: temp,
    dewpointC: dewpoint,
    spreadC: temp !== null && dewpoint !== null ? Number((temp - dewpoint).toFixed(2)) : null,
    windDirDeg: toNumber(result.wd),
    windSpeedMps: toNumber(result.ws),
    windGustMps: toNumber(result.gust_speed),
    cloudCoverPct: cloudCover,
    cloudCode: cloudCodeFromPercent(cloudCover),
    radiationWm2: toNumber(result.rad),
    precip1hMm: toNumber(result.pre_1h),
    visibilityM: toNumber(result.vis),
    weather: result.wp || null,
    weatherCode: result.wp_code || null,
    realTempC: toNumber(result.real_tem),
    precip3hMm: toNumber(result.pre_3h),
    precip6hMm: toNumber(result.pre_6h),
    precip12hMm: toNumber(result.pre_12h),
    precip24hMm: toNumber(result.pre_24h),
    pressureHpa: toNumber(result.prs),
    pressure3hChangeHpa: toNumber(result.prs_3h_chg),
    pressure24hChangeHpa: toNumber(result.prs_24h_chg),
    temp1hMaxC: toNumber(result.tem_1h_max),
    temp1hMaxTimeLocal: result.tem_1h_max_time || null,
    temp24hChangeC: toNumber(result.tem_24h_chg),
    uvLevel: toNumber(result.uv_level),
  }
}

function buildComparison(anchor: ChengduMetarSnapshot, proxy: ChengduGeovisSnapshot): ChengduComparison {
  return {
    proxy: proxy.label,
    tempBiasC: anchor.tempC !== null && proxy.tempC !== null ? Number((proxy.tempC - anchor.tempC).toFixed(2)) : null,
    dewpointBiasC:
      anchor.dewpointC !== null && proxy.dewpointC !== null ? Number((proxy.dewpointC - anchor.dewpointC).toFixed(2)) : null,
    spreadBiasC: anchor.spreadC !== null && proxy.spreadC !== null ? Number((proxy.spreadC - anchor.spreadC).toFixed(2)) : null,
    windDirDiffDeg: angularDiff(anchor.windDirDeg, proxy.windDirDeg),
    windSpeedBiasMps:
      anchor.windSpeedMps !== null && proxy.windSpeedMps !== null
        ? Number((proxy.windSpeedMps - anchor.windSpeedMps).toFixed(2))
        : null,
    cloudCodeBias: proxy.cloudCode !== null ? proxy.cloudCode - anchor.cloudCode : null,
  }
}

function scoreComparison(comparison: ChengduComparison) {
  const tempPenalty = Math.abs(comparison.tempBiasC ?? 9)
  const dewPenalty = Math.abs(comparison.dewpointBiasC ?? 9) * 0.7
  const windPenalty = (comparison.windDirDiffDeg ?? 180) / 90
  const speedPenalty = Math.abs(comparison.windSpeedBiasMps ?? 6) * 0.4
  const cloudPenalty = Math.abs(comparison.cloudCodeBias ?? 3) * 0.5
  return tempPenalty + dewPenalty + windPenalty + speedPenalty + cloudPenalty
}

function formatGeovisLocalToUtc(value: string | null) {
  if (!value) return null
  const normalized = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:${value.slice(10, 12)}:${value.slice(12, 14)}+08:00`
  return new Date(normalized).toISOString()
}

function formatGeovisLocal(value: string | null) {
  if (!value) return null
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:${value.slice(10, 12)}:${value.slice(12, 14)}`
}

function persistChengduSnapshot(metar: ChengduMetarSnapshot, geovis: ChengduGeovisSnapshot[]) {
  weatherObservationRepository.ensureTables()
  weatherObservationRepository.upsertCityConfig({
    city_key: 'chengdu',
    city_name: 'Chengdu',
    country_code: 'CN',
    timezone: 'Asia/Shanghai',
    anchor_station_id: 'ZUUU',
    anchor_station_name: 'Chengdu Shuangliu International Airport',
    geovis_area_code: 'WTX_CH101270106',
    geovis_label: '双流区县',
    geovis_lon: 103.9471,
    geovis_lat: 30.5785,
  })

  if (metar.obsTime) {
    weatherObservationRepository.insertObservation({
      city_key: 'chengdu',
      station_group: 'anchor_truth',
      source: 'metar',
      source_station_id: 'ZUUU',
      source_station_name: 'Chengdu Shuangliu International Airport',
      timezone: 'Asia/Shanghai',
      source_time_raw: metar.obsTime,
      observed_at_utc: metar.obsTime,
      observed_at_local: new Date(metar.obsTime).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(' ', 'T'),
      temp_c: metar.tempC,
      dewpoint_c: metar.dewpointC,
      spread_c: metar.spreadC,
      wind_dir_deg: metar.windDirDeg,
      wind_speed_mps: metar.windSpeedMps,
      wind_gust_mps: metar.windGustMps,
      cloud_code: metar.cloudCode,
      weather_text: metar.weather,
      payload_json: JSON.stringify(metar),
    })
  }

  for (const point of geovis) {
    const observedAtUtc = formatGeovisLocalToUtc(point.obsTime)
    if (!observedAtUtc) continue
    weatherObservationRepository.insertObservation({
      city_key: 'chengdu',
      station_group: point.key === 'chengdu' ? 'urban_reference' : 'airport_proxy',
      source: 'geovis',
      source_station_name: point.label,
      geovis_area_code: point.location.startsWith('WTX_') ? point.location : null,
      geovis_location_key: point.key,
      geovis_location_type: point.location.startsWith('WTX_') ? 'area_code' : 'lonlat',
      timezone: 'Asia/Shanghai',
      source_time_raw: point.obsTime,
      observed_at_utc: observedAtUtc,
      observed_at_local: formatGeovisLocal(point.obsTime) || observedAtUtc,
      temp_c: point.tempC,
      dewpoint_c: point.dewpointC,
      spread_c: point.spreadC,
      real_temp_c: point.realTempC,
      wind_dir_deg: point.windDirDeg,
      wind_speed_mps: point.windSpeedMps,
      wind_gust_mps: point.windGustMps,
      cloud_cover_pct: point.cloudCoverPct,
      cloud_code: point.cloudCode,
      radiation_wm2: point.radiationWm2,
      precip_1h_mm: point.precip1hMm,
      precip_3h_mm: point.precip3hMm,
      precip_6h_mm: point.precip6hMm,
      precip_12h_mm: point.precip12hMm,
      precip_24h_mm: point.precip24hMm,
      visibility_m: point.visibilityM,
      pressure_hpa: point.pressureHpa,
      pressure_3h_change_hpa: point.pressure3hChangeHpa,
      pressure_24h_change_hpa: point.pressure24hChangeHpa,
      temp_1h_max_c: point.temp1hMaxC,
      temp_1h_max_time_local: formatGeovisLocal(point.temp1hMaxTimeLocal),
      temp_24h_change_c: point.temp24hChangeC,
      uv_level: point.uvLevel,
      weather_code: point.weatherCode,
      weather_text: point.weather,
      payload_json: JSON.stringify(point),
    })
  }

  checkpoint()
}

export async function collectChengduWeather(): Promise<ChengduCollectionResult> {
  console.log('[weather:chengdu] collection start')
  const [metar, ...geovis] = await Promise.all([fetchMetar(), ...CHENGDU_GEOVIS_POINTS.map((point) => fetchGeovisPoint(point))])
  const comparisons = geovis.map((point) => buildComparison(metar, point))
  const ranked = [...comparisons].sort((a, b) => scoreComparison(a) - scoreComparison(b))
  persistChengduSnapshot(metar, geovis)
  const recentRows = weatherObservationRepository.getLatestObservations('chengdu', 8) as Array<Record<string, unknown>>

  console.log('[weather:chengdu] collection success', {
    metarObsTime: metar.obsTime,
    metarTempC: metar.tempC,
    bestProxy: ranked[0]?.proxy || null,
    geovis: geovis.map((item) => ({
      key: item.key,
      obsTime: item.obsTime,
      tempC: item.tempC,
      dewpointC: item.dewpointC,
    })),
    storedRows: recentRows.length,
  })

  return {
    generatedAt: new Date().toISOString(),
    marketContext: {
      stationId: 'ZUUU',
      proxyFocus: '双流 / ZUUU经纬度',
      strategyNote: 'METAR 作为结算锚点，Geovis 作为高频代理和升温链观察层。',
    },
    metar,
    geovis,
    comparisons,
    bestProxy: ranked[0] || null,
    recentStoredRows: recentRows.map((row) => ({
      source: row.source,
      station_group: row.station_group,
      source_station_name: row.source_station_name,
      geovis_location_key: row.geovis_location_key,
      observed_at_utc: row.observed_at_utc,
      temp_c: row.temp_c,
    })),
  }
}
