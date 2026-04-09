import { checkpoint } from '@/database/db'
import { weatherObservationRepository } from '@/database/repositories/weather-observation-repository'

const METAR_URL = 'https://aviationweather.gov/api/data/metar'
const GEOVIS_URL = 'https://api.open.geovisearth.com/v2/cn/area/professional'
const GEOVIS_TOKEN = process.env.GEOVIS_TOKEN || '1773b5754a36d8f057b2d284bd8030e2'

const CHENGDU_GEOVIS_POINTS = [
  { key: 'shuangliu', label: '双流', location: 'WTX_CH101270106', groupKey: 'airport_ring', groupLabel: '机场环' },
  { key: 'zuuu_coord', label: 'ZUUU经纬度', location: '103.9471,30.5785', groupKey: 'airport_ring', groupLabel: '机场环' },
  { key: 'chengdu', label: '成都城区', location: 'WTX_CH101270101', groupKey: 'urban_core', groupLabel: '城区核心' },
  { key: 'wenjiang', label: '温江', location: 'WTX_CH101270104', groupKey: 'western_plain', groupLabel: '西侧平原' },
  { key: 'pidu', label: '郫都', location: 'WTX_CH101270107', groupKey: 'western_plain', groupLabel: '西侧平原' },
  { key: 'longquanyi', label: '龙泉驿', location: 'WTX_CH101270102', groupKey: 'eastern_plain', groupLabel: '东侧平原' },
  { key: 'jianyang', label: '简阳', location: 'WTX_CH101270121', groupKey: 'eastern_plain', groupLabel: '东侧平原' },
  { key: 'xindu', label: '新都', location: 'WTX_CH101270103', groupKey: 'northern_plain', groupLabel: '北侧平原' },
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
  groupKey: string
  groupLabel: string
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
  chainAnalysis: ChengduChainAnalysis
  projection: ChengduProjection
  chainGroups: ChengduChainGroupView[]
  recentStoredRows: Array<Record<string, unknown>>
}

interface WeatherObservationRow {
  observed_at_utc: string
  observed_at_local: string
  temp_c?: number | null
  dewpoint_c?: number | null
  spread_c?: number | null
  wind_dir_deg?: number | null
  wind_speed_mps?: number | null
  wind_gust_mps?: number | null
  cloud_cover_pct?: number | null
  cloud_code?: number | null
  radiation_wm2?: number | null
  precip_1h_mm?: number | null
  pressure_hpa?: number | null
}

interface ChengduStationTrendState {
  obsTime: string | null
  tempNow: number | null
  dewpointNow: number | null
  spreadNow: number | null
  cloudNow: number | null
  cloudCodeNow: number | null
  radiationNow: number | null
  precip1hNow: number | null
  windDirNow: number | null
  windSpeedNow: number | null
  warmingRate30m: number | null
  warmingRate1h: number | null
  warmingRate2h: number | null
  warmingAcceleration: number | null
  spreadChange60m: number | null
}

interface ChengduRegionalTrendState {
  groupKey: string
  groupLabel: string
  tempNow: number | null
  dewpointNow: number | null
  spreadNow: number | null
  tempTrend60m: number | null
  tempDeltaVsAnchor: number | null
  dewpointDeltaVsAnchor: number | null
  spreadDeltaVsAnchor: number | null
  cloudNow: number | null
  radiationNow: number | null
  sampleCount: number
}

export interface ChengduChainGroupView {
  groupKey: string
  groupLabel: string
  tempNow: number | null
  dewpointNow: number | null
  spreadNow: number | null
  tempTrend60m: number | null
  tempDeltaVsAnchor: number | null
  spreadDeltaVsAnchor: number | null
  cloudNow: number | null
  radiationNow: number | null
  sampleCount: number
}

