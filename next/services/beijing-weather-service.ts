export const BEIJING_CITY_KEY = 'beijing'
export const BEIJING_CITY_NAME = 'Beijing'
export const BEIJING_STATION_ID = 'ZBAA'
export const BEIJING_STATION_NAME = 'Beijing Capital International Airport'
export const BEIJING_TIMEZONE = 'Asia/Shanghai'

type BeijingWindowStatus = 'pre_window' | 'optimal' | 'degraded' | 'expired'
type BeijingChainBias = 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data'

type MetarCloudLayer = {
  cover?: string
}

type MetarRecord = {
  icaoId?: string
  obsTime?: number
  temp?: number
  dewp?: number
  wdir?: number | string
  wspd?: number
  wgst?: number
  wxString?: string
  clouds?: MetarCloudLayer[]
}

type OpenMeteoHourly = {
  time?: string[]
  temperature_2m?: Array<number | null>
  dew_point_2m?: Array<number | null>
  wind_speed_10m?: Array<number | null>
  wind_direction_10m?: Array<number | null>
  shortwave_radiation?: Array<number | null>
  cloud_cover?: Array<number | null>
}

type OpenMeteoForecastResponse = {
  hourly?: OpenMeteoHourly
}

type HistoryPoint = {
  time: Date
  tempC: number | null
  dewpointC: number | null
  windDir: number | null
  windSpd: number | null
  windGust: number | null
  cloudCode: number | null
  weather: string | null
}

type StationMeta = {
  name: string
  lat: number
  lon: number
  zone: 'anchor' | 'south_plain' | 'east_plain' | 'northwest_mountain' | 'north_mountain'
  priority: number
}

type BeijingModelMember = {
  model_key: string
  model_label: string
  model_provider: string
  model_reference_time: string | null
  model_peak_time: string | null
  time_to_model_peak: number | null
  remaining_model_warming: number | null
  model_temp_trend_1h: number | null
  model_temp_trend_2h: number | null
  model_temp_plus1h?: number | null
  model_temp_plus2h?: number | null
  model_temp_plus3h?: number | null
}

type BeijingSingleModelState = Omit<
  BeijingModelState,
  'model_peak_window_start' | 'model_peak_window_end' | 'model_consensus_score' | 'peak_timing_label' | 'ensemble_members'
>

type BeijingModelState = BeijingModelMember & {
  model_temp_now: number | null
  model_dewpoint_now: number | null
  model_wind_speed_now: number | null
  model_wind_dir_now: number | null
  model_cloud_now: number | null
  model_radiation_now: number | null
  model_temp_plus1h: number | null
  model_temp_plus2h: number | null
  model_temp_plus3h: number | null
  model_peak_window_start: string | null
  model_peak_window_end: string | null
  model_consensus_score: number | null
  peak_timing_label: string | null
  ensemble_members: BeijingModelMember[]
}

type BeijingShortHorizonProjection = {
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
  current_settlement_bucket_floor: number | null
  projected_target_bucket_low: number | null
  projected_target_bucket_high: number | null
}

type BeijingStationState = {
  obs_time: string
  temp_now: number | null
  dewpoint_now: number | null
  spread_now: number | null
  warming_rate_1h: number | null
  warming_rate_2h: number | null
  warming_acceleration: number | null
  dewpoint_change_60m: number | null
  spread_change_60m: number | null
  wind_dir_now: number | null
  wind_speed_now: number | null
  cloud_code_now: number | null
  current_max_so_far: number | null
  distance_above_morning_base: number | null
  weather_now: string | null
}

type BeijingNeighborSnapshot = {
  station_id: string
  name: string
  zone: StationMeta['zone']
  distance_km: number
  bearing_from_city: number
  temp_now: number | null
  dewpoint_now: number | null
  spread_now: number | null
  temp_trend_60m: number | null
  wind_dir_now: number | null
  wind_spd_now: number | null
  cloud_code_now: number | null
  weather_now: string | null
}

type BeijingNeighborGroupState = {
  station_ids: string[]
  station_count: number
  temp_mean: number | null
  temp_min: number | null
  temp_max: number | null
  temp_delta_mean_vs_city: number | null
  dewpoint_mean: number | null
  dewpoint_delta_mean_vs_city: number | null
  spread_mean: number | null
  spread_delta_mean_vs_city: number | null
  temp_trend_60m_mean: number | null
  temp_trend_60m_min: number | null
  temp_trend_60m_max: number | null
  wind_alignment_mean: number | null
  cloud_code_mean: number | null
  cloud_code_max: number | null
  weather_codes_present: string[]
}

type BeijingNeighborStates = {
  selectionMeta: {
    city_wind_dir_now: number | null
    inflow_bearing: number | null
    primary_candidates: Array<Record<string, number | string | null>>
    secondary_candidates: Array<Record<string, number | string | null>>
    mountain_candidates: Array<Record<string, number | string | null>>
  }
  coreNeighborState: BeijingNeighborGroupState
  primaryUpwindState: BeijingNeighborGroupState
  secondaryUpwindState: BeijingNeighborGroupState
  mountainState: BeijingNeighborGroupState
  primaryUpwindStations: BeijingNeighborSnapshot[]
  secondaryUpwindStations: BeijingNeighborSnapshot[]
  mountainStations: BeijingNeighborSnapshot[]
}

