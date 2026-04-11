import { checkpoint } from '@/database/db'
import { weatherObservationRepository } from '@/database/repositories/weather-observation-repository'
import { weatherCollectionTaskRepository } from '@/database/repositories/weather-collection-task-repository'

const METAR_URL = 'https://aviationweather.gov/api/data/metar'
const GEOVIS_URL = 'https://api.open.geovisearth.com/v2/cn/area/professional'
const MODEL_URL = 'https://api.open-meteo.com/v1/forecast'
const GEOVIS_TOKEN = process.env.GEOVIS_TOKEN || '1773b5754a36d8f057b2d284bd8030e2'
const CHENGDU_LAT = 30.5785
const CHENGDU_LON = 103.9471
const CHENGDU_PREDICTION_WINDOW_START_HOUR = 11
const CHENGDU_PREDICTION_WINDOW_END_HOUR = 17

const CHENGDU_GEOVIS_POINTS = [
  { key: 'shuangliu', label: '双流', location: 'WTX_CH101270106', groupKey: 'airport_ring', groupLabel: '机场环' },
  { key: 'zuuu_coord', label: 'ZUUU经纬度', location: '103.9471,30.5785', groupKey: 'airport_ring', groupLabel: '机场环' },
  { key: 'chengdu', label: '成都城区', location: 'WTX_CH101270101', groupKey: 'urban_core', groupLabel: '城区核心' },
  { key: 'wenjiang', label: '温江', location: 'WTX_CH101270104', groupKey: 'western_plain', groupLabel: '西侧平原' },
  { key: 'pidu', label: '郫都', location: 'WTX_CH101270107', groupKey: 'western_plain', groupLabel: '西侧平原' },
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

interface OpenMeteoHourly {
  time?: string[]
  temperature_2m?: Array<number | null>
  dew_point_2m?: Array<number | null>
  wind_speed_10m?: Array<number | null>
  wind_direction_10m?: Array<number | null>
  shortwave_radiation?: Array<number | null>
  cloud_cover?: Array<number | null>
}

interface OpenMeteoForecastResponse {
  hourly?: OpenMeteoHourly
}

interface ChengduModelSpec {
  key: string
  label: string
  endpoint: string
  provider: string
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

export interface ChengduModelEnsembleMember {
  modelKey: string
  modelLabel: string
  modelProvider: string
  modelReferenceTime: string | null
  modelPeakTime: string | null
  timeToModelPeak: number | null
  remainingModelWarming: number | null
  modelTempTrend1h: number | null
  modelTempTrend2h: number | null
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
  model: ChengduModelState | null
  geovis: ChengduGeovisSnapshot[]
  comparisons: ChengduComparison[]
  bestProxy: ChengduComparison | null
  modelObservationAlignment: ChengduModelObservationAlignment | null
  shortHorizonProjection: ChengduShortHorizonProjection | null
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

export interface ChengduModelState {
  modelKey: string
  modelLabel: string
  provider: string
  modelReferenceTime: string | null
  modelTempNow: number | null
  modelDewpointNow: number | null
  modelWindSpeedNow: number | null
  modelWindDirNow: number | null
  modelCloudNow: number | null
  modelRadiationNow: number | null
  modelTempPlus1h: number | null
  modelTempPlus2h: number | null
  modelTempPlus3h: number | null
  modelTempTrend1h: number | null
  modelTempTrend2h: number | null
  modelCloudChange1h: number | null
  modelPeakTime: string | null
  timeToModelPeak: number | null
  remainingModelWarming: number | null
  peakTimingLabel: 'peak_likely_passed' | 'near_peak' | 'late_rising_window' | 'still_rising_window' | 'unknown'
  modelObservationTempBias: number | null
  modelObservationCloudBias: number | null
  modelPeakWindowStart?: string | null
  modelPeakWindowEnd?: string | null
  modelConsensusScore?: number | null
  ensembleMembers?: ChengduModelEnsembleMember[]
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

export interface ChengduModelObservationAlignment {
  temp_model_minus_obs: number | null
  dewpoint_model_minus_obs: number | null
  wind_dir_model_vs_obs_diff: number | null
  wind_speed_model_minus_obs: number | null
  cloud_model_minus_obs: number | null
}

export interface ChengduShortHorizonProjection {
  anchor_station: string
  source_model: string
  current_obs_temp_c: number | null
  current_model_temp_c: number | null
  current_bias_c: number | null
  decay_weights: {
    plus1h: number
    plus2h: number
    plus3h: number
  }
  model_temp_plus1h_c: number | null
  model_temp_plus2h_c: number | null
  model_temp_plus3h_c: number | null
  predicted_temp_plus1h_c: number | null
  predicted_temp_plus2h_c: number | null
  predicted_temp_plus3h_c: number | null
  predicted_peak_temp_c: number | null
  predicted_additional_warming_3h_c: number | null
  projected_target_bucket_low: number | null
  projected_target_bucket_high: number | null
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

function parseShanghaiTimeToUtc(value: string) {
  return new Date(`${value}+08:00`)
}

function getShanghaiHour(date: Date) {
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai',
      hour: '2-digit',
      hour12: false,
    }).format(date)
  )
}

export function isChengduPredictionWindow(date: Date = new Date()) {
  const hour = getShanghaiHour(date)
  return hour >= CHENGDU_PREDICTION_WINDOW_START_HOUR && hour < CHENGDU_PREDICTION_WINDOW_END_HOUR
}

export function getChengduPredictionWindowLabel() {
  return `${String(CHENGDU_PREDICTION_WINDOW_START_HOUR).padStart(2, '0')}:00-${String(CHENGDU_PREDICTION_WINDOW_END_HOUR).padStart(2, '0')}:00`
}

function shanghaiDateKey(date: Date) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function isSameShanghaiDay(a: Date, b: Date) {
  return shanghaiDateKey(a) === shanghaiDateKey(b)
}

function filterRowsToShanghaiDay(rows: WeatherObservationRow[], referenceTime: Date) {
  return rows.filter((row) => {
    const base = row.observed_at_local
      ? parseShanghaiTimeToUtc(row.observed_at_local)
      : new Date(row.observed_at_utc)
    return isSameShanghaiDay(base, referenceTime)
  })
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

async function fetchOpenMeteoForecast(endpoint = MODEL_URL) {
  const query = new URLSearchParams({
    latitude: String(CHENGDU_LAT),
    longitude: String(CHENGDU_LON),
    hourly: 'temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,shortwave_radiation,cloud_cover',
    timezone: 'Asia/Shanghai',
    forecast_days: '2',
  })
  const payload = await fetchJson<OpenMeteoForecastResponse>(`${endpoint}?${query.toString()}`)
  return payload.hourly || {}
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

function computeModelTrust(model: ChengduModelState | null) {
  if (!model) return 0.35
  let trust = 0.72
  trust -= clamp(Math.abs(model.modelObservationTempBias ?? 0) / 8, 0, 0.22)
  trust -= clamp(Math.abs(model.modelObservationCloudBias ?? 0) / 100, 0, 0.12)
  return clamp(trust, 0.3, 0.85)
}

function computeChengduModelObservationAlignment(
  anchor: ChengduMetarSnapshot,
  model: ChengduModelState | null
): ChengduModelObservationAlignment | null {
  if (!model) return null
  return {
    temp_model_minus_obs:
      model.modelTempNow !== null && anchor.tempC !== null ? roundOrNull(model.modelTempNow - anchor.tempC) : null,
    dewpoint_model_minus_obs:
      model.modelDewpointNow !== null && anchor.dewpointC !== null
        ? roundOrNull(model.modelDewpointNow - anchor.dewpointC)
        : null,
    wind_dir_model_vs_obs_diff: angularDiff(model.modelWindDirNow, anchor.windDirDeg),
    wind_speed_model_minus_obs:
      model.modelWindSpeedNow !== null && anchor.windSpeedMps !== null
        ? roundOrNull(model.modelWindSpeedNow - anchor.windSpeedMps)
        : null,
    cloud_model_minus_obs:
      model.modelCloudNow !== null ? roundOrNull(model.modelCloudNow - anchor.cloudCode * 33) : null,
  }
}

function buildChengduShortHorizonProjection(
  anchor: ChengduMetarSnapshot,
  model: ChengduModelState | null,
  currentMaxSoFar: number | null
): ChengduShortHorizonProjection | null {
  if (!model) return null

  const currentObs = anchor.tempC
  const currentModel = model.modelTempNow
  const currentBias = currentObs !== null && currentModel !== null ? roundOrNull(currentObs - currentModel) : null
  const decay = { plus1h: 0.85, plus2h: 0.55, plus3h: 0.3 }
  const predict = (base: number | null, weight: number) =>
    base === null || currentBias === null ? null : roundOrNull(base + currentBias * weight)

  const predicted1h = predict(model.modelTempPlus1h, decay.plus1h)
  const predicted2h = predict(model.modelTempPlus2h, decay.plus2h)
  const predicted3h = predict(model.modelTempPlus3h, decay.plus3h)
  const candidatePeak = [currentMaxSoFar, predicted1h, predicted2h, predicted3h].filter(
    (value): value is number => value !== null && Number.isFinite(value)
  )
  const predictedPeak = candidatePeak.length ? roundOrNull(Math.max(...candidatePeak)) : null
  const additional3h =
    predictedPeak !== null && currentMaxSoFar !== null ? roundOrNull(Math.max(0, predictedPeak - currentMaxSoFar)) : null
  const targetBucket = settlementRoundC(predictedPeak)

  return {
    anchor_station: 'ZUUU',
    source_model: model.modelLabel,
    current_obs_temp_c: currentObs,
    current_model_temp_c: currentModel,
    current_bias_c: currentBias,
    decay_weights: decay,
    model_temp_plus1h_c: model.modelTempPlus1h,
    model_temp_plus2h_c: model.modelTempPlus2h,
    model_temp_plus3h_c: model.modelTempPlus3h,
    predicted_temp_plus1h_c: predicted1h,
    predicted_temp_plus2h_c: predicted2h,
    predicted_temp_plus3h_c: predicted3h,
    predicted_peak_temp_c: predictedPeak,
    predicted_additional_warming_3h_c: additional3h,
    projected_target_bucket_low: targetBucket,
    projected_target_bucket_high: targetBucket,
  }
}

function classifyPeakTimingLabel(hoursToPeak: number | null): ChengduModelState['peakTimingLabel'] {
  if (hoursToPeak === null) return 'unknown'
  if (hoursToPeak <= 0) return 'peak_likely_passed'
  if (hoursToPeak <= 1) return 'near_peak'
  if (hoursToPeak <= 3) return 'late_rising_window'
  return 'still_rising_window'
}

function computeSingleModelState(
  spec: ChengduModelSpec,
  hourly: OpenMeteoHourly,
  anchor: ChengduMetarSnapshot
): ChengduModelState | null {
  const times = hourly.time || []
  if (!times.length) return null
  const rows = times.map((time, index) => ({
    time,
    date: parseShanghaiTimeToUtc(time),
    temperature_2m: toNumber(hourly.temperature_2m?.[index]),
    dew_point_2m: toNumber(hourly.dew_point_2m?.[index]),
    wind_speed_10m: toNumber(hourly.wind_speed_10m?.[index]),
    wind_direction_10m: toNumber(hourly.wind_direction_10m?.[index]),
    shortwave_radiation: toNumber(hourly.shortwave_radiation?.[index]),
    cloud_cover: toNumber(hourly.cloud_cover?.[index]),
  }))

  const anchorTime = anchor.obsTime ? new Date(anchor.obsTime) : new Date()
  const dayRows = rows.filter((row) => isSameShanghaiDay(row.date, anchorTime))
  if (!dayRows.length) return null
  const currentRow =
    dayRows
      .filter((row) => row.date.getTime() <= anchorTime.getTime())
      .sort((a, b) => b.date.getTime() - a.date.getTime())[0] || dayRows[0]
  const futureRows = dayRows.filter((row) => row.date.getTime() >= currentRow.date.getTime())
  const peakRow =
    futureRows
      .filter((row) => row.temperature_2m !== null)
      .sort((a, b) => (b.temperature_2m ?? -999) - (a.temperature_2m ?? -999))[0] || currentRow

  const valueAfterHours = (hours: number, key: keyof typeof currentRow) => {
    const target = anchorTime.getTime() + hours * 3600_000
    const row =
      dayRows
        .filter((item) => item.date.getTime() <= target)
        .sort((a, b) => b.date.getTime() - a.date.getTime())[0] || dayRows[dayRows.length - 1]
    const value = row[key]
    return typeof value === 'number' ? value : null
  }

  const modelCloudNow = currentRow.cloud_cover
  return {
    modelKey: spec.key,
    modelLabel: spec.label,
    provider: spec.provider,
    modelReferenceTime: currentRow.time || null,
    modelTempNow: currentRow.temperature_2m,
    modelDewpointNow: currentRow.dew_point_2m,
    modelWindSpeedNow: currentRow.wind_speed_10m,
    modelWindDirNow: currentRow.wind_direction_10m,
    modelCloudNow,
    modelRadiationNow: currentRow.shortwave_radiation,
    modelTempPlus1h: valueAfterHours(1, 'temperature_2m'),
    modelTempPlus2h: valueAfterHours(2, 'temperature_2m'),
    modelTempPlus3h: valueAfterHours(3, 'temperature_2m'),
    modelTempTrend1h:
      currentRow.temperature_2m !== null && valueAfterHours(1, 'temperature_2m') !== null
        ? roundOrNull((valueAfterHours(1, 'temperature_2m') ?? 0) - currentRow.temperature_2m)
        : null,
    modelTempTrend2h:
      currentRow.temperature_2m !== null && valueAfterHours(2, 'temperature_2m') !== null
        ? roundOrNull((valueAfterHours(2, 'temperature_2m') ?? 0) - currentRow.temperature_2m)
        : null,
    modelCloudChange1h:
      modelCloudNow !== null && valueAfterHours(1, 'cloud_cover') !== null
        ? roundOrNull((valueAfterHours(1, 'cloud_cover') ?? 0) - modelCloudNow)
        : null,
    modelPeakTime: peakRow.time || null,
    timeToModelPeak: roundOrNull((peakRow.date.getTime() - anchorTime.getTime()) / 3600_000),
    remainingModelWarming:
      currentRow.temperature_2m !== null && peakRow.temperature_2m !== null
        ? roundOrNull(peakRow.temperature_2m - currentRow.temperature_2m)
        : null,
    peakTimingLabel: classifyPeakTimingLabel(
      peakRow.temperature_2m !== null ? (peakRow.date.getTime() - anchorTime.getTime()) / 3600_000 : null
    ),
    modelObservationTempBias:
      currentRow.temperature_2m !== null && anchor.tempC !== null ? roundOrNull(currentRow.temperature_2m - anchor.tempC) : null,
    modelObservationCloudBias:
      modelCloudNow !== null ? roundOrNull(modelCloudNow - (anchor.cloudCode * 33)) : null,
  }
}

async function fetchChengduModelState(anchor: ChengduMetarSnapshot): Promise<ChengduModelState | null> {
  const specs: ChengduModelSpec[] = [
    {
      key: 'ecmwf_ifs',
      label: 'ECMWF IFS',
      endpoint: 'https://api.open-meteo.com/v1/ecmwf',
      provider: 'open-meteo_ecmwf-ifs',
    },
    {
      key: 'gem_global',
      label: 'Environment Canada GEM',
      endpoint: 'https://api.open-meteo.com/v1/gem',
      provider: 'open-meteo_gem',
    },
    {
      key: 'gfs_global',
      label: 'NOAA GFS',
      endpoint: 'https://api.open-meteo.com/v1/gfs',
      provider: 'open-meteo_gfs',
    },
  ]

  const members = (
    await Promise.all(
      specs.map(async (spec) => {
        const hourly = await fetchOpenMeteoForecast(spec.endpoint)
        return computeSingleModelState(spec, hourly, anchor)
      })
    )
  ).filter((item): item is ChengduModelState => item !== null)

  if (!members.length) return null

  const primary = members[0]
  const peakTimes = members
    .map((item) => (item.modelPeakTime ? new Date(item.modelPeakTime) : null))
    .filter((item): item is Date => item !== null)
  const hoursToPeak = members.map((item) => item.timeToModelPeak).filter((item): item is number => item !== null)
  const remaining = members
    .map((item) => item.remainingModelWarming)
    .filter((item): item is number => item !== null)
  const trend1 = members.map((item) => item.modelTempTrend1h).filter((item): item is number => item !== null)
  const trend2 = members.map((item) => item.modelTempTrend2h).filter((item): item is number => item !== null)
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const medianDate = (values: Date[]) => {
    const sorted = [...values].sort((a, b) => a.getTime() - b.getTime())
    return sorted[Math.floor(sorted.length / 2)] || null
  }
  const peakStart = peakTimes.length ? new Date(Math.min(...peakTimes.map((item) => item.getTime()))) : null
  const peakEnd = peakTimes.length ? new Date(Math.max(...peakTimes.map((item) => item.getTime()))) : null
  const consensusPeak = peakTimes.length ? medianDate(peakTimes) : null
  const spanHours = peakStart && peakEnd ? (peakEnd.getTime() - peakStart.getTime()) / 3600_000 : null

  return {
    ...primary,
    modelKey: 'multi_model_consensus',
    modelLabel: 'Multi-model consensus',
    provider: 'open-meteo_multi_model',
    timeToModelPeak: hoursToPeak.length ? roundOrNull(median(hoursToPeak)) : null,
    modelPeakTime: consensusPeak?.toISOString() ?? primary.modelPeakTime,
    remainingModelWarming: remaining.length ? roundOrNull(average(remaining)) : null,
    modelTempTrend1h: trend1.length ? roundOrNull(average(trend1)) : null,
    modelTempTrend2h: trend2.length ? roundOrNull(average(trend2)) : null,
    modelPeakWindowStart: peakStart?.toISOString() ?? null,
    modelPeakWindowEnd: peakEnd?.toISOString() ?? null,
    modelConsensusScore:
      spanHours === null ? null : roundOrNull(Math.max(0, Math.min(1, 1 - spanHours / 3)), 4),
    peakTimingLabel: hoursToPeak.length ? classifyPeakTimingLabel(median(hoursToPeak)) : 'unknown',
    ensembleMembers: members.map((item) => ({
      modelKey: item.modelKey,
      modelLabel: item.modelLabel,
      modelProvider: item.provider,
      modelReferenceTime: item.modelReferenceTime,
      modelPeakTime: item.modelPeakTime,
      timeToModelPeak: item.timeToModelPeak,
      remainingModelWarming: item.remainingModelWarming,
      modelTempTrend1h: item.modelTempTrend1h,
      modelTempTrend2h: item.modelTempTrend2h,
    })),
  }
}

function deriveWindowStatus(localIso: string | null): 'pre_window' | 'optimal' | 'degraded' | 'expired' {
  return getWindowStatus(localIso)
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
  model: ChengduModelState | null,
  airportRing: ChengduRegionalTrendState,
  westernPlain: ChengduRegionalTrendState,
  urbanCore: ChengduRegionalTrendState
): ChengduChainAnalysis {
  const station = computeStationTrendState(anchorRows)
  const windowStatus = deriveWindowStatus(station.obsTime)

  let continuation = 0
  let exhaustion = 0
  const supportiveSignals: string[] = []
  const disruptiveSignals: string[] = []

  if ((station.warmingRate1h ?? 0) > 0) {
    continuation += clamp((station.warmingRate1h ?? 0) / 3, 0, 1) * 0.36
    supportiveSignals.push('ZUUU 最近1小时仍在升温，机场锚点本身没有停。')
  } else if ((station.warmingRate1h ?? 0) < 0) {
    exhaustion += clamp(Math.abs(station.warmingRate1h ?? 0) / 1.5, 0, 1) * 0.38
    disruptiveSignals.push('ZUUU 最近1小时转弱或回落，升温链有衰竭迹象。')
  }

  if ((station.warmingRate2h ?? 0) > 0) {
    continuation += clamp((station.warmingRate2h ?? 0) / 2, 0, 1) * 0.06
  }
  if ((station.warmingAcceleration ?? 0) > 0) {
    continuation += clamp((station.warmingAcceleration ?? 0) / 1.2, 0, 1) * 0.04
    supportiveSignals.push('锚点最近一个有效短窗升温速度仍偏强。')
  } else if ((station.warmingAcceleration ?? 0) < 0) {
    exhaustion += clamp(Math.abs(station.warmingAcceleration ?? 0) / 1.2, 0, 1) * 0.05
  }

  if ((station.spreadNow ?? 0) >= 6) {
    continuation += clamp(((station.spreadNow ?? 0) - 5) / 5, 0, 1) * 0.16
    supportiveSignals.push('机场当前温露差仍有空间，近地层不算闷，白天混合还能继续。')
  } else {
    exhaustion += clamp((5 - (station.spreadNow ?? 0)) / 5, 0, 1) * 0.14
  }

  if ((station.spreadChange60m ?? 0) > 0) {
    continuation += clamp((station.spreadChange60m ?? 0) / 2, 0, 1) * 0.05
  } else if ((station.spreadChange60m ?? 0) < 0) {
    exhaustion += clamp(Math.abs(station.spreadChange60m ?? 0) / 2, 0, 1) * 0.08
    disruptiveSignals.push('机场温露差近1小时收窄，说明湿化或混合减弱。')
  }

  if ((westernPlain.tempTrend60m ?? 0) > 0) {
    continuation += clamp((westernPlain.tempTrend60m ?? 0) / 2, 0, 1) * 0.18
    supportiveSignals.push('成都西侧平原近1小时继续升温，说明上游暖背景仍在推进。')
  } else if ((westernPlain.tempTrend60m ?? 0) < 0) {
    exhaustion += clamp(Math.abs(westernPlain.tempTrend60m ?? 0) / 1.5, 0, 1) * 0.2
    disruptiveSignals.push('西侧平原率先走弱，后续推升机场的链路在减弱。')
  }

  if ((westernPlain.spreadDeltaVsAnchor ?? 0) > 1) {
    continuation += 0.06
    supportiveSignals.push('西侧平原比机场更干，符合盆地白天干混合继续发展的结构。')
  }

  if ((airportRing.tempTrend60m ?? 0) > 0) {
    continuation += clamp((airportRing.tempTrend60m ?? 0) / 2, 0, 1) * 0.16
    supportiveSignals.push('机场环最近1小时仍在升温，暖量已经传到机场周边。')
  } else if ((airportRing.tempTrend60m ?? 0) < 0) {
    exhaustion += clamp(Math.abs(airportRing.tempTrend60m ?? 0) / 1.5, 0, 1) * 0.18
    disruptiveSignals.push('机场周边代理已经走平或回落，1到3小时继续冲高的把握下降。')
  }

  if ((urbanCore.tempDeltaVsAnchor ?? 0) > 0.8 && (airportRing.tempDeltaVsAnchor ?? 0) <= 0.2) {
    exhaustion += 0.03
    disruptiveSignals.push('城区热岛明显强于机场环，警惕只是城区虚热而非机场真实冲高。')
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

  if ((model?.remainingModelWarming ?? 0) > 0 && (model?.timeToModelPeak ?? 0) > 0) {
    const trust = computeModelTrust(model)
    continuation += clamp((model?.remainingModelWarming ?? 0) / 4, 0, 1) * 0.2 * trust
  } else {
    exhaustion += 0.05
  }

  if (model?.peakTimingLabel === 'peak_likely_passed') {
    exhaustion += 0.12
    disruptiveSignals.push('多模型峰值时间已贴近或略早于当前时刻，后续再冲高的模型把握下降。')
  } else if (model?.peakTimingLabel === 'near_peak') {
    exhaustion += 0.06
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
      easternPlainWindowCount: 0,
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
      eastern_plain_temp_trend_60m: null,
      northern_plain_temp_trend_60m: null,
      cloud_now: station.cloudNow,
      radiation_now: station.radiationNow,
      precip_1h_now: station.precip1hNow,
      model_remaining_warming: model?.remainingModelWarming ?? null,
      model_time_to_peak: model?.timeToModelPeak ?? null,
      model_temp_trend_1h: model?.modelTempTrend1h ?? null,
      window_status: windowStatus,
    },
  }
}

function buildChengduProjection(
  anchorRows: WeatherObservationRow[],
  station: ChengduStationTrendState,
  model: ChengduModelState | null,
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
  const modelTrust = computeModelTrust(model)

  let obsGain = 0
  obsGain += clamp((station.warmingRate30m ?? 0) / 1.2, 0, 1.0)
  obsGain += clamp((station.warmingRate1h ?? 0) / 2.2, 0, 1.5)
  obsGain += clamp((westernPlain.tempTrend60m ?? 0) / 1.8, 0, 1.0)
  obsGain += clamp((airportRing.tempTrend60m ?? 0) / 1.8, 0, 0.9)
  obsGain += clamp((station.spreadChange60m ?? 0) / 2.0, 0, 0.25)
  if ((station.radiationNow ?? 0) >= 600) obsGain += 0.28
  if ((station.cloudNow ?? 0) >= 70) obsGain -= 0.3
  if ((station.precip1hNow ?? 0) > 0) obsGain -= 0.55

  const windowMultiplier = {
    pre_window: 0.95,
    optimal: 1.0,
    degraded: 0.58,
    expired: 0.2,
  }[chain.windowStatus]

  const modelGain =
    (model?.remainingModelWarming ?? 0) > 0 && (model?.timeToModelPeak ?? 0) > 0
      ? (model?.remainingModelWarming ?? 0) * (0.45 + 0.55 * modelTrust) * Math.max(0.25, continuation) * windowMultiplier
      : 0
  const rawGain = clamp(obsGain * Math.max(0.2, continuation) * (1 - 0.5 * exhaustion) * windowMultiplier + modelGain, 0, 6.5)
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
  if ((station.warmingRate30m ?? 0) > 0) thesis.push('ZUUU 最近一个有效短窗仍在升温')
  if ((westernPlain.tempTrend60m ?? 0) > 0) thesis.push('西侧平原仍在继续升温')
  if ((airportRing.tempTrend60m ?? 0) > 0) thesis.push('机场环已同步转强')
  if ((station.radiationNow ?? 0) >= 550) thesis.push('当前辐射仍足以支持白天地面加热')
  if ((station.spreadNow ?? 0) >= 6) thesis.push('机场温露差仍支持继续混合增温')
  if ((model?.remainingModelWarming ?? 0) > 0.5 && (model?.timeToModelPeak ?? 9) <= 4) {
    thesis.push(`NWP 仍给出约 ${model?.remainingModelWarming?.toFixed(1)}°C 的剩余升温空间`)
  }
  if (!thesis.length) thesis.push('当前缺少明显的继续升温支撑，更适合先观察')

  const invalidations: string[] = []
  invalidations.push('如果 ZUUU 最近一个有效短窗和1小时升温同时转负，链路失效')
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
  const [metar, ...geovis] = await Promise.all([
    fetchMetar(),
    ...CHENGDU_GEOVIS_POINTS.map((point) => fetchGeovisPoint(point)),
  ])
  const model = await fetchChengduModelState(metar)
  const comparisons = geovis.map((point) => buildComparison(metar, point))
  const ranked = [...comparisons].sort((a, b) => scoreComparison(a) - scoreComparison(b))
  persistChengduSnapshot(metar, geovis)
  const referenceTime = metar.obsTime ? new Date(metar.obsTime) : new Date()
  const anchorRows = filterRowsToShanghaiDay(
    weatherObservationRepository.getObservationsBySourceStation('chengdu', 'metar', 'ZUUU', 24) as WeatherObservationRow[],
    referenceTime
  ) as WeatherObservationRow[]
  const rowsByKey = Object.fromEntries(
    CHENGDU_GEOVIS_POINTS.map((point) => [
      point.key,
      filterRowsToShanghaiDay(
        weatherObservationRepository.getObservationsByLocationKey('chengdu', point.key, 24) as WeatherObservationRow[],
        referenceTime
      ) as WeatherObservationRow[],
    ])
  ) as Record<string, WeatherObservationRow[]>
  const anchorState = computeStationTrendState(anchorRows)
  const currentMaxSoFar = averageNullable(anchorRows.map((row) => row.temp_c ?? null) as Array<number | null>)
    ? Math.max(...anchorRows.map((row) => row.temp_c).filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v)))
    : null
  const airportRing = buildGroupRegionalState('airport_ring', '机场环', [rowsByKey.shuangliu || [], rowsByKey.zuuu_coord || []], anchorState)
  const westernPlain = buildGroupRegionalState('western_plain', '西侧平原', [rowsByKey.wenjiang || [], rowsByKey.pidu || []], anchorState)
  const urbanCore = buildGroupRegionalState('urban_core', '城区核心', [rowsByKey.chengdu || []], anchorState)
  const modelObservationAlignment = computeChengduModelObservationAlignment(metar, model)
  const shortHorizonProjection = buildChengduShortHorizonProjection(metar, model, currentMaxSoFar)
  const chainAnalysis = buildChengduChainAnalysis(anchorRows, model, airportRing, westernPlain, urbanCore)
  const projection = buildChengduProjection(anchorRows, anchorState, model, airportRing, westernPlain, chainAnalysis)
  const chainGroups: ChengduChainGroupView[] = [airportRing, westernPlain, urbanCore].map((item) => ({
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
    modelPeakTime: model?.modelPeakTime || null,
    modelRemainingWarming: model?.remainingModelWarming || null,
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
      proxyFocus: '西侧平原 / 机场环',
      strategyNote: 'ZUUU 作为结算锚点，核心只看西侧平原推进、机场环同步和多模型峰值窗口，城区读数仅作轻参考。',
    },
    metar,
    model,
    geovis,
    comparisons,
    bestProxy: ranked[0] || null,
    modelObservationAlignment,
    shortHorizonProjection,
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

export function ensureChengduWeatherTask(options?: { enabled?: boolean; intervalMinutes?: number; note?: string }) {
  weatherCollectionTaskRepository.upsertTask({
    city_key: 'chengdu',
    city_name: 'Chengdu',
    collector_key: 'chengdu',
    enabled: options?.enabled ?? true,
    interval_minutes: options?.intervalMinutes ?? 15,
    note: options?.note ?? '成都天气升温链采集任务',
  })
}