export interface ChengduChainAnalysis {
  cityType: string
  diagnosticLabel: string
  chainBias: 'supportive' | 'mixed' | 'disruptive'
  continuationScore: number
  exhaustionScore: number
  netEdgeScore: number
  windowStatus: 'pre_window' | 'optimal' | 'degraded' | 'expired'
  dataSufficiency: {
    anchorWindowCount: number
    airportRingWindowCount: number
    westernPlainWindowCount: number
    easternPlainWindowCount: number
    enoughFor1h: boolean
    enoughFor2h: boolean
  }
  supportiveSignals: string[]
  disruptiveSignals: string[]
  keyMetrics: Record<string, number | string | boolean | null>
}

export interface ChengduProjection {
  currentTempC: number | null
  currentMaxSoFarC: number | null
  projectedAdditionalWarmingLowC: number
  projectedAdditionalWarmingHighC: number
  projectedTargetTempLowC: number | null
  projectedTargetTempHighC: number | null
  currentSettlementBucket: number | null
  projectedTargetBucketLow: number | null
  projectedTargetBucketHigh: number | null
  directionLabel: 'watch-upside' | 'base-migration' | 'near-exhaustion'
  confidenceLabel: 'low' | 'medium' | 'high'
  thesis: string[]
  invalidations: string[]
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
    groupKey: point.groupKey,
    groupLabel: point.groupLabel,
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

function roundOrNull(value: number | null, digits = 2) {
  if (value === null || !Number.isFinite(value)) return null
  return Number(value.toFixed(digits))
}

function classifySignalStrength(score: number): 'supportive' | 'mixed' | 'disruptive' {
  if (score >= 0.18) return 'supportive'
  if (score <= -0.18) return 'disruptive'
  return 'mixed'
}

function settlementRoundC(value: number | null) {
  if (value === null) return null
  return Math.round(value)
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function getLocalHour(localIso: string | null): number | null {
  if (!localIso) return null
  const match = localIso.match(/T(\d{2}):/)
  return match ? Number(match[1]) : null
}

function getWindowStatus(localIso: string | null): 'pre_window' | 'optimal' | 'degraded' | 'expired' {
  const hour = getLocalHour(localIso)
  if (hour === null) return 'optimal'
  if (hour < 11) return 'pre_window'
  if (hour < 16) return 'optimal'
  if (hour < 18) return 'degraded'
  return 'expired'
}

function findOlderRow(rows: WeatherObservationRow[], minutes: number): WeatherObservationRow | null {
  if (!rows.length) return null
  const latest = new Date(rows[0].observed_at_utc).getTime()
  return (
    rows.find((row) => latest - new Date(row.observed_at_utc).getTime() >= minutes * 60_000) ||
    null
  )
}

function computeStationTrendState(rows: WeatherObservationRow[]): ChengduStationTrendState {
  const latest = rows[0]
  if (!latest) {
    return {
      obsTime: null,
      tempNow: null,
      dewpointNow: null,
      spreadNow: null,
      cloudNow: null,
      cloudCodeNow: null,
      radiationNow: null,
      precip1hNow: null,
      windDirNow: null,
      windSpeedNow: null,
      warmingRate30m: null,
      warmingRate1h: null,
      warmingRate2h: null,
      warmingAcceleration: null,
      spreadChange60m: null,
    }
  }

  const row30 = findOlderRow(rows, 30)
  const row60 = findOlderRow(rows, 60)
  const row120 = findOlderRow(rows, 120)
  const prev30 = row60
  const last30Rate = latest.temp_c != null && row30?.temp_c != null ? latest.temp_c - row30.temp_c : null
  const prev30Rate = row30?.temp_c != null && prev30?.temp_c != null ? row30.temp_c - prev30.temp_c : null

  return {
    obsTime: latest.observed_at_local || latest.observed_at_utc,
    tempNow: roundOrNull(latest.temp_c ?? null),
    dewpointNow: roundOrNull(latest.dewpoint_c ?? null),
    spreadNow: roundOrNull(latest.spread_c ?? null),
    cloudNow: roundOrNull(latest.cloud_cover_pct ?? null),
    cloudCodeNow: latest.cloud_code ?? null,
    radiationNow: roundOrNull(latest.radiation_wm2 ?? null),
    precip1hNow: roundOrNull(latest.precip_1h_mm ?? null),
    windDirNow: roundOrNull(latest.wind_dir_deg ?? null),
    windSpeedNow: roundOrNull(latest.wind_speed_mps ?? null),
    warmingRate30m: roundOrNull(last30Rate),
    warmingRate1h: roundOrNull(latest.temp_c != null && row60?.temp_c != null ? latest.temp_c - row60.temp_c : null),
    warmingRate2h: roundOrNull(
      latest.temp_c != null && row120?.temp_c != null ? (latest.temp_c - row120.temp_c) / 2 : null
    ),
    warmingAcceleration: roundOrNull(last30Rate != null && prev30Rate != null ? last30Rate - prev30Rate : null),
    spreadChange60m: roundOrNull(
      latest.spread_c != null && row60?.spread_c != null ? latest.spread_c - row60.spread_c : null
    ),
  }
}

function computeRegionalState(rows: WeatherObservationRow[], anchor: ChengduStationTrendState): ChengduRegionalTrendState {
  const latest = rows[0]
  const row60 = findOlderRow(rows, 60)
  const tempNow = roundOrNull(latest?.temp_c ?? null)
  const dewNow = roundOrNull(latest?.dewpoint_c ?? null)
  const spreadNow = roundOrNull(latest?.spread_c ?? null)
  return {
    groupKey: 'unknown',
    groupLabel: 'Unknown',
    tempNow,
    dewpointNow: dewNow,
    spreadNow,
    tempTrend60m: roundOrNull(latest?.temp_c != null && row60?.temp_c != null ? latest.temp_c - row60.temp_c : null),
    tempDeltaVsAnchor: roundOrNull(tempNow != null && anchor.tempNow != null ? tempNow - anchor.tempNow : null),
    dewpointDeltaVsAnchor: roundOrNull(
      dewNow != null && anchor.dewpointNow != null ? dewNow - anchor.dewpointNow : null
    ),
    spreadDeltaVsAnchor: roundOrNull(
      spreadNow != null && anchor.spreadNow != null ? spreadNow - anchor.spreadNow : null
    ),
    cloudNow: roundOrNull(latest?.cloud_cover_pct ?? null),
    radiationNow: roundOrNull(latest?.radiation_wm2 ?? null),
    sampleCount: rows.length,
  }
}

function averageNullable(values: Array<number | null | undefined>) {
  const valid = values.filter((value): value is number => value !== null && value !== undefined && Number.isFinite(value))
  if (!valid.length) return null
  return roundOrNull(valid.reduce((sum, value) => sum + value, 0) / valid.length)
}

function buildGroupRegionalState(
  groupKey: string,
  groupLabel: string,
  rowsByPoint: WeatherObservationRow[][],
  anchor: ChengduStationTrendState
): ChengduRegionalTrendState {
  const perPoint = rowsByPoint.filter((rows) => rows.length > 0).map((rows) => computeRegionalState(rows, anchor))
  return {
    groupKey,
    groupLabel,
    tempNow: averageNullable(perPoint.map((item) => item.tempNow)),
    dewpointNow: averageNullable(perPoint.map((item) => item.dewpointNow)),
    spreadNow: averageNullable(perPoint.map((item) => item.spreadNow)),
    tempTrend60m: averageNullable(perPoint.map((item) => item.tempTrend60m)),
    tempDeltaVsAnchor: averageNullable(perPoint.map((item) => item.tempDeltaVsAnchor)),
    dewpointDeltaVsAnchor: averageNullable(perPoint.map((item) => item.dewpointDeltaVsAnchor)),
    spreadDeltaVsAnchor: averageNullable(perPoint.map((item) => item.spreadDeltaVsAnchor)),
    cloudNow: averageNullable(perPoint.map((item) => item.cloudNow)),
    radiationNow: averageNullable(perPoint.map((item) => item.radiationNow)),
    sampleCount: perPoint.reduce((sum, item) => sum + item.sampleCount, 0),
  }
}

function buildChengduChainAnalysis(
  anchorRows: WeatherObservationRow[],
  airportRing: ChengduRegionalTrendState,
  westernPlain: ChengduRegionalTrendState,
  urbanCore: ChengduRegionalTrendState,
  easternPlain: ChengduRegionalTrendState,
  northernPlain: ChengduRegionalTrendState
): ChengduChainAnalysis {
  const station = computeStationTrendState(anchorRows)
  const windowStatus = getWindowStatus(station.obsTime)

  let continuation = 0
  let exhaustion = 0
  const supportiveSignals: string[] = []
  const disruptiveSignals: string[] = []

  if ((station.warmingRate1h ?? 0) > 0) {
    continuation += clamp((station.warmingRate1h ?? 0) / 3, 0, 1) * 0.32
    supportiveSignals.push('ZUUU 最近1小时仍在升温，机场锚点本身没有停。')
  } else if ((station.warmingRate1h ?? 0) < 0) {
    exhaustion += clamp(Math.abs(station.warmingRate1h ?? 0) / 1.5, 0, 1) * 0.35
    disruptiveSignals.push('ZUUU 最近1小时转弱或回落，升温链有衰竭迹象。')
  }

  if ((station.warmingRate2h ?? 0) > 0) {
    continuation += clamp((station.warmingRate2h ?? 0) / 2, 0, 1) * 0.1
  }
  if ((station.warmingAcceleration ?? 0) > 0) {
    continuation += clamp((station.warmingAcceleration ?? 0) / 1.2, 0, 1) * 0.08
    supportiveSignals.push('最近半小时升温速度比前半小时更强，链路在加速。')
  } else if ((station.warmingAcceleration ?? 0) < 0) {
    exhaustion += clamp(Math.abs(station.warmingAcceleration ?? 0) / 1.2, 0, 1) * 0.08
  }

  if ((station.spreadNow ?? 0) >= 6) {
    continuation += clamp(((station.spreadNow ?? 0) - 5) / 5, 0, 1) * 0.14
    supportiveSignals.push('机场当前温露差仍有空间，近地层不算闷，白天混合还能继续。')
  } else {
    exhaustion += clamp((5 - (station.spreadNow ?? 0)) / 5, 0, 1) * 0.12
  }

  if ((station.spreadChange60m ?? 0) > 0) {
    continuation += clamp((station.spreadChange60m ?? 0) / 2, 0, 1) * 0.08
  } else if ((station.spreadChange60m ?? 0) < 0) {
    exhaustion += clamp(Math.abs(station.spreadChange60m ?? 0) / 2, 0, 1) * 0.1
    disruptiveSignals.push('机场温露差近1小时收窄，说明湿化或混合减弱。')
  }

  if ((westernPlain.tempTrend60m ?? 0) > 0) {
    continuation += clamp((westernPlain.tempTrend60m ?? 0) / 2, 0, 1) * 0.14
    supportiveSignals.push('成都西侧平原近1小时继续升温，说明上游暖背景仍在推进。')
  } else if ((westernPlain.tempTrend60m ?? 0) < 0) {
    exhaustion += clamp(Math.abs(westernPlain.tempTrend60m ?? 0) / 1.5, 0, 1) * 0.16
    disruptiveSignals.push('西侧平原率先走弱，后续推升机场的链路在减弱。')
  }

  if ((westernPlain.spreadDeltaVsAnchor ?? 0) > 1) {
    continuation += 0.08
    supportiveSignals.push('西侧平原比机场更干，符合盆地白天干混合继续发展的结构。')
  }

  if ((airportRing.tempTrend60m ?? 0) > 0) {
    continuation += clamp((airportRing.tempTrend60m ?? 0) / 2, 0, 1) * 0.12
    supportiveSignals.push('机场环最近1小时仍在升温，暖量已经传到机场周边。')
  } else if ((airportRing.tempTrend60m ?? 0) < 0) {
    exhaustion += clamp(Math.abs(airportRing.tempTrend60m ?? 0) / 1.5, 0, 1) * 0.14
    disruptiveSignals.push('机场周边代理已经走平或回落，1到3小时继续冲高的把握下降。')
  }

  if ((easternPlain.tempTrend60m ?? 0) > 0 && (airportRing.tempTrend60m ?? 0) > 0) {
    continuation += 0.05
  }

  if ((urbanCore.tempDeltaVsAnchor ?? 0) > 0.8 && (airportRing.tempDeltaVsAnchor ?? 0) <= 0.2) {
    exhaustion += 0.05
    disruptiveSignals.push('城区热岛明显强于机场环，警惕只是城区虚热而非机场真实冲高。')
  }

  if ((northernPlain.tempTrend60m ?? 0) > 0) {
    continuation += 0.04
  }

  if ((station.cloudCodeNow ?? 0) >= 2 || (station.cloudNow ?? 0) >= 70) {
    exhaustion += 0.16
    disruptiveSignals.push('机场上空云量偏高，容易削弱短时辐射增温。')
  }

  if ((station.radiationNow ?? 0) >= 500) {
    continuation += 0.1
    supportiveSignals.push('当前短波辐射较强，日照条件仍支持继续升温。')
  } else if ((station.radiationNow ?? 0) > 0 && (station.radiationNow ?? 0) < 250) {
    exhaustion += 0.08
  }

  if ((station.precip1hNow ?? 0) > 0) {
    exhaustion += 0.2
    disruptiveSignals.push('机场近1小时有降水，升温链通常会被直接打断。')
  }

  if (windowStatus === 'optimal') continuation += 0.08
  if (windowStatus === 'pre_window') continuation += 0.03
  if (windowStatus === 'degraded') exhaustion += 0.1
  if (windowStatus === 'expired') exhaustion += 0.22

  continuation = clamp(continuation, 0, 1)
  exhaustion = clamp(exhaustion, 0, 1)
  const net = clamp(continuation - exhaustion, -1, 1)

  return {
    cityType: 'basin_airport_proxy_chain',
    diagnosticLabel: '成都机场升温链诊断',
    chainBias: classifySignalStrength(net),
    continuationScore: roundOrNull(continuation, 4) ?? 0,
    exhaustionScore: roundOrNull(exhaustion, 4) ?? 0,
    netEdgeScore: roundOrNull(net, 4) ?? 0,
    windowStatus,
    dataSufficiency: {
      anchorWindowCount: anchorRows.length,
      airportRingWindowCount: airportRing.sampleCount,
      westernPlainWindowCount: westernPlain.sampleCount,
      easternPlainWindowCount: easternPlain.sampleCount,
      enoughFor1h:
        station.warmingRate1h !== null &&
        airportRing.tempTrend60m !== null &&
        westernPlain.tempTrend60m !== null,
      enoughFor2h: station.warmingRate2h !== null,
    },
    supportiveSignals,
    disruptiveSignals,
    keyMetrics: {
      anchor_temp_now: station.tempNow,
      anchor_warming_rate_1h: station.warmingRate1h,
      anchor_warming_rate_2h: station.warmingRate2h,
      anchor_acceleration: station.warmingAcceleration,
      anchor_spread_now: station.spreadNow,
      anchor_spread_change_60m: station.spreadChange60m,
      airport_ring_temp_delta_vs_anchor: airportRing.tempDeltaVsAnchor,
      airport_ring_temp_trend_60m: airportRing.tempTrend60m,
      western_plain_temp_trend_60m: westernPlain.tempTrend60m,
      western_plain_spread_delta_vs_anchor: westernPlain.spreadDeltaVsAnchor,
      urban_core_temp_delta_vs_anchor: urbanCore.tempDeltaVsAnchor,
      eastern_plain_temp_trend_60m: easternPlain.tempTrend60m,
      northern_plain_temp_trend_60m: northernPlain.tempTrend60m,
      cloud_now: station.cloudNow,
      radiation_now: station.radiationNow,
      precip_1h_now: station.precip1hNow,
      window_status: windowStatus,
    },
  }
}

function buildChengduProjection(
  anchorRows: WeatherObservationRow[],
  station: ChengduStationTrendState,
  airportRing: ChengduRegionalTrendState,
  westernPlain: ChengduRegionalTrendState,
  chain: ChengduChainAnalysis
): ChengduProjection {
  const currentMaxSoFar = averageNullable(anchorRows.map((row) => row.temp_c ?? null) as Array<number | null>)
    ? Math.max(...anchorRows.map((row) => row.temp_c).filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v)))
    : null
  const currentTemp = station.tempNow
  const continuation = chain.continuationScore
  const exhaustion = chain.exhaustionScore

