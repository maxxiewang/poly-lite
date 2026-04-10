export const WUHAN_CITY_KEY = 'wuhan'
export const WUHAN_CITY_NAME = 'Wuhan'
export const WUHAN_STATION_ID = 'ZHHH'
export const WUHAN_STATION_NAME = 'Wuhan Tianhe International Airport'
export const WUHAN_TIMEZONE = 'Asia/Shanghai'

type WuhanWindowStatus = 'pre_window' | 'optimal' | 'degraded' | 'expired'
type WuhanChainBias = 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data'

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
  zone: 'anchor' | 'north_plain' | 'south_plain' | 'west_hill' | 'east_plain' | 'west_plain'
  priority: number
}

type WuhanModelMember = {
  model_key: string
  model_label: string
  model_provider: string
  model_reference_time: string | null
  model_peak_time: string | null
  time_to_model_peak: number | null
  remaining_model_warming: number | null
  model_temp_trend_1h: number | null
  model_temp_trend_2h: number | null
}

type WuhanSingleModelState = Omit<
  WuhanModelState,
  'model_peak_window_start' | 'model_peak_window_end' | 'model_consensus_score' | 'peak_timing_label' | 'ensemble_members'
>

type WuhanModelState = WuhanModelMember & {
  model_temp_now: number | null
  model_dewpoint_now: number | null
  model_wind_speed_now: number | null
  model_wind_dir_now: number | null
  model_cloud_now: number | null
  model_radiation_now: number | null
  model_peak_window_start: string | null
  model_peak_window_end: string | null
  model_consensus_score: number | null
  peak_timing_label: string | null
  ensemble_members: WuhanModelMember[]
}

type WuhanStationState = {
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
  cloud_code_change_60m: number | null
  current_max_so_far: number | null
  distance_above_morning_base: number | null
  weather_now: string | null
}