export type BeijingWeatherBundle = {
  oracle: {
    cityKey: string
    cityName: string
    stationId: string
    stationName: string
    latestTime: string
    analysisContext: {
      local_time: string
      window_status: BeijingWindowStatus
      analysis_mode: 'early_day' | 'daytime_heating' | 'late_day'
      degrade_after_hour: number
      stop_after_hour: number
      hours_to_model_peak: number | null
      model_peak_timing_label: string | null
      model_peak_window_start: string | null
      model_peak_window_end: string | null
      model_consensus_score: number | null
      note: string
      anchor_station: string
    }
    settlementContext: {
      market_anchor_station: string
      market_anchor_name: string
      oracle_rounding_rule: string
      anchor_temp_now_rounded: number | null
      current_high_c: number | null
      current_high_c_rounded: number | null
      current_bracket: number[]
      next_whole_degree_target: number | null
      distance_to_next_whole_degree: number | null
      next_bracket_if_breaks: number[]
      settlement_risk_window: BeijingWindowStatus
    }
    facts: {
      stationState: BeijingStationState
      neighborStates: BeijingNeighborStates
      modelState: BeijingModelState | null
      modelObservationAlignment: {
        temp_model_minus_obs: number | null
        dewpoint_model_minus_obs: number | null
        wind_dir_model_vs_obs_diff: number | null
        wind_speed_model_minus_obs: number | null
        cloud_model_minus_obs: number | null
      } | null
      shortHorizonProjection: BeijingShortHorizonProjection | null
    }
    citySpecificAnalysis: {
      cityType: string
      diagnosticLabel: string
      chainBias: BeijingChainBias
      supportiveSignals: string[]
      disruptiveSignals: string[]
      keyMetrics: Record<string, number | string | boolean | null>
      summary: string
    }
    stationReadings: Array<{
      icao: string
      name: string
      role: StationMeta['zone']
      temp: number | null
      dewpoint: number | null
      windDir: number | null
      windSpd: number | null
      weather: string | null
      cloudCode: number | null
    }>
  }
  signalSummary: {
    weather_scores: {
      continuation_score: number
      exhaustion_score: number
      net_edge_score: number
      model_trust_score: number
    }
    peak_window_projection: {
      current_temp_c: number | null
      current_max_so_far_c: number | null
      projected_additional_warming_low_c: number
      projected_additional_warming_high_c: number
      projected_target_temp_low_c: number | null
      projected_target_temp_high_c: number | null
      projected_target_bucket_low: number | null
      projected_target_bucket_high: number | null
      current_settlement_bucket: number | null
      peak_anchor_time: string | null
      hours_to_peak_anchor: number | null
      peak_window_start: string | null
      peak_window_end: string | null
      peak_timing_label: string | null
      model_consensus_score: number | null
      ensemble_members: BeijingModelMember[]
    }
    short_horizon_projection: BeijingShortHorizonProjection | null
    thesis: string[]
    invalidations: string[]
  }
  chainGroups: Array<{
    groupKey: string
    groupLabel: string
    stationCount: number
    stationIds: string[]
    tempMean: number | null
    dewpointMean: number | null
    spreadMean: number | null
    tempDeltaVsAnchor: number | null
    dewpointDeltaVsAnchor: number | null
    tempTrend60mMean: number | null
    cloudCodeMean: number | null
  }>
}

const METAR_URL = 'https://aviationweather.gov/api/data/metar'
const MODEL_SPECS = [
  { key: 'ecmwf_ifs', label: 'ECMWF IFS', endpoint: 'https://api.open-meteo.com/v1/ecmwf', provider: 'open-meteo_ecmwf-ifs' },
  { key: 'gem_global', label: 'Environment Canada GEM', endpoint: 'https://api.open-meteo.com/v1/gem', provider: 'open-meteo_gem' },
  { key: 'gfs_global', label: 'NOAA GFS', endpoint: 'https://api.open-meteo.com/v1/gfs', provider: 'open-meteo_gfs' },
] as const

const STATION_META: Record<string, StationMeta> = {
  ZBAA: { name: 'Beijing Capital', lat: 40.08, lon: 116.58, zone: 'anchor', priority: 10 },
  ZBAD: { name: 'Beijing Daxing', lat: 39.51, lon: 116.41, zone: 'south_plain', priority: 9 },
  ZBTJ: { name: 'Tianjin', lat: 39.12, lon: 117.35, zone: 'east_plain', priority: 8 },
  ZBSJ: { name: 'Shijiazhuang', lat: 38.28, lon: 114.7, zone: 'south_plain', priority: 8 },
  ZBTK: { name: 'Zhangjiakou', lat: 40.74, lon: 114.93, zone: 'northwest_mountain', priority: 9 },
  ZBHH: { name: 'Hohhot', lat: 40.85, lon: 111.82, zone: 'north_mountain', priority: 4 },
}

const NEARBY_STATIONS = Object.keys(STATION_META).filter((id) => id !== BEIJING_STATION_ID)
const CORE_ZONES = new Set<StationMeta['zone']>(['south_plain', 'east_plain'])
const MOUNTAIN_ZONES = new Set<StationMeta['zone']>(['northwest_mountain', 'north_mountain'])
const PRIMARY_ANGLE_LIMIT = 45
const SECONDARY_ANGLE_LIMIT = 80
const PRIMARY_RADIUS_KM = 250
const SECONDARY_RADIUS_KM = 350
const DEGRADE_HOUR = 15.5
const STOP_HOUR = 17