  let obsGain = 0
  obsGain += clamp((station.warmingRate30m ?? 0) / 1.2, 0, 1.2)
  obsGain += clamp((station.warmingRate1h ?? 0) / 2.2, 0, 1.4)
  obsGain += clamp((westernPlain.tempTrend60m ?? 0) / 1.8, 0, 0.9)
  obsGain += clamp((airportRing.tempTrend60m ?? 0) / 1.8, 0, 0.7)
  obsGain += clamp((station.spreadChange60m ?? 0) / 2.0, 0, 0.4)
  if ((station.radiationNow ?? 0) >= 550) obsGain += 0.35
  if ((station.radiationNow ?? 0) >= 750) obsGain += 0.2
  if ((station.cloudNow ?? 0) >= 70) obsGain -= 0.35
  if ((station.precip1hNow ?? 0) > 0) obsGain -= 0.55

  const windowMultiplier = {
    pre_window: 0.95,
    optimal: 1.0,
    degraded: 0.58,
    expired: 0.2,
  }[chain.windowStatus]

  const rawGain = clamp(obsGain * Math.max(0.2, continuation) * (1 - 0.5 * exhaustion) * windowMultiplier, 0, 5.5)
  const lowGain = clamp(rawGain * (0.35 + 0.22 * continuation) * (1 - 0.5 * exhaustion), 0, 3.5)
  const highGain = clamp(rawGain * (0.72 + 0.2 * continuation) * (1 - 0.15 * exhaustion), lowGain, 6.0)