type WuhanNeighborSnapshot = {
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

type WuhanNeighborGroupState = {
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

type WuhanNeighborStates = {
  selectionMeta: {
    city_wind_dir_now: number | null
    inflow_bearing: number | null
    primary_candidates: Array<Record<string, number | string | null>>
    secondary_candidates: Array<Record<string, number | string | null>>
    mountain_candidates: Array<Record<string, number | string | null>>
  }
  coreNeighborState: WuhanNeighborGroupState
  primaryUpwindState: WuhanNeighborGroupState
  secondaryUpwindState: WuhanNeighborGroupState
  mountainState: WuhanNeighborGroupState
  primaryUpwindStations: WuhanNeighborSnapshot[]
  secondaryUpwindStations: WuhanNeighborSnapshot[]
  mountainStations: WuhanNeighborSnapshot[]
}

export type WuhanWeatherBundle = {
  oracle: {
    cityKey: string
    cityName: string
    stationId: string
    stationName: string
    latestTime: string
    analysisContext: {
      local_time: string
      window_status: WuhanWindowStatus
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
      settlement_risk_window: WuhanWindowStatus
    }
    facts: {
      stationState: WuhanStationState
      neighborStates: WuhanNeighborStates
      modelState: WuhanModelState | null
      modelObservationAlignment: {
        temp_model_minus_obs: number | null
        dewpoint_model_minus_obs: number | null
        wind_dir_model_vs_obs_diff: number | null
        wind_speed_model_minus_obs: number | null
        cloud_model_minus_obs: number | null
      } | null
    }
    citySpecificAnalysis: {
      cityType: string
      diagnosticLabel: string
      chainBias: WuhanChainBias
      supportiveSignals: string[]
      disruptiveSignals: string[]
      keyMetrics: Record<string, number | string | boolean | null | string[]>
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
      ensemble_members: WuhanModelMember[]
    }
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
  ZHHH: { name: 'Wuhan Tianhe', lat: 30.78, lon: 114.21, zone: 'anchor', priority: 10 },
  ZHCC: { name: 'Zhengzhou', lat: 34.52, lon: 113.84, zone: 'north_plain', priority: 6 },
  ZGCS: { name: 'Changsha', lat: 28.19, lon: 113.22, zone: 'south_plain', priority: 7 },
  ZHYC: { name: 'Yichang', lat: 30.56, lon: 111.48, zone: 'west_hill', priority: 8 },
  ZSCN: { name: 'Nanchang', lat: 28.86, lon: 115.9, zone: 'east_plain', priority: 6 },
  ZHSN: { name: 'Shashi', lat: 30.32, lon: 112.28, zone: 'west_plain', priority: 8 },
}

const NEARBY_STATIONS = Object.keys(STATION_META).filter((id) => id !== WUHAN_STATION_ID)
const CORE_ZONES = new Set<StationMeta['zone']>(['north_plain', 'south_plain', 'east_plain', 'west_plain'])
const MOUNTAIN_ZONES = new Set<StationMeta['zone']>(['west_hill'])
const PRIMARY_ANGLE_LIMIT = 45
const SECONDARY_ANGLE_LIMIT = 80
const PRIMARY_RADIUS_KM = 300
const SECONDARY_RADIUS_KM = 450
const DEGRADE_HOUR = 15
const STOP_HOUR = 16.5

const TZ_FORMATTER = new Intl.DateTimeFormat('sv-SE', {
  timeZone: WUHAN_TIMEZONE,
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

function computeStationState(rows: HistoryPoint[]): WuhanStationState {
  const latest = rows[rows.length - 1]
  const tempNow = latest.tempC
  const dewNow = latest.dewpointC
  const temp30 = valueNMinutesAgo(rows, 'tempC', 30) as number | null
  const temp60 = valueNMinutesAgo(rows, 'tempC', 60) as number | null
  const temp120 = valueNMinutesAgo(rows, 'tempC', 120) as number | null
  const dew60 = valueNMinutesAgo(rows, 'dewpointC', 60) as number | null
  const cloud60 = valueNMinutesAgo(rows, 'cloudCode', 60) as number | null
  const spreadNow = tempNow !== null && dewNow !== null ? tempNow - dewNow : null
  const spread60 = temp60 !== null && dew60 !== null ? temp60 - dew60 : null
  const last30 = tempNow !== null && temp30 !== null ? tempNow - temp30 : null
  const prev30 = temp30 !== null && temp60 !== null ? temp30 - temp60 : null
  const morningRows = rows.filter((row) => {
    const hour = parseLocalParts(row.time).hour
    return hour >= 8 && hour <= 10
  })
  const validMorningTemps = morningRows.map((row) => row.tempC).filter((value): value is number => value !== null)
  const morningBase =
    validMorningTemps.length > 0
      ? validMorningTemps.reduce((sum, value) => sum + value, 0) / validMorningTemps.length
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
    cloud_code_change_60m: latest.cloudCode !== null && cloud60 !== null ? round(latest.cloudCode - cloud60) : null,
    current_max_so_far: currentMax === -999 ? null : round(currentMax),
    distance_above_morning_base: tempNow !== null && morningBase !== null ? round(tempNow - morningBase) : null,
    weather_now: latest.weather,
  }
}

function buildNeighborSnapshot(stationId: string, rows: HistoryPoint[]): WuhanNeighborSnapshot | null {
  if (!rows.length) return null
  const latest = rows[rows.length - 1]
  const temp60 = valueNMinutesAgo(rows, 'tempC', 60) as number | null
  const meta = STATION_META[stationId]
  return {
    station_id: stationId,
    name: meta.name,
    zone: meta.zone,
    distance_km: round(haversineKm(STATION_META[WUHAN_STATION_ID].lat, STATION_META[WUHAN_STATION_ID].lon, meta.lat, meta.lon), 1) ?? 0,
    bearing_from_city: round(bearingDegrees(STATION_META[WUHAN_STATION_ID].lat, STATION_META[WUHAN_STATION_ID].lon, meta.lat, meta.lon), 1) ?? 0,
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

function summarizeStationGroup(stations: WuhanNeighborSnapshot[], cityState: WuhanStationState): WuhanNeighborGroupState {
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

function chooseUpwindStations(cityState: WuhanStationState, activeStations: string[]) {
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
    const bearing = bearingDegrees(STATION_META[WUHAN_STATION_ID].lat, STATION_META[WUHAN_STATION_ID].lon, meta.lat, meta.lon)
    const distance = haversineKm(STATION_META[WUHAN_STATION_ID].lat, STATION_META[WUHAN_STATION_ID].lon, meta.lat, meta.lon)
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

function computeNeighborStates(cityState: WuhanStationState, history: Record<string, HistoryPoint[]>) {
  const activeStations = NEARBY_STATIONS.filter((id) => history[id]?.length)
  const selection = chooseUpwindStations(cityState, activeStations)
  const toSnapshots = (ids: string[]) => ids.map((id) => buildNeighborSnapshot(id, history[id])).filter((item): item is WuhanNeighborSnapshot => item !== null)
  const coreSnapshots = activeStations
    .filter((id) => CORE_ZONES.has(STATION_META[id].zone))
    .map((id) => buildNeighborSnapshot(id, history[id]))
    .filter((item): item is WuhanNeighborSnapshot => item !== null)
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

async function fetchWuhanModelState(anchorTime: Date): Promise<WuhanModelState | null> {
  const rawMembers = await Promise.all(
    MODEL_SPECS.map(async (spec): Promise<WuhanSingleModelState | null> => {
      const query = new URLSearchParams({
        latitude: '30.78',
        longitude: '114.21',
        hourly: 'temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,shortwave_radiation,cloud_cover',
        timezone: WUHAN_TIMEZONE,
        forecast_days: '2',
      })
      const payload = await fetchJson<OpenMeteoForecastResponse>(`${spec.endpoint}?${query.toString()}`)
      const rows = (payload.hourly?.time || [])
        .map((time, index) => ({
          time: localIsoToUtc(time),
          temp: num(payload.hourly?.temperature_2m?.[index]),
          dewp: num(payload.hourly?.dew_point_2m?.[index]),
          wspd: num(payload.hourly?.wind_speed_10m?.[index]),
          wdir: num(payload.hourly?.wind_direction_10m?.[index]),
          radiation: num(payload.hourly?.shortwave_radiation?.[index]),
          cloud: num(payload.hourly?.cloud_cover?.[index]),
        }))
        .filter((row) => sameLocalDay(row.time, anchorTime))

      if (!rows.length) return null
      let current = rows[0]
      for (const row of rows) {
        if (row.time.getTime() <= anchorTime.getTime()) current = row
      }
      const futureRows = rows.filter((row) => row.time.getTime() >= current.time.getTime())
      const peak = futureRows.reduce((best, row) => ((row.temp ?? -999) > (best.temp ?? -999) ? row : best), futureRows[0])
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
        model_temp_now: current.temp,
        model_dewpoint_now: current.dewp,
        model_wind_speed_now: current.wspd,
        model_wind_dir_now: current.wdir,
        model_cloud_now: current.cloud,
        model_radiation_now: current.radiation,
      }
    })
  )
  const members = rawMembers.filter((item) => item !== null) as WuhanSingleModelState[]
  if (!members.length) return null

  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const primary = members[0]
  const peakTimes = members.map((item) => (item.model_peak_time ? new Date(item.model_peak_time) : null)).filter((item): item is Date => item !== null)
  const hoursToPeak = members.map((item) => item.time_to_model_peak).filter((item): item is number => item !== null)
  const remaining = members.map((item) => item.remaining_model_warming).filter((item): item is number => item !== null)
  const trend1 = members.map((item) => item.model_temp_trend_1h).filter((item): item is number => item !== null)
  const trend2 = members.map((item) => item.model_temp_trend_2h).filter((item): item is number => item !== null)
  const peakStart = peakTimes.length ? new Date(Math.min(...peakTimes.map((item) => item.getTime()))) : null
  const peakEnd = peakTimes.length ? new Date(Math.max(...peakTimes.map((item) => item.getTime()))) : null
  const consensusPeak = peakTimes.length ? new Date(median(peakTimes.map((item) => item.getTime()))) : null
  const spanHours = peakStart && peakEnd ? (peakEnd.getTime() - peakStart.getTime()) / 3600_000 : null
  const peakLabel =
    !hoursToPeak.length
      ? null
      : median(hoursToPeak) <= 0
        ? 'peak_likely_passed'
        : median(hoursToPeak) <= 1
          ? 'near_peak'
          : median(hoursToPeak) <= 3
            ? 'late_rising_window'
            : 'still_rising_window'

  return {
    ...primary,
    model_key: 'multi_model_consensus',
    model_label: 'Multi-model consensus',
    model_provider: 'open-meteo_multi_model',
    model_peak_time: consensusPeak?.toISOString() ?? null,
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
    })),
  }
}

function computeModelObservationAlignment(stationState: WuhanStationState, modelState: WuhanModelState | null) {
  if (!modelState) return null
  return {
    temp_model_minus_obs: modelState.model_temp_now !== null && stationState.temp_now !== null ? round(modelState.model_temp_now - stationState.temp_now) : null,
    dewpoint_model_minus_obs: modelState.model_dewpoint_now !== null && stationState.dewpoint_now !== null ? round(modelState.model_dewpoint_now - stationState.dewpoint_now) : null,
    wind_dir_model_vs_obs_diff: angularDiff(modelState.model_wind_dir_now, stationState.wind_dir_now),
    wind_speed_model_minus_obs: modelState.model_wind_speed_now !== null && stationState.wind_speed_now !== null ? round(modelState.model_wind_speed_now - stationState.wind_speed_now) : null,
    cloud_model_minus_obs: modelState.model_cloud_now !== null && stationState.cloud_code_now !== null ? round(modelState.model_cloud_now - stationState.cloud_code_now * 33) : null,
  }
}

function computeAnalysisContext(latestTime: Date, modelState: WuhanModelState | null) {
  const parts = parseLocalParts(latestTime)
  const hourDecimal = parts.hour + parts.minute / 60
  let windowStatus: WuhanWindowStatus = 'optimal'
  let mode: 'early_day' | 'daytime_heating' | 'late_day' = 'daytime_heating'
  let note = '当前处于武汉白天升温链路的主要分析窗口。'
  if (hourDecimal >= STOP_HOUR) {
    windowStatus = 'expired'
    mode = 'late_day'
    note = '当前已接近或进入武汉白天升温链路尾声，湿层和云量对后续冲高的压制应明显加重。'
  } else if (hourDecimal >= DEGRADE_HOUR) {
    windowStatus = 'degraded'
    mode = 'late_day'
    note = '当前处于武汉午后尾段，需明显提高对湿层、云量和模型见顶信号的权重。'
  } else if (hourDecimal < 8) {
    windowStatus = 'pre_window'
    mode = 'early_day'
    note = '当前尚偏早，武汉日间混合还没有完全展开。'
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
    anchor_station: WUHAN_STATION_ID,
  }
}

function classifySignalStrength(score: number): WuhanChainBias {
  if (score >= 2) return 'supportive'
  if (score <= -2) return 'disruptive'
  return 'mixed'
}

function analyzeWuhanCitySignals(facts: WuhanWeatherBundle['oracle']['facts']) {
  const station = facts.stationState
  const neighbors = facts.neighborStates
  const model = facts.modelState
  const core = neighbors.coreNeighborState
  const secondary = neighbors.secondaryUpwindState
  let score = 0
  const supportive: string[] = []
  const disruptive: string[] = []

  if ((station.warming_rate_1h ?? 0) > 0) {
    supportive.push('ZHHH 最近1小时仍在升温，地面加热和混合还没有明显停下。')
    score += 1.2
  }
  if ((station.spread_now ?? 0) >= 6 && (station.spread_now ?? 0) <= 12) {
    supportive.push('当前温露差仍在中等范围，武汉低层还没有完全陷入极湿钝化。')
    score += 1.1
  }
  if ((secondary.spread_delta_mean_vs_city ?? 0) > 0.5) {
    supportive.push('次上风向站组比 ZHHH 略干，若继续输送进来，对维持混合有帮助。')
    score += 0.9
  }
  if ((model?.model_temp_trend_1h ?? 0) > 0.5 && (model?.remaining_model_warming ?? 0) > 0.8) {
    supportive.push('多模型未来1小时仍保留一定升温惯性，说明午前到午后还有余量。')
    score += 0.6
  }

  if ((station.dewpoint_change_60m ?? 0) >= 1) {
    disruptive.push('ZHHH 露点近1小时明显上升，低层水汽在加重。')
    score -= 1.3
  }
  if ((station.cloud_code_now ?? 0) >= 2 || (station.cloud_code_change_60m ?? 0) >= 1) {
    disruptive.push('ZHHH 云量本身偏多或正在增多，辐射增温效率会下降。')
    score -= 1.1
  }
  if (core.weather_codes_present.length > 0) {
    disruptive.push('外围平原站已出现天气现象，上游云雨区可能正在破坏武汉升温链。')
    score -= 2
  }
  if ((core.cloud_code_mean ?? 0) >= 2) {
    disruptive.push('外围平原站整体云量偏大，说明武汉上游的短波条件并不干净。')
    score -= 1.1
  }
  if ((core.temp_delta_mean_vs_city ?? 0) <= -2.5) {
    disruptive.push('外围平原站整体比 ZHHH 更冷，上游并不支持继续暖平流补充。')
    score -= 1.1
  }
  if ((model?.model_cloud_now ?? 0) >= 80 || (model?.model_cloud_now ?? 0) >= 60 && (model?.model_temp_trend_1h ?? 0) <= 0.3) {
    disruptive.push('多模型给出偏高云量背景，对武汉这种湿热平原型升温应明显降权。')
    score -= 0.9
  }

  return {
    cityType: 'humid_plain_moisture_sensitive',
    diagnosticLabel: 'ZHHH 湿层升温诊断',
    chainBias: classifySignalStrength(score),
    supportiveSignals: supportive,
    disruptiveSignals: disruptive,
    keyMetrics: {
      spread_now: station.spread_now,
      dewpoint_change_60m: station.dewpoint_change_60m,
      cloud_code_now: station.cloud_code_now,
      core_temp_delta_mean_vs_city: core.temp_delta_mean_vs_city,
      core_cloud_code_mean: core.cloud_code_mean,
      core_weather_codes_present: core.weather_codes_present,
      secondary_spread_delta_mean_vs_city: secondary.spread_delta_mean_vs_city,
      model_cloud_now: model?.model_cloud_now ?? null,
    },
    summary: '这些中文字段属于程序基于事实做的规则化解释，不是原始观测本身。',
  }
}

function computeModelTrust(modelState: WuhanModelState | null, alignment: WuhanWeatherBundle['oracle']['facts']['modelObservationAlignment']) {
  if (!modelState) return 0.35
  let trust = 0.7
  trust -= clamp(Math.abs(alignment?.temp_model_minus_obs ?? 0) / 8, 0, 0.22)
  trust -= clamp(Math.abs(alignment?.cloud_model_minus_obs ?? 0) / 100, 0, 0.14)
  return clamp(trust, 0.28, 0.82)
}

function buildProjection(
  stationState: WuhanStationState,
  neighborStates: WuhanNeighborStates,
  modelState: WuhanModelState | null,
  analysisContext: WuhanWeatherBundle['oracle']['analysisContext'],
  citySpecificAnalysis: WuhanWeatherBundle['oracle']['citySpecificAnalysis'],
  modelTrust: number
) {
  const core = neighborStates.coreNeighborState
  const secondary = neighborStates.secondaryUpwindState
  const continuation = clamp((citySpecificAnalysis.supportiveSignals.length + ((stationState.warming_rate_1h ?? 0) > 0 ? 1 : 0)) / 7, 0, 1)
  const exhaustion = clamp((citySpecificAnalysis.disruptiveSignals.length + ((stationState.dewpoint_change_60m ?? 0) >= 1 ? 1 : 0)) / 6.5, 0, 1)
  const net = clamp(continuation - exhaustion, -1, 1)

  let obsGain = 0
  obsGain += clamp((stationState.warming_rate_1h ?? 0) / 2.5, 0, 1.2)
  obsGain += clamp((stationState.warming_acceleration ?? 0) / 1.4, 0, 0.25)
  obsGain += clamp((secondary.spread_delta_mean_vs_city ?? 0) / 2.5, 0, 0.45)
  if ((stationState.spread_now ?? 0) >= 6 && (stationState.spread_now ?? 0) <= 12) obsGain += 0.2

  let moisturePenalty = 0
  moisturePenalty += clamp((stationState.dewpoint_change_60m ?? 0) / 1.5, 0, 0.8)
  moisturePenalty += clamp(((core.cloud_code_mean ?? 0) - 1) / 1.5, 0, 0.65)
  moisturePenalty += core.weather_codes_present.length > 0 ? 0.9 : 0
  moisturePenalty += (modelState?.model_cloud_now ?? 0) >= 80 ? 0.55 : 0
  moisturePenalty += (stationState.cloud_code_now ?? 0) >= 2 ? 0.45 : 0

  const windowMultiplier = {
    pre_window: 0.8,
    optimal: 1,
    degraded: 0.55,
    expired: 0.18,
  }[analysisContext.window_status]

  const modelGain =
    (modelState?.remaining_model_warming ?? 0) > 0 && (modelState?.time_to_model_peak ?? 0) > 0
      ? (modelState?.remaining_model_warming ?? 0) * (0.4 + 0.5 * modelTrust) * Math.max(0.2, continuation) * windowMultiplier
      : 0
  const rawGain = clamp((obsGain - moisturePenalty * 0.7) * Math.max(0.18, continuation) * (1 - 0.45 * exhaustion) * windowMultiplier + modelGain, 0, 4)
  const lowGain = clamp(rawGain * (0.32 + 0.18 * continuation) * (1 - 0.55 * exhaustion), 0, 2.2)
  const highGain = clamp(rawGain * (0.72 + 0.18 * continuation) * (1 - 0.25 * exhaustion), lowGain, 4)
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
    thesis: citySpecificAnalysis.supportiveSignals.slice(0, 4).length ? citySpecificAnalysis.supportiveSignals.slice(0, 4) : ['当前没有足够强的 ZHHH 继续冲高支持信号'],
    invalidations: [
      '如果 ZHHH 最近1小时升温转负，白天地面加热链显著走弱',
      '如果 ZHHH 露点继续快速上升，湿层会明显压缩后续升温空间',
      '如果外围平原站继续出现云雨或整体云量升高，武汉后续冲高需要下修',
      '如果多模型峰值时间继续前移且剩余升温空间收缩，目标桶应更保守',
      '如果进入武汉午后尾段，继续冲高置信度要快速下降',
    ],
  }
}

export async function buildWuhanWeatherBundle(): Promise<WuhanWeatherBundle> {
  const { history, latestByStation } = await fetchMetarNetwork()
  const anchorRows = history[WUHAN_STATION_ID] || []
  if (!anchorRows.length) throw new Error('No Wuhan anchor observations available')

  const stationState = computeStationState(anchorRows)
  const latestTime = new Date(stationState.obs_time)
  const neighborStates = computeNeighborStates(stationState, history)
  const modelState = await fetchWuhanModelState(latestTime)
  const analysisContext = computeAnalysisContext(latestTime, modelState)
  const modelObservationAlignment = computeModelObservationAlignment(stationState, modelState)

  const facts = {
    stationState,
    neighborStates,
    modelState,
    modelObservationAlignment,
  }

  const citySpecificAnalysis = analyzeWuhanCitySignals(facts)
  const modelTrust = computeModelTrust(modelState, modelObservationAlignment)
  const signalSummary = buildProjection(stationState, neighborStates, modelState, analysisContext, citySpecificAnalysis, modelTrust)
  const currentRounded = settlementRound(stationState.current_max_so_far)
  const currentBracket = currentRounded === null ? [] : currentRounded % 2 === 0 ? [currentRounded, currentRounded + 1] : [currentRounded - 1, currentRounded]
  const nextTarget = currentRounded === null ? null : currentRounded + 1
  const nextBracket = nextTarget === null ? [] : nextTarget % 2 === 0 ? [nextTarget, nextTarget + 1] : [nextTarget - 1, nextTarget]

  return {
    oracle: {
      cityKey: WUHAN_CITY_KEY,
      cityName: WUHAN_CITY_NAME,
      stationId: WUHAN_STATION_ID,
      stationName: WUHAN_STATION_NAME,
      latestTime: stationState.obs_time,
      analysisContext,
      settlementContext: {
        market_anchor_station: WUHAN_STATION_ID,
        market_anchor_name: WUHAN_STATION_NAME,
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
        groupKey: 'core_plain',
        groupLabel: '外围平原站组',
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
        groupKey: 'secondary_upwind',
        groupLabel: '次上风向站组',
        stationCount: neighborStates.secondaryUpwindState.station_count,
        stationIds: neighborStates.secondaryUpwindState.station_ids,
        tempMean: neighborStates.secondaryUpwindState.temp_mean,
        dewpointMean: neighborStates.secondaryUpwindState.dewpoint_mean,
        spreadMean: neighborStates.secondaryUpwindState.spread_mean,
        tempDeltaVsAnchor: neighborStates.secondaryUpwindState.temp_delta_mean_vs_city,
        dewpointDeltaVsAnchor: neighborStates.secondaryUpwindState.dewpoint_delta_mean_vs_city,
        tempTrend60mMean: neighborStates.secondaryUpwindState.temp_trend_60m_mean,
        cloudCodeMean: neighborStates.secondaryUpwindState.cloud_code_mean,
      },
      {
        groupKey: 'west_hill',
        groupLabel: '西侧丘陵参考',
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