const TZ_FORMATTER = new Intl.DateTimeFormat('sv-SE', {
  timeZone: BEIJING_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
const round = (value: number | null, digits = 2) => (value === null || !Number.isFinite(value) ? null : Number(value.toFixed(digits)))
const settlementRound = (value: number | null) => (value === null ? null : Math.round(value))

function parseLocalParts(date: Date) {
  const parts = TZ_FORMATTER.formatToParts(date)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0')
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  }
}

function sameLocalDay(a: Date, b: Date) {
  const aa = parseLocalParts(a)
  const bb = parseLocalParts(b)
  return aa.year === bb.year && aa.month === bb.month && aa.day === bb.day
}

function toLocalIso(date: Date) {
  const parts = parseLocalParts(date)
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}:${String(parts.second).padStart(2, '0')}`
}

function localIsoToUtc(localIsoLike: string) {
  const [datePart, timePart = '00:00'] = localIsoLike.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute] = timePart.split(':').map(Number)
  let utcMillis = Date.UTC(year, month - 1, day, hour, minute, 0)
  for (let i = 0; i < 3; i += 1) {
    const parts = TZ_FORMATTER.formatToParts(new Date(utcMillis))
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0')
    const actual = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
    const desired = Date.UTC(year, month - 1, day, hour, minute, 0)
    const diff = desired - actual
    utcMillis += diff
    if (diff === 0) break
  }
  return new Date(utcMillis)
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { 'User-Agent': 'poly-lite-weather/0.1' }, next: { revalidate: 0 } })
  if (!response.ok) throw new Error(`Request failed: ${response.status} ${response.statusText} ${url}`)
  return (await response.json()) as T
}

const num = (value: unknown) => (value === null || value === undefined || value === '' || value === 'M' || value === 'VRB' ? null : Number.isFinite(Number(value)) ? Number(value) : null)

function cloudCode(clouds: MetarCloudLayer[] | undefined) {
  if (!clouds?.length) return 0
  const covers = clouds.map((layer) => layer.cover)
  if (covers.includes('OVC')) return 3
  if (covers.includes('BKN')) return 2
  if (covers.includes('SCT')) return 1
  return 0
}

function angularDiff(a: number | null, b: number | null) {
  if (a === null || b === null) return null
  const diff = Math.abs(a - b) % 360
  return Math.min(diff, 360 - diff)
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const radiusKm = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const phi1 = (lat1 * Math.PI) / 180
  const phi2 = (lat2 * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLon / 2) ** 2
  return 2 * radiusKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function bearingDegrees(lat1: number, lon1: number, lat2: number, lon2: number) {
  const phi1 = (lat1 * Math.PI) / 180
  const phi2 = (lat2 * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const y = Math.sin(dLon) * Math.cos(phi2)
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon)
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360
}

function selectAtOrBefore(rows: HistoryPoint[], target: Date) {
  let selected: HistoryPoint | null = null
  for (const row of rows) {
    if (row.time.getTime() <= target.getTime()) selected = row
    else break
  }
  return selected
}

function valueNMinutesAgo(rows: HistoryPoint[], field: keyof HistoryPoint, minutes: number) {
  if (!rows.length) return null
  const target = new Date(rows[rows.length - 1].time.getTime() - minutes * 60_000)
  return selectAtOrBefore(rows, target)?.[field] ?? null
}

async function fetchMetarNetwork() {
  const query = new URLSearchParams({
    ids: Object.keys(STATION_META).join(','),
    format: 'json',
    hours: '24',
  })
  const payload = await fetchJson<MetarRecord[]>(`${METAR_URL}?${query.toString()}`)
  const now = new Date()
  const history: Record<string, HistoryPoint[]> = Object.fromEntries(Object.keys(STATION_META).map((id) => [id, [] as HistoryPoint[]]))
  const latestByStation = new Map<string, MetarRecord>()

  for (const obs of payload) {
    const stationId = obs.icaoId
    if (!stationId || !STATION_META[stationId]) continue
    if (!latestByStation.has(stationId)) latestByStation.set(stationId, obs)
    const obsTime = obs.obsTime
    const temp = num(obs.temp)
    if (obsTime === null || obsTime === undefined || temp === null) continue
    const time = new Date(Number(obsTime) * 1000)
    if (!sameLocalDay(time, now)) continue
    history[stationId].push({
      time,
      tempC: temp,
      dewpointC: num(obs.dewp),
      windDir: typeof obs.wdir === 'string' && obs.wdir === 'VRB' ? null : num(obs.wdir),
      windSpd: num(obs.wspd),
      windGust: num(obs.wgst),
      cloudCode: cloudCode(obs.clouds),
      weather: obs.wxString ?? null,
    })
  }

  for (const stationId of Object.keys(history)) {
    history[stationId] = history[stationId].sort((a, b) => a.time.getTime() - b.time.getTime())
  }

  return { history, latestByStation }
}

function computeStationState(rows: HistoryPoint[]): BeijingStationState {
  const latest = rows[rows.length - 1]
  const tempNow = latest.tempC
  const dewNow = latest.dewpointC
  const temp30 = valueNMinutesAgo(rows, 'tempC', 30) as number | null
  const temp60 = valueNMinutesAgo(rows, 'tempC', 60) as number | null
  const temp120 = valueNMinutesAgo(rows, 'tempC', 120) as number | null
  const dew60 = valueNMinutesAgo(rows, 'dewpointC', 60) as number | null
  const spreadNow = tempNow !== null && dewNow !== null ? tempNow - dewNow : null
  const spread60 = temp60 !== null && dew60 !== null ? temp60 - dew60 : null
  const last30 = tempNow !== null && temp30 !== null ? tempNow - temp30 : null
  const prev30 = temp30 !== null && temp60 !== null ? temp30 - temp60 : null
  const morningRows = rows.filter((row) => {
    const hour = parseLocalParts(row.time).hour
    return hour >= 8 && hour <= 10
  })
  const morningBase =
    morningRows.length > 0
      ? morningRows.reduce((sum, row) => sum + (row.tempC ?? 0), 0) / morningRows.filter((row) => row.tempC !== null).length
      : rows[0]?.tempC ?? null
  const currentMax = rows.reduce((max, row) => (row.tempC !== null ? Math.max(max, row.tempC) : max), -999)

  return {
    obs_time: latest.time.toISOString(),
    temp_now: tempNow,
    dewpoint_now: dewNow,
    spread_now: round(spreadNow),
    warming_rate_1h: tempNow !== null && temp60 !== null ? round(tempNow - temp60) : null,
    warming_rate_2h: tempNow !== null && temp120 !== null ? round((tempNow - temp120) / 2) : null,
    warming_acceleration: last30 !== null && prev30 !== null ? round(last30 - prev30) : null,
    dewpoint_change_60m: dewNow !== null && dew60 !== null ? round(dewNow - dew60) : null,
    spread_change_60m: spreadNow !== null && spread60 !== null ? round(spreadNow - spread60) : null,
    wind_dir_now: latest.windDir,
    wind_speed_now: latest.windSpd,
    cloud_code_now: latest.cloudCode,
    current_max_so_far: currentMax === -999 ? null : round(currentMax),
    distance_above_morning_base: tempNow !== null && morningBase !== null ? round(tempNow - morningBase) : null,
    weather_now: latest.weather,
  }
}

function buildNeighborSnapshot(stationId: string, rows: HistoryPoint[]): BeijingNeighborSnapshot | null {
  if (!rows.length) return null
  const latest = rows[rows.length - 1]
  const temp60 = valueNMinutesAgo(rows, 'tempC', 60) as number | null
  const meta = STATION_META[stationId]
  return {
    station_id: stationId,
    name: meta.name,
    zone: meta.zone,
    distance_km: round(haversineKm(STATION_META[BEIJING_STATION_ID].lat, STATION_META[BEIJING_STATION_ID].lon, meta.lat, meta.lon), 1) ?? 0,
    bearing_from_city: round(bearingDegrees(STATION_META[BEIJING_STATION_ID].lat, STATION_META[BEIJING_STATION_ID].lon, meta.lat, meta.lon), 1) ?? 0,
    temp_now: latest.tempC,
    dewpoint_now: latest.dewpointC,
    spread_now: latest.tempC !== null && latest.dewpointC !== null ? round(latest.tempC - latest.dewpointC) : null,
    temp_trend_60m: latest.tempC !== null && temp60 !== null ? round(latest.tempC - temp60) : null,
    wind_dir_now: latest.windDir,
    wind_spd_now: latest.windSpd,
    cloud_code_now: latest.cloudCode,
    weather_now: latest.weather,
  }
}

function summarizeStationGroup(stations: BeijingNeighborSnapshot[], cityState: BeijingStationState): BeijingNeighborGroupState {
  if (!stations.length) {
    return {
      station_ids: [],
      station_count: 0,
      temp_mean: null,
      temp_min: null,
      temp_max: null,
      temp_delta_mean_vs_city: null,
      dewpoint_mean: null,
      dewpoint_delta_mean_vs_city: null,
      spread_mean: null,
      spread_delta_mean_vs_city: null,
      temp_trend_60m_mean: null,
      temp_trend_60m_min: null,
      temp_trend_60m_max: null,
      wind_alignment_mean: null,
      cloud_code_mean: null,
      cloud_code_max: null,
      weather_codes_present: [],
    }
  }

  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const temps = stations.map((item) => item.temp_now).filter((item): item is number => item !== null)
  const dews = stations.map((item) => item.dewpoint_now).filter((item): item is number => item !== null)
  const spreads = stations.map((item) => item.spread_now).filter((item): item is number => item !== null)
  const trends = stations.map((item) => item.temp_trend_60m).filter((item): item is number => item !== null)
  const clouds = stations.map((item) => item.cloud_code_now).filter((item): item is number => item !== null)
  const windAlignments = stations.map((item) => angularDiff(item.wind_dir_now, cityState.wind_dir_now)).filter((item): item is number => item !== null)

  const tempMean = temps.length ? mean(temps) : null
  const dewMean = dews.length ? mean(dews) : null
  const spreadMean = spreads.length ? mean(spreads) : null
  return {
    station_ids: stations.map((item) => item.station_id),
    station_count: stations.length,
    temp_mean: round(tempMean),
    temp_min: temps.length ? round(Math.min(...temps)) : null,
    temp_max: temps.length ? round(Math.max(...temps)) : null,
    temp_delta_mean_vs_city: tempMean !== null && cityState.temp_now !== null ? round(tempMean - cityState.temp_now) : null,
    dewpoint_mean: round(dewMean),
    dewpoint_delta_mean_vs_city: dewMean !== null && cityState.dewpoint_now !== null ? round(dewMean - cityState.dewpoint_now) : null,
    spread_mean: round(spreadMean),
    spread_delta_mean_vs_city: spreadMean !== null && cityState.spread_now !== null ? round(spreadMean - cityState.spread_now) : null,
    temp_trend_60m_mean: trends.length ? round(mean(trends)) : null,
    temp_trend_60m_min: trends.length ? round(Math.min(...trends)) : null,
    temp_trend_60m_max: trends.length ? round(Math.max(...trends)) : null,
    wind_alignment_mean: windAlignments.length ? round(mean(windAlignments)) : null,
    cloud_code_mean: clouds.length ? round(mean(clouds)) : null,
    cloud_code_max: clouds.length ? Math.max(...clouds) : null,
    weather_codes_present: Array.from(new Set(stations.map((item) => item.weather_now).filter((item): item is string => Boolean(item)))).sort(),
  }
}

function chooseUpwindStations(cityState: BeijingStationState, activeStations: string[]) {
  const windDir = cityState.wind_dir_now
  if (windDir === null) {
    return { primary: [] as string[], secondary: [] as string[], mountain: activeStations.filter((id) => MOUNTAIN_ZONES.has(STATION_META[id].zone)) }
  }
  const inflowBearing = (windDir + 180) % 360
  const primary: Array<{ id: string; diff: number; distance: number; priority: number }> = []
  const secondary: Array<{ id: string; diff: number; distance: number; priority: number }> = []
  const mountain = activeStations.filter((id) => MOUNTAIN_ZONES.has(STATION_META[id].zone))

  for (const stationId of activeStations) {
    const meta = STATION_META[stationId]
    const bearing = bearingDegrees(STATION_META[BEIJING_STATION_ID].lat, STATION_META[BEIJING_STATION_ID].lon, meta.lat, meta.lon)
    const distance = haversineKm(STATION_META[BEIJING_STATION_ID].lat, STATION_META[BEIJING_STATION_ID].lon, meta.lat, meta.lon)
    const diff = angularDiff(inflowBearing, bearing)
    if (diff === null) continue
    if (diff <= PRIMARY_ANGLE_LIMIT && distance <= PRIMARY_RADIUS_KM) primary.push({ id: stationId, diff, distance, priority: meta.priority })
    else if (diff <= SECONDARY_ANGLE_LIMIT && distance <= SECONDARY_RADIUS_KM) secondary.push({ id: stationId, diff, distance, priority: meta.priority })
  }

  const sorter = (a: { diff: number; distance: number; priority: number }, b: { diff: number; distance: number; priority: number }) =>
    a.diff - b.diff || a.distance - b.distance || b.priority - a.priority

  return {
    primary: primary.sort(sorter).slice(0, 4).map((item) => item.id),
    secondary: secondary.sort(sorter).slice(0, 4).map((item) => item.id),
    mountain: mountain.slice(0, 4),
  }
}

function computeNeighborStates(cityState: BeijingStationState, history: Record<string, HistoryPoint[]>) {
  const activeStations = NEARBY_STATIONS.filter((id) => history[id]?.length)
  const selection = chooseUpwindStations(cityState, activeStations)
  const toSnapshots = (ids: string[]) => ids.map((id) => buildNeighborSnapshot(id, history[id])).filter((item): item is BeijingNeighborSnapshot => item !== null)
  const coreSnapshots = activeStations.filter((id) => CORE_ZONES.has(STATION_META[id].zone)).map((id) => buildNeighborSnapshot(id, history[id])).filter((item): item is BeijingNeighborSnapshot => item !== null)
  const primarySnapshots = toSnapshots(selection.primary)
  const secondarySnapshots = toSnapshots(selection.secondary)
  const mountainSnapshots = toSnapshots(selection.mountain)

  return {
    selectionMeta: {
      city_wind_dir_now: cityState.wind_dir_now,
      inflow_bearing: cityState.wind_dir_now === null ? null : (cityState.wind_dir_now + 180) % 360,
      primary_candidates: selection.primary.map((id) => ({ station_id: id, zone: STATION_META[id].zone })),
      secondary_candidates: selection.secondary.map((id) => ({ station_id: id, zone: STATION_META[id].zone })),
      mountain_candidates: selection.mountain.map((id) => ({ station_id: id, zone: STATION_META[id].zone })),
    },
    coreNeighborState: summarizeStationGroup(coreSnapshots, cityState),
    primaryUpwindState: summarizeStationGroup(primarySnapshots, cityState),
    secondaryUpwindState: summarizeStationGroup(secondarySnapshots, cityState),
    mountainState: summarizeStationGroup(mountainSnapshots, cityState),
    primaryUpwindStations: primarySnapshots,
    secondaryUpwindStations: secondarySnapshots,
    mountainStations: mountainSnapshots,
  }
}

async function fetchBeijingModelState(anchorTime: Date): Promise<BeijingModelState | null> {
  const rawMembers = await Promise.all(
    MODEL_SPECS.map(async (spec): Promise<BeijingSingleModelState | null> => {
      const query = new URLSearchParams({
        latitude: '40.08',
        longitude: '116.58',
        hourly: 'temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,shortwave_radiation,cloud_cover',
        timezone: BEIJING_TIMEZONE,
        forecast_days: '2',
      })
      const payload = await fetchJson<OpenMeteoForecastResponse>(`${spec.endpoint}?${query.toString()}`)
      const rows = (payload.hourly?.time || []).map((time, index) => ({
        time: localIsoToUtc(time),
        temp: num(payload.hourly?.temperature_2m?.[index]),
        dewp: num(payload.hourly?.dew_point_2m?.[index]),
        wspd: num(payload.hourly?.wind_speed_10m?.[index]),
        wdir: num(payload.hourly?.wind_direction_10m?.[index]),
        radiation: num(payload.hourly?.shortwave_radiation?.[index]),
        cloud: num(payload.hourly?.cloud_cover?.[index]),
      })).filter((row) => sameLocalDay(row.time, anchorTime))

      if (!rows.length) return null
      let current = rows[0]
      for (const row of rows) {
        if (row.time.getTime() <= anchorTime.getTime()) current = row
      }
      const futureRows = rows.filter((row) => row.time.getTime() >= current.time.getTime())
      const peak = futureRows.reduce((best, row) => (row.temp ?? -999) > (best.temp ?? -999) ? row : best, futureRows[0])
      const pick = (hours: number) => {
        const target = new Date(anchorTime.getTime() + hours * 3600_000)
        let selected = rows[0]
        for (const row of rows) {
          if (row.time.getTime() <= target.getTime()) selected = row
        }
        return selected
      }
      return {
        model_key: spec.key,
        model_label: spec.label,
        model_provider: spec.provider,
        model_reference_time: current.time.toISOString(),
        model_peak_time: peak.time.toISOString(),
        time_to_model_peak: round((peak.time.getTime() - anchorTime.getTime()) / 3600_000),
        remaining_model_warming: current.temp !== null && peak.temp !== null ? round(peak.temp - current.temp) : null,
        model_temp_trend_1h: current.temp !== null && pick(1).temp !== null ? round((pick(1).temp as number) - current.temp) : null,
        model_temp_trend_2h: current.temp !== null && pick(2).temp !== null ? round((pick(2).temp as number) - current.temp) : null,
        model_temp_plus1h: pick(1).temp,
        model_temp_plus2h: pick(2).temp,
        model_temp_plus3h: pick(3).temp,
        model_temp_now: current.temp,
        model_dewpoint_now: current.dewp,
        model_wind_speed_now: current.wspd,
        model_wind_dir_now: current.wdir,
        model_cloud_now: current.cloud,
        model_radiation_now: current.radiation,
      }
    })
  )
  const members = rawMembers.filter((item) => item !== null) as BeijingSingleModelState[]

  if (!members.length) return null

  const primary = members[0]
  const peakTimes = members.map((item) => (item.model_peak_time ? new Date(item.model_peak_time) : null)).filter((item): item is Date => item !== null)
  const peakStart = peakTimes.length ? new Date(Math.min(...peakTimes.map((item) => item.getTime()))) : null
  const peakEnd = peakTimes.length ? new Date(Math.max(...peakTimes.map((item) => item.getTime()))) : null
  const spanHours = peakStart && peakEnd ? (peakEnd.getTime() - peakStart.getTime()) / 3600_000 : null
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const hoursToPeak = members.map((item) => item.time_to_model_peak).filter((item): item is number => item !== null)
  const remaining = members.map((item) => item.remaining_model_warming).filter((item): item is number => item !== null)
  const trend1 = members.map((item) => item.model_temp_trend_1h).filter((item): item is number => item !== null)
  const trend2 = members.map((item) => item.model_temp_trend_2h).filter((item): item is number => item !== null)
  const peakLabel = !hoursToPeak.length ? null : median(hoursToPeak) <= 0 ? 'peak_likely_passed' : median(hoursToPeak) <= 1 ? 'near_peak' : median(hoursToPeak) <= 3 ? 'late_rising_window' : 'still_rising_window'

  return {
    ...primary,
    model_key: 'multi_model_consensus',
    model_label: 'Multi-model consensus',
    model_provider: 'open-meteo_multi_model',
    time_to_model_peak: hoursToPeak.length ? round(median(hoursToPeak)) : null,
    remaining_model_warming: remaining.length ? round(average(remaining)) : null,
    model_temp_trend_1h: trend1.length ? round(average(trend1)) : null,
    model_temp_trend_2h: trend2.length ? round(average(trend2)) : null,
    model_peak_window_start: peakStart?.toISOString() ?? null,
    model_peak_window_end: peakEnd?.toISOString() ?? null,
    model_consensus_score: spanHours === null ? null : round(Math.max(0, Math.min(1, 1 - spanHours / 3)), 4),
    peak_timing_label: peakLabel,
    ensemble_members: members.map((item) => ({
      model_key: item.model_key,
      model_label: item.model_label,
      model_provider: item.model_provider,
      model_reference_time: item.model_reference_time,
      model_peak_time: item.model_peak_time,
      time_to_model_peak: item.time_to_model_peak,
      remaining_model_warming: item.remaining_model_warming,
      model_temp_trend_1h: item.model_temp_trend_1h,
      model_temp_trend_2h: item.model_temp_trend_2h,
      model_temp_plus1h: item.model_temp_plus1h,
      model_temp_plus2h: item.model_temp_plus2h,
      model_temp_plus3h: item.model_temp_plus3h,
    })),
  }
}

function computeModelObservationAlignment(cityState: BeijingStationState, modelState: BeijingModelState | null) {
  if (!modelState) return null
  return {
    temp_model_minus_obs: modelState.model_temp_now !== null && cityState.temp_now !== null ? round(modelState.model_temp_now - cityState.temp_now) : null,
    dewpoint_model_minus_obs: modelState.model_dewpoint_now !== null && cityState.dewpoint_now !== null ? round(modelState.model_dewpoint_now - cityState.dewpoint_now) : null,
    wind_dir_model_vs_obs_diff: angularDiff(modelState.model_wind_dir_now, cityState.wind_dir_now),
    wind_speed_model_minus_obs: modelState.model_wind_speed_now !== null && cityState.wind_speed_now !== null ? round(modelState.model_wind_speed_now - cityState.wind_speed_now) : null,
    cloud_model_minus_obs: modelState.model_cloud_now !== null && cityState.cloud_code_now !== null ? round(modelState.model_cloud_now - cityState.cloud_code_now * 33) : null,
  }
}

function computeAnalysisContext(latestTime: Date, modelState: BeijingModelState | null) {
  const parts = parseLocalParts(latestTime)
  const hourDecimal = parts.hour + parts.minute / 60
  let windowStatus: BeijingWindowStatus = 'optimal'
  let mode: 'early_day' | 'daytime_heating' | 'late_day' = 'daytime_heating'
  let note = '当前处于北京白天升温链路的主要分析窗口。'
  if (hourDecimal >= STOP_HOUR) {
    windowStatus = 'expired'
    mode = 'late_day'
    note = '当前已接近或进入北京白天升温链路的尾声，白天链路模型应明显降权。'
  } else if (hourDecimal >= DEGRADE_HOUR) {
    windowStatus = 'degraded'
    mode = 'late_day'
    note = '当前处于北京升温链路尾段，仍可参考，但应更关注是否接近见顶。'
  } else if (hourDecimal < 8) {
    windowStatus = 'pre_window'
    mode = 'early_day'
    note = '当前尚偏早，链路判断要注意日间加热尚未完全展开。'
  }

  return {
    local_time: toLocalIso(latestTime),
    window_status: windowStatus,
    analysis_mode: mode,
    degrade_after_hour: DEGRADE_HOUR,
    stop_after_hour: STOP_HOUR,
    hours_to_model_peak: modelState?.time_to_model_peak ?? null,
    model_peak_timing_label: modelState?.peak_timing_label ?? null,
    model_peak_window_start: modelState?.model_peak_window_start ?? null,
    model_peak_window_end: modelState?.model_peak_window_end ?? null,
    model_consensus_score: modelState?.model_consensus_score ?? null,
    note,
    anchor_station: BEIJING_STATION_ID,
  }
}

function classifySignalStrength(score: number): BeijingChainBias {
  if (score >= 2) return 'supportive'
  if (score <= -2) return 'disruptive'
  return 'mixed'
}

function analyzeBeijingCitySignals(facts: BeijingWeatherBundle['oracle']['facts']) {
  const station = facts.stationState
  const neighbors = facts.neighborStates
  const model = facts.modelState
  const primary = neighbors.primaryUpwindState
  const mountain = neighbors.mountainState
  let score = 0
  const supportive: string[] = []
  const disruptive: string[] = []

  if ((station.spread_now ?? 0) >= 10) {
    supportive.push('北京当前温露差较大，近地层偏干，支持白天深混合继续发展。')
    score += 1.2
  }
  if ((station.warming_rate_1h ?? 0) > 0) {
    supportive.push('ZBAA 最近1小时仍在升温，锚点本身还没有停。')
    score += 1.4
  }
  if ((primary.temp_trend_60m_mean ?? 0) > 0) {
    supportive.push('主上风向站组近1小时继续升温，ZBAA 上游暖背景仍在推进。')
    score += 1.3
  }
  if ((primary.spread_delta_mean_vs_city ?? 0) >= 1) {
    supportive.push('主上风向站组比 ZBAA 更干，说明输入气团仍有利于继续混合升温。')
    score += 0.8
  }
  if ((mountain.temp_delta_mean_vs_city ?? 0) >= 1.5) {
    supportive.push('山前站组整体更暖，可作为北京午前到午后的增强背景。')
    score += 0.8
  }
  if ((mountain.spread_delta_mean_vs_city ?? 0) >= 1.5) {
    supportive.push('山前站组比 ZBAA 更干，说明山前暖干混合背景仍有加分作用。')
    score += 0.6
  }
  if ((model?.model_temp_trend_1h ?? 0) > 1) {
    supportive.push('多模型未来1小时仍有升温惯性，对后续破高仍提供时间窗口支撑。')
    score += 0.7
  }
  if (station.wind_dir_now !== null && station.wind_dir_now >= 45 && station.wind_dir_now <= 140) {
    disruptive.push('ZBAA 当前偏东到东南风占优，要警惕较湿输入削弱干热链路。')
    score -= 1.1
  }
  if ((station.warming_rate_1h ?? 0) < 0) {
    disruptive.push('ZBAA 最近1小时已经转为降温，链路明显减弱。')
    score -= 2.2
  }
  if ((primary.temp_trend_60m_mean ?? 0) < 0) {
    disruptive.push('主上风向站组近1小时已经转弱，ZBAA 后续继续升温的上游推动减弱。')
    score -= 1.6
  }
  if ((mountain.temp_delta_mean_vs_city ?? 0) < 0.5 && (mountain.spread_delta_mean_vs_city ?? 0) < 0.5) {
    disruptive.push('山前站组既不更暖也不更干，山前增强背景不足。')
    score -= 0.7
  }
  if ((station.cloud_code_now ?? 0) >= 2) {
    disruptive.push('ZBAA 当前云量偏多，短时辐射增温效率会下降。')
    score -= 0.8
  }

  return {
    cityType: 'anchor_plus_upwind_mountain',
    diagnosticLabel: 'ZBAA 升温链诊断',
    chainBias: classifySignalStrength(score),
    supportiveSignals: supportive,
    disruptiveSignals: disruptive,
    keyMetrics: {
      spread_now: station.spread_now,
      warming_rate_1h: station.warming_rate_1h,
      primary_upwind_temp_trend_60m_mean: primary.temp_trend_60m_mean,
      primary_upwind_spread_delta_mean_vs_city: primary.spread_delta_mean_vs_city,
      mountain_temp_delta_mean_vs_city: mountain.temp_delta_mean_vs_city,
      mountain_spread_delta_mean_vs_city: mountain.spread_delta_mean_vs_city,
      city_wind_dir_now: station.wind_dir_now,
    },
    summary: '这些中文字段属于程序基于事实做的规则化解释，不是原始观测本身。',
  }
}

function computeModelTrust(modelState: BeijingModelState | null, alignment: BeijingWeatherBundle['oracle']['facts']['modelObservationAlignment']) {
  if (!modelState) return 0.35
  let trust = 0.72
  trust -= clamp(Math.abs(alignment?.temp_model_minus_obs ?? 0) / 8, 0, 0.22)
  trust -= clamp(Math.abs(alignment?.cloud_model_minus_obs ?? 0) / 100, 0, 0.12)
  return clamp(trust, 0.3, 0.85)
}

function buildShortHorizonProjection(
  stationState: BeijingStationState,
  modelState: BeijingModelState | null
): BeijingShortHorizonProjection | null {
  if (!modelState) return null
  const currentObs = stationState.temp_now
  const currentModel = modelState.model_temp_now
  const currentBias = currentObs === null || currentModel === null ? null : round(currentObs - currentModel)
  const decay = { plus1h: 0.85, plus2h: 0.55, plus3h: 0.3 }
  const predict = (base: number | null, weight: number) => (
    base === null || currentBias === null ? null : round(base + currentBias * weight)
  )

  const predictedPlus1 = predict(modelState.model_temp_plus1h, decay.plus1h)
  const predictedPlus2 = predict(modelState.model_temp_plus2h, decay.plus2h)
  const predictedPlus3 = predict(modelState.model_temp_plus3h, decay.plus3h)
  const candidates = [stationState.current_max_so_far, predictedPlus1, predictedPlus2, predictedPlus3]
    .filter((value): value is number => value !== null)
  const projectedPeak = candidates.length ? round(Math.max(...candidates)) : null
  const projectedAdditional = projectedPeak === null || stationState.current_max_so_far === null
    ? null
    : round(Math.max(0, projectedPeak - stationState.current_max_so_far))
  const currentBucket = settlementRound(stationState.current_max_so_far)
  const projectedBucket = settlementRound(projectedPeak)

  return {
    anchor_station: BEIJING_STATION_ID,
    source_model: modelState.model_label,
    current_obs_temp_c: currentObs,
    current_model_temp_c: currentModel,
    current_bias_c: currentBias,
    decay_weights: decay,
    model_temp_plus1h_c: modelState.model_temp_plus1h,
    model_temp_plus2h_c: modelState.model_temp_plus2h,
    model_temp_plus3h_c: modelState.model_temp_plus3h,
    predicted_temp_plus1h_c: predictedPlus1,
    predicted_temp_plus2h_c: predictedPlus2,
    predicted_temp_plus3h_c: predictedPlus3,
    predicted_peak_temp_c: projectedPeak,
    predicted_additional_warming_3h_c: projectedAdditional,
    current_settlement_bucket_floor: currentBucket,
    projected_target_bucket_low: projectedBucket,
    projected_target_bucket_high: projectedBucket,
  }
}

function buildProjection(
  stationState: BeijingStationState,
  neighborStates: BeijingNeighborStates,
  modelState: BeijingModelState | null,
  analysisContext: BeijingWeatherBundle['oracle']['analysisContext'],
  citySpecificAnalysis: BeijingWeatherBundle['oracle']['citySpecificAnalysis'],
  modelTrust: number,
  shortHorizonProjection: BeijingShortHorizonProjection | null
) {
  const primary = neighborStates.primaryUpwindState
  const mountain = neighborStates.mountainState
  const continuation = clamp((citySpecificAnalysis.supportiveSignals.length + ((stationState.warming_rate_1h ?? 0) > 0 ? 1 : 0)) / 7, 0, 1)
  const exhaustion = clamp((citySpecificAnalysis.disruptiveSignals.length + ((stationState.warming_rate_1h ?? 0) < 0 ? 1 : 0)) / 6, 0, 1)
  const net = clamp(continuation - exhaustion, -1, 1)

  let obsGain = 0
  obsGain += clamp((stationState.warming_rate_1h ?? 0) / 2.3, 0, 1.45)
  obsGain += clamp((stationState.warming_acceleration ?? 0) / 1.2, 0, 0.35)
  obsGain += clamp((primary.temp_trend_60m_mean ?? 0) / 2, 0, 0.95)
  obsGain += clamp((primary.spread_delta_mean_vs_city ?? 0) / 2.5, 0, 0.55)
  obsGain += clamp((mountain.temp_delta_mean_vs_city ?? 0) / 3, 0, 0.55)
  obsGain += clamp((mountain.spread_delta_mean_vs_city ?? 0) / 3, 0, 0.35)
  if ((stationState.spread_now ?? 0) >= 10) obsGain += 0.25
  if (stationState.wind_dir_now !== null && stationState.wind_dir_now >= 45 && stationState.wind_dir_now <= 140) obsGain -= 0.45
  if ((stationState.cloud_code_now ?? 0) >= 2) obsGain -= 0.35

  const windowMultiplier = {
    pre_window: 0.85,
    optimal: 1,
    degraded: 0.55,
    expired: 0.2,
  }[analysisContext.window_status]

  const modelGain =
    (modelState?.remaining_model_warming ?? 0) > 0 && (modelState?.time_to_model_peak ?? 0) > 0
      ? (modelState?.remaining_model_warming ?? 0) * (0.45 + 0.55 * modelTrust) * Math.max(0.25, continuation) * windowMultiplier
      : 0
  const rawGain = clamp(obsGain * Math.max(0.2, continuation) * (1 - 0.5 * exhaustion) * windowMultiplier + modelGain, 0, 6)
  const lowGain = clamp(rawGain * (0.35 + 0.2 * continuation) * (1 - 0.5 * exhaustion), 0, 3)
  const highGain = clamp(rawGain * (0.72 + 0.2 * continuation) * (1 - 0.15 * exhaustion), lowGain, 5.5)
  const projectedLow = stationState.current_max_so_far !== null ? stationState.current_max_so_far + lowGain : null
  const projectedHigh = stationState.current_max_so_far !== null ? stationState.current_max_so_far + highGain : null

  return {
    weather_scores: {
      continuation_score: round(continuation, 4) ?? 0,
      exhaustion_score: round(exhaustion, 4) ?? 0,
      net_edge_score: round(net, 4) ?? 0,
      model_trust_score: round(modelTrust, 4) ?? 0,
    },
    peak_window_projection: {
      current_temp_c: stationState.temp_now,
      current_max_so_far_c: stationState.current_max_so_far,
      projected_additional_warming_low_c: round(lowGain, 2) ?? 0,
      projected_additional_warming_high_c: round(highGain, 2) ?? 0,
      projected_target_temp_low_c: projectedLow === null ? null : round(projectedLow, 2),
      projected_target_temp_high_c: projectedHigh === null ? null : round(projectedHigh, 2),
      projected_target_bucket_low: settlementRound(projectedLow),
      projected_target_bucket_high: settlementRound(projectedHigh),
      current_settlement_bucket: settlementRound(stationState.current_max_so_far),
      peak_anchor_time: modelState?.model_peak_time ?? null,
      hours_to_peak_anchor: modelState?.time_to_model_peak ?? null,
      peak_window_start: modelState?.model_peak_window_start ?? null,
      peak_window_end: modelState?.model_peak_window_end ?? null,
      peak_timing_label: modelState?.peak_timing_label ?? null,
      model_consensus_score: modelState?.model_consensus_score ?? null,
      ensemble_members: modelState?.ensemble_members ?? [],
    },
    short_horizon_projection: shortHorizonProjection,
    thesis: citySpecificAnalysis.supportiveSignals.slice(0, 4).length ? citySpecificAnalysis.supportiveSignals.slice(0, 4) : ['当前没有足够强的 ZBAA 继续刷高支持信号'],
    invalidations: [
      '如果 ZBAA 最近1小时升温转负，链路显著转弱',
      '如果主上风向站组近1小时趋势转负，上游推进会明显减弱',
      '如果山前站组不再更暖更干，山前增强背景会明显减弱',
      '如果风向持续转东到东南，需警惕湿气流压制后续刷高',
      '如果进入北京日间尾段，继续破高空间应快速下修',
    ],
  }
}

export async function buildBeijingWeatherBundle(): Promise<BeijingWeatherBundle> {
  const { history, latestByStation } = await fetchMetarNetwork()
  const anchorRows = history[BEIJING_STATION_ID] || []
  if (!anchorRows.length) throw new Error('No Beijing anchor observations available')
  const stationState = computeStationState(anchorRows)
  const latestTime = new Date(stationState.obs_time)
  const neighborStates = computeNeighborStates(stationState, history)
  const modelState = await fetchBeijingModelState(latestTime)
  const analysisContext = computeAnalysisContext(latestTime, modelState)
  const modelObservationAlignment = computeModelObservationAlignment(stationState, modelState)
  const shortHorizonProjection = buildShortHorizonProjection(stationState, modelState)

  const facts = {
    stationState,
    neighborStates,
    modelState,
    modelObservationAlignment,
    shortHorizonProjection,
  }

  const citySpecificAnalysis = analyzeBeijingCitySignals(facts)
  const modelTrust = computeModelTrust(modelState, modelObservationAlignment)
  const signalSummary = buildProjection(
    stationState,
    neighborStates,
    modelState,
    analysisContext,
    citySpecificAnalysis,
    modelTrust,
    shortHorizonProjection,
  )
  const currentRounded = settlementRound(stationState.current_max_so_far)
  const currentBracket = currentRounded === null ? [] : currentRounded % 2 === 0 ? [currentRounded, currentRounded + 1] : [currentRounded - 1, currentRounded]
  const nextTarget = currentRounded === null ? null : currentRounded + 1
  const nextBracket = nextTarget === null ? [] : nextTarget % 2 === 0 ? [nextTarget, nextTarget + 1] : [nextTarget - 1, nextTarget]

  return {
    oracle: {
      cityKey: BEIJING_CITY_KEY,
      cityName: BEIJING_CITY_NAME,
      stationId: BEIJING_STATION_ID,
      stationName: BEIJING_STATION_NAME,
      latestTime: stationState.obs_time,
      analysisContext,
      settlementContext: {
        market_anchor_station: BEIJING_STATION_ID,
        market_anchor_name: BEIJING_STATION_NAME,
        oracle_rounding_rule: 'half_up_to_whole_celsius',
        anchor_temp_now_rounded: settlementRound(stationState.temp_now),
        current_high_c: stationState.current_max_so_far,
        current_high_c_rounded: currentRounded,
        current_bracket: currentBracket,
        next_whole_degree_target: nextTarget,
        distance_to_next_whole_degree: nextTarget !== null && stationState.temp_now !== null ? round(nextTarget - stationState.temp_now, 2) : null,
        next_bracket_if_breaks: nextBracket,
        settlement_risk_window: analysisContext.window_status,
      },
      facts,
      citySpecificAnalysis,
      stationReadings: Array.from(latestByStation.entries()).map(([stationId, obs]) => ({
        icao: stationId,
        name: STATION_META[stationId]?.name ?? stationId,
        role: STATION_META[stationId]?.zone ?? 'anchor',
        temp: num(obs.temp),
        dewpoint: num(obs.dewp),
        windDir: typeof obs.wdir === 'string' && obs.wdir === 'VRB' ? null : num(obs.wdir),
        windSpd: num(obs.wspd),
        weather: obs.wxString ?? null,
        cloudCode: cloudCode(obs.clouds),
      })),
    },
    signalSummary,
    chainGroups: [
      {
        groupKey: 'core',
        groupLabel: '南部/东部平原',
        stationCount: neighborStates.coreNeighborState.station_count,
        stationIds: neighborStates.coreNeighborState.station_ids,
        tempMean: neighborStates.coreNeighborState.temp_mean,
        dewpointMean: neighborStates.coreNeighborState.dewpoint_mean,
        spreadMean: neighborStates.coreNeighborState.spread_mean,
        tempDeltaVsAnchor: neighborStates.coreNeighborState.temp_delta_mean_vs_city,
        dewpointDeltaVsAnchor: neighborStates.coreNeighborState.dewpoint_delta_mean_vs_city,
        tempTrend60mMean: neighborStates.coreNeighborState.temp_trend_60m_mean,
        cloudCodeMean: neighborStates.coreNeighborState.cloud_code_mean,
      },
      {
        groupKey: 'primary_upwind',
        groupLabel: '主上风向站组',
        stationCount: neighborStates.primaryUpwindState.station_count,
        stationIds: neighborStates.primaryUpwindState.station_ids,
        tempMean: neighborStates.primaryUpwindState.temp_mean,
        dewpointMean: neighborStates.primaryUpwindState.dewpoint_mean,
        spreadMean: neighborStates.primaryUpwindState.spread_mean,
        tempDeltaVsAnchor: neighborStates.primaryUpwindState.temp_delta_mean_vs_city,
        dewpointDeltaVsAnchor: neighborStates.primaryUpwindState.dewpoint_delta_mean_vs_city,
        tempTrend60mMean: neighborStates.primaryUpwindState.temp_trend_60m_mean,
        cloudCodeMean: neighborStates.primaryUpwindState.cloud_code_mean,
      },
      {
        groupKey: 'mountain',
        groupLabel: '山前/北侧站组',
        stationCount: neighborStates.mountainState.station_count,
        stationIds: neighborStates.mountainState.station_ids,
        tempMean: neighborStates.mountainState.temp_mean,
        dewpointMean: neighborStates.mountainState.dewpoint_mean,
        spreadMean: neighborStates.mountainState.spread_mean,
        tempDeltaVsAnchor: neighborStates.mountainState.temp_delta_mean_vs_city,
        dewpointDeltaVsAnchor: neighborStates.mountainState.dewpoint_delta_mean_vs_city,
        tempTrend60mMean: neighborStates.mountainState.temp_trend_60m_mean,
        cloudCodeMean: neighborStates.mountainState.cloud_code_mean,
      },
    ],
  }
}