  const projectedTargetLow = currentMaxSoFar !== null ? currentMaxSoFar + lowGain : null
  const projectedTargetHigh = currentMaxSoFar !== null ? currentMaxSoFar + highGain : null
  const currentBucket = settlementRoundC(currentMaxSoFar)
  const lowBucket = settlementRoundC(projectedTargetLow)
  const highBucket = settlementRoundC(projectedTargetHigh)

  let directionLabel: ChengduProjection['directionLabel'] = 'base-migration'
  if (continuation - exhaustion >= 0.22 && highGain >= 1.2) directionLabel = 'watch-upside'
  if (exhaustion >= continuation || highGain <= 0.5) directionLabel = 'near-exhaustion'

  let confidenceLabel: ChengduProjection['confidenceLabel'] = 'medium'
  if (chain.dataSufficiency.enoughFor1h && Math.abs(chain.netEdgeScore) >= 0.22) confidenceLabel = 'high'
  if (!chain.dataSufficiency.enoughFor1h || Math.abs(chain.netEdgeScore) < 0.1) confidenceLabel = 'low'

  const thesis: string[] = []
  if ((station.warmingRate30m ?? 0) > 0) thesis.push('ZUUU 最近30分钟仍在升温')
  if ((westernPlain.tempTrend60m ?? 0) > 0) thesis.push('西侧平原仍在继续升温')
  if ((airportRing.tempTrend60m ?? 0) > 0) thesis.push('机场环已同步转强')
  if ((station.radiationNow ?? 0) >= 550) thesis.push('当前辐射仍足以支持白天地面加热')
  if ((station.spreadNow ?? 0) >= 6) thesis.push('机场温露差仍支持继续混合增温')
  if (!thesis.length) thesis.push('当前缺少明显的继续升温支撑，更适合先观察')

  const invalidations: string[] = []
  invalidations.push('如果 ZUUU 最近30分钟和1小时升温同时转负，链路失效')
  invalidations.push('如果西侧平原近1小时趋势转负，后续外部推升减弱')
  invalidations.push('如果机场温露差继续收窄且云量快速升高，继续冲高概率下降')
  invalidations.push('如果近1小时出现降水或辐射快速塌陷，升温目标需要下修')

  return {
    currentTempC: currentTemp,
    currentMaxSoFarC: currentMaxSoFar === null ? null : roundOrNull(currentMaxSoFar),
    projectedAdditionalWarmingLowC: roundOrNull(lowGain, 2) ?? 0,
    projectedAdditionalWarmingHighC: roundOrNull(highGain, 2) ?? 0,
    projectedTargetTempLowC: projectedTargetLow === null ? null : roundOrNull(projectedTargetLow, 2),
    projectedTargetTempHighC: projectedTargetHigh === null ? null : roundOrNull(projectedTargetHigh, 2),
    currentSettlementBucket: currentBucket,
    projectedTargetBucketLow: lowBucket,
    projectedTargetBucketHigh: highBucket,
    directionLabel,
    confidenceLabel,
    thesis: thesis.slice(0, 4),
    invalidations: invalidations.slice(0, 4),
  }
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
      station_group: point.groupKey,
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
  const anchorRows = weatherObservationRepository.getObservationsBySourceStation('chengdu', 'metar', 'ZUUU', 24) as WeatherObservationRow[]
  const rowsByKey = Object.fromEntries(
    CHENGDU_GEOVIS_POINTS.map((point) => [
      point.key,
      weatherObservationRepository.getObservationsByLocationKey('chengdu', point.key, 24) as WeatherObservationRow[],
    ])
  ) as Record<string, WeatherObservationRow[]>
  const anchorState = computeStationTrendState(anchorRows)
  const airportRing = buildGroupRegionalState('airport_ring', '机场环', [rowsByKey.shuangliu || [], rowsByKey.zuuu_coord || []], anchorState)
  const westernPlain = buildGroupRegionalState('western_plain', '西侧平原', [rowsByKey.wenjiang || [], rowsByKey.pidu || []], anchorState)
  const urbanCore = buildGroupRegionalState('urban_core', '城区核心', [rowsByKey.chengdu || []], anchorState)
  const easternPlain = buildGroupRegionalState('eastern_plain', '东侧平原', [rowsByKey.longquanyi || [], rowsByKey.jianyang || []], anchorState)
  const northernPlain = buildGroupRegionalState('northern_plain', '北侧平原', [rowsByKey.xindu || []], anchorState)
  const chainAnalysis = buildChengduChainAnalysis(anchorRows, airportRing, westernPlain, urbanCore, easternPlain, northernPlain)
  const projection = buildChengduProjection(anchorRows, anchorState, airportRing, westernPlain, chainAnalysis)
  const chainGroups: ChengduChainGroupView[] = [airportRing, westernPlain, urbanCore, easternPlain, northernPlain].map((item) => ({
    groupKey: item.groupKey,
    groupLabel: item.groupLabel,
    tempNow: item.tempNow,
    dewpointNow: item.dewpointNow,
    spreadNow: item.spreadNow,
    tempTrend60m: item.tempTrend60m,
    tempDeltaVsAnchor: item.tempDeltaVsAnchor,
    spreadDeltaVsAnchor: item.spreadDeltaVsAnchor,
    cloudNow: item.cloudNow,
    radiationNow: item.radiationNow,
    sampleCount: item.sampleCount,
  }))
  const recentRows = weatherObservationRepository.getLatestObservations('chengdu', 8) as Array<Record<string, unknown>>

  console.log('[weather:chengdu] collection success', {
    metarObsTime: metar.obsTime,
    metarTempC: metar.tempC,
    bestProxy: ranked[0]?.proxy || null,
    chainBias: chainAnalysis.chainBias,
    continuationScore: chainAnalysis.continuationScore,
    exhaustionScore: chainAnalysis.exhaustionScore,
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
      proxyFocus: '西侧平原 / 机场环 / 东侧平原',
      strategyNote: 'ZUUU 只作为结算锚点，主体改看西侧平原、机场环、城区核心和东侧平原的滚动传播。',
    },
    metar,
    geovis,
    comparisons,
    bestProxy: ranked[0] || null,
    chainAnalysis,
    projection,
    chainGroups,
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
