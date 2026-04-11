export const TORONTO_CITY_KEY = 'toronto'
export const TORONTO_CITY_NAME = 'Toronto'
export const TORONTO_STATION_ID = 'CYYZ'
export const TORONTO_TIMEZONE = 'America/Toronto'

type WindowStatus = 'pre_window' | 'optimal' | 'degraded' | 'expired'
type Bias = 'supportive' | 'mixed' | 'disruptive' | 'insufficient_data'
type LakeSignal = 'supportive' | 'mixed' | 'disruptive'

type HistoryPoint = {
  time: Date
  temp_c: number | null
  dewpoint_c: number | null
  wind_dir: number | null
  wind_spd: number | null
  cloud_code: number | null
  wx: string | null
}

type StationMeta = {
  name: string
  lat: number
  lon: number
  zone: 'anchor' | 'lakeshore' | 'west_inland' | 'north_inland' | 'east_inland'
  ecccCode?: string
  metarId?: string
}

type GroupState = {
  station_ids: string[]
  station_count: number
  temp_mean: number | null
  dewpoint_mean: number | null
  spread_mean: number | null
  temp_delta_mean_vs_anchor: number | null
  dewpoint_delta_mean_vs_anchor: number | null
  temp_trend_60m_mean: number | null
  cloud_code_mean: number | null
}

type StationSnapshot = {
  stationId: string
  temp_now: number | null
  dewpoint_now: number | null
  temp_trend_60m: number | null
  dewpoint_change_60m: number | null
  wind_dir_now: number | null
  cloud_code_now: number | null
}

type StationState = {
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
}

type ModelMember = {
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

type ModelState = ModelMember & {
  model_temp_now: number | null
  model_dewpoint_now: number | null
  model_wind_speed_now: number | null
  model_wind_dir_now: number | null
  model_cloud_now: number | null
  model_temp_plus1h: number | null
  model_temp_plus2h: number | null
  model_temp_plus3h: number | null
  model_peak_window_start: string | null
  model_peak_window_end: string | null
  model_consensus_score: number | null
  peak_timing_label: string | null
  ensemble_members: ModelMember[]
}

type ModelObservationAlignment = {
  temp_model_minus_obs: number | null
  dewpoint_model_minus_obs: number | null
  wind_dir_model_vs_obs_diff: number | null
  wind_speed_model_minus_obs: number | null
  cloud_model_minus_obs: number | null
}

type ShortHorizonProjection = {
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
  current_settlement_bucket_floor: number
  projected_target_bucket_low: number
  projected_target_bucket_high: number
}

export type TorontoWeatherBundle = {
  oracle: {
    cityKey: string
    cityName: string
    stationId: string
    latestTime: string
    analysisContext: {
      window_status: WindowStatus
      note: string
      hours_to_model_peak: number | null
      model_peak_timing_label: string | null
      model_peak_window_start: string | null
      model_peak_window_end: string | null
    }
    dataSufficiency: {
      analysis_allowed: boolean
      lake_breeze_analysis_allowed: boolean
      active_neighbor_count: number
      active_inland_neighbor_count: number
      active_lakeshore_neighbor_count: number
      status_codes: string[]
    }
    facts: {
      stationState: StationState
      neighborStates: {
        lakeshoreState: GroupState
        westInlandState: GroupState
        northInlandState: GroupState
        eastInlandState: GroupState
        inlandCompositeState: GroupState
        lakeBreezeSignalState: {
          signal: LakeSignal
          score: number
          anchor_onshore_flow: boolean
          anchor_moistening: boolean
          supportiveSignals: string[]
          disruptiveSignals: string[]
        }
      }
      modelState: ModelState | null
      modelObservationAlignment: ModelObservationAlignment | null
      shortHorizonProjection: ShortHorizonProjection | null
    }
    citySpecificAnalysis: {
      diagnosticLabel: string
      chainBias: Bias
      supportiveSignals: string[]
      disruptiveSignals: string[]
    }
    diagnostics: {
      observationSources: {
        primarySource: 'eccc_past_conditions_plus_metar'
        anchorStationId: string
        anchorSourceMix: Array<'eccc' | 'metar'>
        activeEcccStations: Array<{ stationId: string; name: string; ecccCode: string; zone: StationMeta['zone']; historyPoints: number }>
        activeMetarStations: Array<{ stationId: string; name: string; metarId: string; historyPoints: number }>
      }
    }
  }
  signalSummary: {
    weather_scores: {
      continuation_score: number
      exhaustion_score: number
      net_edge_score: number
      model_trust_score: number
    }
    peak_window_projection: {
      current_temp_c: number
      current_max_so_far_c: number
      projected_additional_warming_low_c: number
      projected_additional_warming_high_c: number
      projected_target_bucket_low: number
      projected_target_bucket_high: number
      peak_anchor_time: string | null
      hours_to_peak_anchor: number | null
      peak_window_start: string | null
      peak_window_end: string | null
      peak_timing_label: string | null
      model_consensus_score: number | null
      ensemble_members: ModelMember[]
    }
    short_horizon_projection: ShortHorizonProjection | null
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

const STATIONS: Record<string, StationMeta> = {
  CYYZ: { name: 'Toronto Pearson', lat: 43.6777, lon: -79.6248, zone: 'anchor', ecccCode: 'yyz', metarId: 'CYYZ' },
  CYTZ: { name: 'Toronto City Centre', lat: 43.6275, lon: -79.3962, zone: 'lakeshore', ecccCode: 'ytz', metarId: 'CYTZ' },
  XTO: { name: 'Toronto Downtown', lat: 43.67, lon: -79.4, zone: 'lakeshore', ecccCode: 'xto' },
  WWB: { name: 'Burlington Lift Bridge', lat: 43.3, lon: -79.8, zone: 'lakeshore', ecccCode: 'wwb' },
  XHM: { name: 'Hamilton RBG', lat: 43.29, lon: -79.91, zone: 'lakeshore', ecccCode: 'xhm' },
  CYHM: { name: 'Hamilton Airport', lat: 43.1736, lon: -79.935, zone: 'west_inland', ecccCode: 'yhm', metarId: 'CYHM' },
  CYKF: { name: 'Waterloo Region', lat: 43.4608, lon: -80.3786, zone: 'west_inland', ecccCode: 'ykf', metarId: 'CYKF' },
  ZEL: { name: 'Elora', lat: 43.65, lon: -80.42, zone: 'west_inland', ecccCode: 'zel' },
  OGI: { name: 'Guelph Turfgrass Institute', lat: 43.54, lon: -80.22, zone: 'west_inland', ecccCode: 'ogi' },
  OKN: { name: 'King City North', lat: 43.96, lon: -79.57, zone: 'north_inland', ecccCode: 'okn' },
  TUX: { name: 'Uxbridge West', lat: 44.1, lon: -79.16, zone: 'north_inland', ecccCode: 'tux' },
  XET: { name: 'Egbert', lat: 44.23, lon: -79.78, zone: 'north_inland', ecccCode: 'xet' },
  CYOO: { name: 'Oshawa', lat: 43.9228, lon: -78.8964, zone: 'east_inland', ecccCode: 'yoo', metarId: 'CYOO' },
  OTU: { name: 'Peterborough Trent Farm', lat: 44.35, lon: -78.28, zone: 'east_inland', ecccCode: 'otu' },
}

const WATCH_IDS = Object.keys(STATIONS)
const METAR_IDS = WATCH_IDS.map((id) => STATIONS[id]?.metarId).filter((id): id is string => Boolean(id))
const METAR_TO_STATION_ID = Object.fromEntries(Object.entries(STATIONS).flatMap(([stationId, meta]) => meta.metarId ? [[meta.metarId, stationId]] : []))
const TZ = new Intl.DateTimeFormat('sv-SE', { timeZone: TORONTO_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v))
const safeNum = (v: unknown, d = 0) => (v === null || v === undefined || Number.isNaN(Number(v)) ? d : Number(v))
const round = (v: number | null, digits = 2) => (v === null ? null : Number(v.toFixed(digits)))

const fmtParts = (date: Date) => {
  const parts = TZ.formatToParts(date)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0')
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') }
}

const sameLocalDay = (a: Date, b: Date) => {
  const aa = fmtParts(a)
  const bb = fmtParts(b)
  return aa.year === bb.year && aa.month === bb.month && aa.day === bb.day
}

const localHour = (date: Date) => fmtParts(date).hour
const angularDiff = (a: number | null, b: number | null) => (a === null || b === null ? null : Math.min(Math.abs(a - b) % 360, 360 - (Math.abs(a - b) % 360)))
const cloudCode = (clouds: Array<{ cover?: string }> | undefined) => !clouds?.length ? 0 : clouds.some((x) => x.cover === 'OVC') ? 3 : clouds.some((x) => x.cover === 'BKN') ? 2 : clouds.some((x) => x.cover === 'SCT') ? 1 : 0
const num = (value: unknown) => (value === null || value === undefined || value === '' || value === 'M' || value === 'VRB' ? null : Number.isFinite(Number(value)) ? Number(value) : null)

function localIsoToUtc(localIsoLike: string) {
  const [datePart, timePart = '00:00'] = localIsoLike.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute] = timePart.split(':').map(Number)
  let utcMillis = Date.UTC(year, month - 1, day, hour, minute, 0)
  for (let i = 0; i < 3; i += 1) {
    const parts = TZ.formatToParts(new Date(utcMillis))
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

async function fetchText(url: string) {
  const response = await fetch(url, { headers: { 'User-Agent': 'poly-lite-weather/0.1' }, next: { revalidate: 0 } })
  if (!response.ok) throw new Error(`Request failed: ${response.status} ${response.statusText} ${url}`)
  return await response.text()
}

async function fetchMetarHistory() {
  const records = await fetchJson<Array<Record<string, unknown>>>(`https://aviationweather.gov/api/data/metar?ids=${METAR_IDS.join(',')}&format=json&hours=24`)
  const history: Record<string, HistoryPoint[]> = Object.fromEntries(WATCH_IDS.map((id) => [id, [] as HistoryPoint[]]))
  for (const obs of records) {
    const metarId = String(obs.icaoId || '')
    const id = METAR_TO_STATION_ID[metarId]
    if (!id || !(id in history)) continue
    const obsTime = num(obs.obsTime)
    const temp = num(obs.temp)
    if (obsTime === null || temp === null) continue
    history[id].push({
      time: new Date(obsTime * 1000),
      temp_c: temp,
      dewpoint_c: num(obs.dewp),
      wind_dir: typeof obs.wdir === 'string' && obs.wdir === 'VRB' ? null : num(obs.wdir),
      wind_spd: num(obs.wspd),
      cloud_code: cloudCode((obs.clouds as Array<{ cover?: string }>) || []),
      wx: typeof obs.wxString === 'string' ? obs.wxString : null,
    })
  }
  const today = new Date()
  for (const id of WATCH_IDS) history[id] = history[id].filter((row) => sameLocalDay(row.time, today)).sort((a, b) => a.time.getTime() - b.time.getTime())
  return history
}

const MONTHS: Record<string, string> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
}

const WIND_DIR_TO_DEG: Record<string, number> = {
  N: 0,
  NNE: 23,
  NE: 45,
  ENE: 68,
  E: 90,
  ESE: 113,
  SE: 135,
  SSE: 158,
  S: 180,
  SSW: 203,
  SW: 225,
  WSW: 248,
  W: 270,
  WNW: 293,
  NW: 315,
  NNW: 338,
}

function stripHtml(value: string) {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#176;/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseMetricValue(cell: string) {
  const exact = cell.match(/\((-?\d+(?:\.\d+)?)\)/)
  if (exact) return Number(exact[1])
  const direct = cell.match(/-?\d+(?:\.\d+)?/)
  return direct ? Number(direct[0]) : null
}

function parseWindCell(cell: string) {
  const cleaned = cell.toUpperCase().replace(/\s+/g, ' ').trim()
  if (!cleaned || cleaned === 'N/A') return { dir: null, spd: null }
  if (cleaned.includes('CALM')) return { dir: null, spd: 0 }
  const dirMatch = cleaned.match(/\b(NNE|ENE|ESE|SSE|SSW|WSW|WNW|NNW|NE|SE|SW|NW|N|E|S|W)\b/)
  const speedMatch = cleaned.match(/(\d+)/)
  return {
    dir: dirMatch ? WIND_DIR_TO_DEG[dirMatch[1]] ?? null : null,
    spd: speedMatch ? Number(speedMatch[1]) : null,
  }
}

function conditionToCloudCode(condition: string) {
  const cleaned = condition.toLowerCase()
  if (!cleaned || cleaned === 'n/a' || cleaned === 'na') return null
  if (/(overcast|cloudy|fog|drizzle|rain|showers|snow|flurries|thunderstorm)/.test(cleaned)) return 3
  if (/(mostly cloudy|mainly cloudy)/.test(cleaned)) return 2
  if (/(partly cloudy|partly clouded|a few clouds|mainly sunny|mainly clear)/.test(cleaned)) return 1
  if (/(clear|sunny)/.test(cleaned)) return 0
  return null
}

function parseDateHeading(label: string) {
  const match = label.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/)
  if (!match) return null
  const month = MONTHS[match[2].toLowerCase()]
  if (!month) return null
  return `${match[3]}-${month}-${match[1].padStart(2, '0')}`
}

function parseEcccPastConditions(html: string) {
  const tbody = html.match(/<table[^>]*id="past24Table"[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/i)?.[1]
  if (!tbody) return [] as HistoryPoint[]
  const rows = Array.from(tbody.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi), (match) => match[1])
  const parsed: HistoryPoint[] = []
  let currentDate: string | null = null
  for (const row of rows) {
    if (row.includes('table-date')) {
      currentDate = parseDateHeading(stripHtml(row))
      continue
    }
    if (!currentDate) continue
    const cells = Array.from(row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi), (match) => stripHtml(match[1]))
    if (cells.length < 8) continue
    const timeLabel = cells[0].trim()
    if (!/^\d{1,2}:\d{2}$/.test(timeLabel)) continue
    const time = localIsoToUtc(`${currentDate}T${timeLabel.padStart(5, '0')}`)
    const wind = parseWindCell(cells[4] ?? '')
    parsed.push({
      time,
      temp_c: parseMetricValue(cells[2] ?? ''),
      dewpoint_c: parseMetricValue(cells[7] ?? ''),
      wind_dir: wind.dir,
      wind_spd: wind.spd,
      cloud_code: conditionToCloudCode(cells[1] ?? ''),
      wx: cells[1] && cells[1] !== 'n/a' ? cells[1] : null,
    })
  }
  const today = new Date()
  return parsed.filter((row) => sameLocalDay(row.time, today)).sort((a, b) => a.time.getTime() - b.time.getTime())
}

async function fetchEcccHistory() {
  const history: Record<string, HistoryPoint[]> = Object.fromEntries(WATCH_IDS.map((id) => [id, [] as HistoryPoint[]]))
  await Promise.all(WATCH_IDS.map(async (stationId) => {
    const code = STATIONS[stationId]?.ecccCode
    if (!code) return
    try {
      const html = await fetchText(`https://weather.gc.ca/past_conditions/index_e.html?station=${code}`)
      history[stationId] = parseEcccPastConditions(html)
    } catch {
      history[stationId] = []
    }
  }))
  return history
}

function mergeStationHistory(primary: HistoryPoint[], fallback: HistoryPoint[]) {
  const merged = new Map<number, HistoryPoint>()
  for (const row of fallback) merged.set(row.time.getTime(), { ...row })
  for (const row of primary) {
    const key = row.time.getTime()
    const existing = merged.get(key)
    merged.set(key, existing ? {
      time: row.time,
      temp_c: row.temp_c ?? existing.temp_c,
      dewpoint_c: row.dewpoint_c ?? existing.dewpoint_c,
      wind_dir: row.wind_dir ?? existing.wind_dir,
      wind_spd: row.wind_spd ?? existing.wind_spd,
      cloud_code: row.cloud_code ?? existing.cloud_code,
      wx: row.wx ?? existing.wx,
    } : { ...row })
  }
  return Array.from(merged.values()).sort((a, b) => a.time.getTime() - b.time.getTime())
}

async function fetchModelState(): Promise<ModelState | null> {
  const now = new Date()
  const params = new URLSearchParams({
    latitude: '43.6777',
    longitude: '-79.6248',
    hourly: 'temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,cloud_cover',
    timezone: TORONTO_TIMEZONE,
    forecast_days: '2',
    models: 'gem_hrdps_continental',
  })
  const data = await fetchJson<{
    hourly?: {
      time?: string[]
      temperature_2m?: Array<number | null>
      dew_point_2m?: Array<number | null>
      wind_speed_10m?: Array<number | null>
      wind_direction_10m?: Array<number | null>
      cloud_cover?: Array<number | null>
    }
  }>(`https://api.open-meteo.com/v1/forecast?${params.toString()}`)
  if (!data.hourly?.time?.length) return null

  const rows = data.hourly.time.map((time, index) => ({
    time: localIsoToUtc(time),
    temp: data.hourly?.temperature_2m?.[index] ?? null,
    dewp: data.hourly?.dew_point_2m?.[index] ?? null,
    wspd: data.hourly?.wind_speed_10m?.[index] ?? null,
    wdir: data.hourly?.wind_direction_10m?.[index] ?? null,
    cloud: data.hourly?.cloud_cover?.[index] ?? null,
  })).filter((row) => sameLocalDay(row.time, now))
  if (!rows.length) return null

  let current = rows[0]
  for (const row of rows) {
    if (row.time.getTime() <= now.getTime()) current = row
  }

  const future = rows.filter((row) => row.time.getTime() >= current.time.getTime())
  const peak = future.reduce((best, row) => (row.temp ?? -999) > (best.temp ?? -999) ? row : best, future[0])
  const pick = (hours: number) => {
    const target = new Date(now.getTime() + hours * 3600_000)
    let chosen = rows[0]
    for (const row of rows) {
      if (row.time.getTime() <= target.getTime()) chosen = row
    }
    return chosen
  }

  const plus1 = pick(1)
  const plus2 = pick(2)
  const plus3 = pick(3)
  const peakStart = peak.time
  const peakEnd = peak.time
  const label =
    peak.time.getTime() <= now.getTime()
      ? 'peak_likely_passed'
      : peak.time.getTime() - now.getTime() <= 3600_000
        ? 'near_peak'
        : peak.time.getTime() - now.getTime() <= 3 * 3600_000
          ? 'late_rising_window'
          : 'still_rising_window'

  const member: ModelMember = {
    model_key: 'gem_hrdps_continental',
    model_label: 'HRDPS Continental',
    model_provider: 'open-meteo_gem_hrdps_continental',
    model_reference_time: current.time.toISOString(),
    model_peak_time: peak.time.toISOString(),
    time_to_model_peak: round((peak.time.getTime() - now.getTime()) / 3600_000),
    remaining_model_warming: current.temp === null || peak.temp === null ? null : round(peak.temp - current.temp),
    model_temp_trend_1h: plus1.temp === null || current.temp === null ? null : round(plus1.temp - current.temp),
    model_temp_trend_2h: plus2.temp === null || current.temp === null ? null : round(plus2.temp - current.temp),
    model_temp_plus1h: plus1.temp,
    model_temp_plus2h: plus2.temp,
    model_temp_plus3h: plus3.temp,
  }

  return {
    ...member,
    model_temp_now: current.temp,
    model_dewpoint_now: current.dewp,
    model_wind_speed_now: current.wspd,
    model_wind_dir_now: current.wdir,
    model_cloud_now: current.cloud,
    model_temp_plus1h: plus1.temp,
    model_temp_plus2h: plus2.temp,
    model_temp_plus3h: plus3.temp,
    model_peak_window_start: peakStart.toISOString(),
    model_peak_window_end: peakEnd.toISOString(),
    model_consensus_score: 1,
    peak_timing_label: label,
    ensemble_members: [member],
  }
}

const ago = (rows: HistoryPoint[], field: keyof HistoryPoint, minutes: number) => {
  if (!rows.length) return null
  const target = new Date(rows[rows.length - 1].time.getTime() - minutes * 60_000)
  let chosen: HistoryPoint | null = null
  for (const row of rows) {
    if (row.time.getTime() <= target.getTime()) chosen = row
    else break
  }
  return chosen?.[field] ?? null
}

function computeStationState(rows: HistoryPoint[]): StationState {
  const latest = rows[rows.length - 1]
  const tempNow = latest.temp_c
  const dewNow = latest.dewpoint_c
  const temp30 = ago(rows, 'temp_c', 30) as number | null
  const temp60 = ago(rows, 'temp_c', 60) as number | null
  const temp120 = ago(rows, 'temp_c', 120) as number | null
  const dew60 = ago(rows, 'dewpoint_c', 60) as number | null
  const spreadNow = tempNow !== null && dewNow !== null ? tempNow - dewNow : null
  const spread60 = temp60 !== null && dew60 !== null ? temp60 - dew60 : null
  const last30 = tempNow !== null && temp30 !== null ? tempNow - temp30 : null
  const prev30 = temp30 !== null && temp60 !== null ? temp30 - temp60 : null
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
    wind_dir_now: latest.wind_dir,
    wind_speed_now: latest.wind_spd,
    cloud_code_now: latest.cloud_code,
    cloud_code_change_60m: latest.cloud_code !== null && ago(rows, 'cloud_code', 60) !== null ? round(latest.cloud_code - (ago(rows, 'cloud_code', 60) as number)) : null,
    current_max_so_far: rows.reduce((max, row) => Math.max(max, row.temp_c ?? -999), -999),
  }
}

function summarizeGroup(stationIds: string[], history: Record<string, HistoryPoint[]>, anchor: StationState): GroupState {
  const snapshots = stationIds
    .map((id) => {
      const rows = history[id]
      if (!rows?.length) return null
      const latest = rows[rows.length - 1]
      const temp60 = ago(rows, 'temp_c', 60) as number | null
      const spread = latest.temp_c !== null && latest.dewpoint_c !== null ? latest.temp_c - latest.dewpoint_c : null
      return { id, temp: latest.temp_c, dewp: latest.dewpoint_c, spread, trend: latest.temp_c !== null && temp60 !== null ? latest.temp_c - temp60 : null, cloud: latest.cloud_code }
    })
    .filter(Boolean) as Array<{ id: string; temp: number | null; dewp: number | null; spread: number | null; trend: number | null; cloud: number | null }>
  const avg = (values: number[]) => values.reduce((s, v) => s + v, 0) / values.length
  const temps = snapshots.map((s) => s.temp).filter((v): v is number => v !== null)
  const dews = snapshots.map((s) => s.dewp).filter((v): v is number => v !== null)
  const spreads = snapshots.map((s) => s.spread).filter((v): v is number => v !== null)
  const trends = snapshots.map((s) => s.trend).filter((v): v is number => v !== null)
  const clouds = snapshots.map((s) => s.cloud).filter((v): v is number => v !== null)
  const tempMean = temps.length ? avg(temps) : null
  const dewMean = dews.length ? avg(dews) : null
  return {
    station_ids: snapshots.map((s) => s.id),
    station_count: snapshots.length,
    temp_mean: round(tempMean),
    dewpoint_mean: round(dewMean),
    spread_mean: spreads.length ? round(avg(spreads)) : null,
    temp_delta_mean_vs_anchor: tempMean !== null && anchor.temp_now !== null ? round(tempMean - anchor.temp_now) : null,
    dewpoint_delta_mean_vs_anchor: dewMean !== null && anchor.dewpoint_now !== null ? round(dewMean - anchor.dewpoint_now) : null,
    temp_trend_60m_mean: trends.length ? round(avg(trends)) : null,
    cloud_code_mean: clouds.length ? round(avg(clouds)) : null,
  }
}

function snapshotForStation(stationId: string, history: Record<string, HistoryPoint[]>): StationSnapshot | null {
  const rows = history[stationId]
  if (!rows?.length) return null
  const latest = rows[rows.length - 1]
  const temp60 = ago(rows, 'temp_c', 60) as number | null
  const dew60 = ago(rows, 'dewpoint_c', 60) as number | null
  return {
    stationId,
    temp_now: latest.temp_c,
    dewpoint_now: latest.dewpoint_c,
    temp_trend_60m: latest.temp_c !== null && temp60 !== null ? round(latest.temp_c - temp60) : null,
    dewpoint_change_60m: latest.dewpoint_c !== null && dew60 !== null ? round(latest.dewpoint_c - dew60) : null,
    wind_dir_now: latest.wind_dir,
    cloud_code_now: latest.cloud_code,
  }
}

function mean(values: Array<number | null | undefined>) {
  const filtered = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  if (!filtered.length) return null
  return filtered.reduce((sum, value) => sum + value, 0) / filtered.length
}

function hourDecimal(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TORONTO_TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(date)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0')
  return get('hour') + get('minute') / 60
}

function buildModelObservationAlignment(stationState: StationState, modelState: ModelState | null): ModelObservationAlignment | null {
  if (!modelState) return null
  return {
    temp_model_minus_obs: modelState.model_temp_now === null || stationState.temp_now === null ? null : round(modelState.model_temp_now - stationState.temp_now),
    dewpoint_model_minus_obs: modelState.model_dewpoint_now === null || stationState.dewpoint_now === null ? null : round(modelState.model_dewpoint_now - stationState.dewpoint_now),
    wind_dir_model_vs_obs_diff: round(angularDiff(modelState.model_wind_dir_now, stationState.wind_dir_now)),
    wind_speed_model_minus_obs: modelState.model_wind_speed_now === null || stationState.wind_speed_now === null ? null : round(modelState.model_wind_speed_now - stationState.wind_speed_now),
    cloud_model_minus_obs: modelState.model_cloud_now === null || stationState.cloud_code_now === null ? null : round(modelState.model_cloud_now - stationState.cloud_code_now),
  }
}

function buildShortHorizonProjection(stationState: StationState, modelState: ModelState | null): ShortHorizonProjection | null {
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
  const currentMax = safeNum(stationState.current_max_so_far)
  const projectedPeak = mean([currentMax, predictedPlus1, predictedPlus2, predictedPlus3]) === null
    ? null
    : Math.max(currentMax, safeNum(predictedPlus1, -999), safeNum(predictedPlus2, -999), safeNum(predictedPlus3, -999))
  const projectedAdditional = projectedPeak === null ? null : round(Math.max(0, projectedPeak - currentMax))
  const projectedBucket = Math.round(projectedPeak === null ? currentMax : projectedPeak)

  return {
    anchor_station: TORONTO_STATION_ID,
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
    predicted_peak_temp_c: projectedPeak === null ? null : round(projectedPeak),
    predicted_additional_warming_3h_c: projectedAdditional,
    current_settlement_bucket_floor: Math.round(currentMax),
    projected_target_bucket_low: projectedBucket,
    projected_target_bucket_high: projectedBucket,
  }
}

export async function buildTorontoWeatherBundle(): Promise<TorontoWeatherBundle> {
  const [ecccHistory, metarHistory, modelState] = await Promise.all([fetchEcccHistory(), fetchMetarHistory(), fetchModelState()])
  const history: Record<string, HistoryPoint[]> = Object.fromEntries(WATCH_IDS.map((id) => [id, mergeStationHistory(ecccHistory[id] || [], metarHistory[id] || [])]))
  const anchorRows = history[TORONTO_STATION_ID] || []
  const latestAnchorTime = anchorRows.at(-1)?.time
  if (!latestAnchorTime) throw new Error('Toronto anchor observation history is unavailable')

  const stationState = computeStationState(anchorRows)
  const lakeshoreState = summarizeGroup(['CYTZ', 'XTO', 'WWB'], history, stationState)
  const westInlandState = summarizeGroup(['CYHM', 'CYKF', 'ZEL', 'OGI'], history, stationState)
  const northInlandState = summarizeGroup(['OKN', 'TUX', 'XET'], history, stationState)
  const eastInlandState = summarizeGroup(['CYOO', 'OTU'], history, stationState)
  const directLakefrontState = summarizeGroup(['CYTZ', 'XTO'], history, stationState)
  const westLakefrontState = summarizeGroup(['WWB', 'XHM'], history, stationState)
  const northCorridorState = summarizeGroup(['OKN', 'TUX'], history, stationState)
  const eastCorridorState = summarizeGroup(['CYOO'], history, stationState)
  const lakefrontWatchState = summarizeGroup(['CYTZ', 'XTO', 'WWB', 'XHM'], history, stationState)
  // Keep the core inland composite focused on stations that can plausibly
  // shape the next 1-3 hour thermal background reaching CYYZ.
  const inlandCompositeState = summarizeGroup(['CYHM', 'CYKF', 'CYOO', 'OKN', 'TUX'], history, stationState)
  const cYTZ = snapshotForStation('CYTZ', history)
  const xTO = snapshotForStation('XTO', history)
  const wWB = snapshotForStation('WWB', history)
  const oKN = snapshotForStation('OKN', history)
  const tUX = snapshotForStation('TUX', history)
  const cYOO = snapshotForStation('CYOO', history)

  const anchorOnshoreFlow = stationState.wind_dir_now !== null && stationState.wind_dir_now >= 80 && stationState.wind_dir_now <= 190
  const anchorMoistening = safeNum(stationState.dewpoint_change_60m) > 0.8
  const anchorLaggingInland = safeNum(inlandCompositeState.temp_trend_60m_mean) - safeNum(stationState.warming_rate_1h) >= 0.8
  const anchorKeepingPace = safeNum(stationState.warming_rate_1h) > 0 && safeNum(stationState.warming_rate_1h) >= safeNum(inlandCompositeState.temp_trend_60m_mean) - 0.4
  const broadNorthSupportive = safeNum(northInlandState.temp_trend_60m_mean) > 0 && safeNum(northInlandState.temp_delta_mean_vs_anchor) > -8
  const lakefrontClearlyCooler = safeNum(lakefrontWatchState.temp_delta_mean_vs_anchor) <= -3
  const lakefrontWeakening = safeNum(lakefrontWatchState.temp_trend_60m_mean) <= 0.2
  const eastTransitionWeakening = safeNum(eastInlandState.temp_trend_60m_mean) <= 0.3
  const eastTransitionMoistening = safeNum(cYOO?.dewpoint_change_60m) > 0.6
  const islandWindDir = cYTZ?.wind_dir_now ?? null
  const islandOnshore = islandWindDir !== null && islandWindDir >= 70 && islandWindDir <= 170
  const downtownCooler = safeNum(xTO?.temp_now) - safeNum(stationState.temp_now) <= -2.5
  const downtownWeakening = safeNum(xTO?.temp_trend_60m) <= 0.1
  const downtownMoistening = safeNum(xTO?.dewpoint_change_60m) >= 0.7
  const burlingtonCooler = safeNum(wWB?.temp_now) - safeNum(stationState.temp_now) <= -3
  const burlingtonWeakening = safeNum(wWB?.temp_trend_60m) <= 0.1
  const kingCitySupportive = safeNum(oKN?.temp_trend_60m) >= 0.5 && safeNum(oKN?.temp_now) - safeNum(stationState.temp_now) >= -2
  const uxbridgeSupportive = safeNum(tUX?.temp_trend_60m) >= 0.5 && safeNum(tUX?.temp_now) - safeNum(stationState.temp_now) >= -2
  const directLakefrontCooling = safeNum(directLakefrontState.temp_delta_mean_vs_anchor) <= -2.2
  const directLakefrontWeak = safeNum(directLakefrontState.temp_trend_60m_mean) <= 0.2
  const westLakefrontCooling = safeNum(westLakefrontState.temp_delta_mean_vs_anchor) <= -3.2
  const westLakefrontWeak = safeNum(westLakefrontState.temp_trend_60m_mean) <= 0.2
  const northCorridorStrong = safeNum(northCorridorState.temp_trend_60m_mean) >= 0.55 && safeNum(northCorridorState.temp_delta_mean_vs_anchor) > -3.5
  const northCorridorFading = safeNum(northCorridorState.temp_trend_60m_mean) <= 0.15
  const eastCorridorStrong = safeNum(eastCorridorState.temp_trend_60m_mean) >= 0.6 && safeNum(eastCorridorState.temp_delta_mean_vs_anchor) > -3.5
  const eastCorridorFading = safeNum(eastCorridorState.temp_trend_60m_mean) <= 0.15
  const corridorTrendGap = safeNum(mean([northCorridorState.temp_trend_60m_mean, eastCorridorState.temp_trend_60m_mean])) - safeNum(stationState.warming_rate_1h)
  const directLakefrontStillAdvancing = directLakefrontCooling && safeNum(directLakefrontState.temp_trend_60m_mean) > 0.35
  const corridorDualStrong = northCorridorStrong && eastCorridorStrong
  const softLakeMoisteningOnly = (downtownMoistening || islandOnshore) && !directLakefrontWeak && safeNum(stationState.warming_rate_1h) > 0.5
  const corridorOverrideSupport = corridorDualStrong && directLakefrontStillAdvancing && !anchorLaggingInland && !anchorOnshoreFlow
  const encroachmentWarning = (downtownMoistening || islandOnshore) && directLakefrontWeak && anchorMoistening
  let lakeScore = 0
  const lakeSupport: string[] = []
  const lakeRisk: string[] = []
  if (safeNum(inlandCompositeState.temp_trend_60m_mean) > 0.4) { lakeScore += 1; lakeSupport.push('Inland stations are still warming') }
  if (safeNum(stationState.warming_rate_1h) > 0) { lakeScore += 1 }
  if (!anchorOnshoreFlow) { lakeScore += 1; lakeSupport.push('Anchor wind is not yet cleanly onshore') }
  if (anchorKeepingPace) { lakeScore += 1; lakeSupport.push('CYYZ is still keeping pace with inland warming') }
  if (broadNorthSupportive) { lakeScore += 0.5; lakeSupport.push('Broader north-side inland background is not collapsing') }
  if (kingCitySupportive) { lakeScore += 0.35; lakeSupport.push('King City North still supports inland heating reaching the GTA north side') }
  if (uxbridgeSupportive) { lakeScore += 0.35; lakeSupport.push('Uxbridge still supports an inland corridor east of CYYZ') }
  if (northCorridorStrong) { lakeScore += 0.55; lakeSupport.push('The north corridor is still propagating inland warmth toward the GTA') }
  if (eastCorridorStrong) { lakeScore += 0.45; lakeSupport.push('The east corridor is still warming and has not rolled over yet') }
  if (corridorOverrideSupport) { lakeScore += 0.65; lakeSupport.push('Both inland corridors are still strong while the direct lakefront has not fully stalled, so the anchor can still squeeze out more warming') }
  if (safeNum(lakeshoreState.temp_delta_mean_vs_anchor) <= -1.2) { lakeScore -= 0.8; lakeRisk.push('Immediate lakeshore is notably cooler than the anchor') }
  if (directLakefrontCooling && directLakefrontWeak) { lakeScore -= 1.15; lakeRisk.push('The direct lakefront pair is cooler and stalling, which is more dangerous for CYYZ than a broad lake signal alone') }
  if (westLakefrontCooling && westLakefrontWeak) { lakeScore -= 0.4; lakeRisk.push('The west lakefront remains cool and weak, but this is a softer background warning than a direct downtown cutoff') }
  if (downtownCooler && downtownWeakening) { lakeScore -= 0.9; lakeRisk.push('Toronto Downtown is cooler and no longer warming, which points to stronger near-lake restraint') }
  if (downtownMoistening) { lakeScore -= 0.45; lakeRisk.push('Toronto Downtown is moistening, which supports lake-modified air on the lakefront') }
  if (burlingtonCooler && burlingtonWeakening) { lakeScore -= 0.3; lakeRisk.push('Burlington lakefront remains much cooler and weak, which supports a west-lake moderation signal') }
  if (lakefrontClearlyCooler && lakefrontWeakening) { lakeScore -= 1; lakeRisk.push('The lakeshore watch layer is cooler and no longer warming much') }
  if (eastTransitionWeakening) { lakeScore -= 0.35; lakeRisk.push('The east-side transition station is no longer warming strongly') }
  if (eastTransitionMoistening) { lakeScore -= 0.5; lakeRisk.push('The east-side transition station is moistening, which can precede broader lake influence') }
  if (islandOnshore) { lakeScore -= 0.5; lakeRisk.push('Toronto Island is already in an onshore-looking flow regime') }
  if (anchorOnshoreFlow) { lakeScore -= 1; lakeRisk.push('Anchor wind has shifted into a lake-breeze sector') }
  if (anchorMoistening) { lakeScore -= 1; lakeRisk.push('Rapid moistening suggests lake-modified air') }
  if (anchorLaggingInland) { lakeScore -= 1; lakeRisk.push('CYYZ is now lagging inland warming, which raises the risk of lake influence taking over') }
  if (northCorridorFading) { lakeScore -= 0.45; lakeRisk.push('The north corridor has faded, so inland support into CYYZ is less reliable') }
  if (eastCorridorFading) { lakeScore -= 0.35; lakeRisk.push('The east corridor has faded, reducing the odds that inland momentum keeps spreading') }
  if (corridorTrendGap >= 0.9) { lakeScore -= 0.65; lakeRisk.push('The corridor stations are outpacing CYYZ by too much, which often shows the anchor is losing the best inland feed') }
  if (safeNum(inlandCompositeState.temp_delta_mean_vs_anchor) >= 1 && safeNum(lakeshoreState.temp_delta_mean_vs_anchor) < 0) { lakeScore -= 1.5; lakeRisk.push('Inland-lakeshore thermal split is widening') }
  if (softLakeMoisteningOnly) { lakeScore += 0.35; lakeSupport.push('Lakefront moistening has started, but the anchor and direct lakefront are still advancing enough to delay a clean cutoff') }
  if (encroachmentWarning) { lakeScore -= 0.55; lakeRisk.push('Lakefront moistening is now pairing with a stalled shoreline signal, which is a more credible encroachment setup') }
  const lakeSignal: LakeSignal = lakeScore >= 2 ? 'supportive' : lakeScore <= -2 ? 'disruptive' : 'mixed'

  const hd = hourDecimal(latestAnchorTime)
  const window_status: WindowStatus = hd >= 18 ? 'expired' : hd >= 16.5 ? 'degraded' : hd >= 8 ? 'optimal' : 'pre_window'
  const activeNeighborCount = WATCH_IDS.filter((id) => id !== TORONTO_STATION_ID && (history[id]?.length ?? 0) > 0).length
  const analysis_allowed = anchorRows.length >= 6 && activeNeighborCount >= 4 && window_status !== 'expired'
  const lake_breeze_analysis_allowed = analysis_allowed && lakeshoreState.station_count >= 1 && inlandCompositeState.station_count >= 2
  const status_codes = [
    ...(anchorRows.length >= 6 ? [] : ['anchor_history_too_short']),
    ...(activeNeighborCount >= 4 ? [] : ['not_enough_neighbors']),
    ...(window_status !== 'expired' ? [] : ['outside_valid_window']),
    ...(lakeshoreState.station_count >= 1 ? [] : ['no_lakeshore_watcher']),
    ...(modelState ? [] : ['model_missing']),
  ]
  const warming1h = safeNum(stationState.warming_rate_1h)
  const spreadNow = safeNum(stationState.spread_now)
  const dewpointChange = safeNum(stationState.dewpoint_change_60m)
  const inlandTrend = safeNum(inlandCompositeState.temp_trend_60m_mean)
  const modelObservationAlignment = buildModelObservationAlignment(stationState, modelState)
  const shortHorizonProjection = buildShortHorizonProjection(stationState, modelState)
  const modelTrust = !modelObservationAlignment
    ? 0.3
    : clamp(
      0.8
        - clamp(Math.abs(safeNum(modelObservationAlignment.temp_model_minus_obs)) / 8, 0, 0.28)
        - clamp(safeNum(modelObservationAlignment.wind_dir_model_vs_obs_diff) / 180, 0, 0.12),
      0.3,
      0.9,
    )

  let chainBias: Bias = 'mixed'
  if (!analysis_allowed) {
    chainBias = 'insufficient_data'
  } else if (
    warming1h > 0.3 &&
    inlandTrend > 0.25 &&
    spreadNow >= 4 &&
    lakeSignal !== 'disruptive'
  ) {
    chainBias = 'supportive'
  } else if (
    warming1h <= 0 ||
    dewpointChange > 0.8 ||
    lakeSignal === 'disruptive'
  ) {
    chainBias = 'disruptive'
  }

  const supportiveSignals = Array.from(new Set([
    ...(warming1h > 0 ? ['CYYZ is still warming over the last hour'] : []),
    ...(inlandTrend > 0 ? ['Inland stations are still warming'] : []),
    ...(spreadNow >= 4.5 ? ['Current spread still supports daytime mixing'] : []),
    ...(shortHorizonProjection?.predicted_additional_warming_3h_c !== null && safeNum(shortHorizonProjection?.predicted_additional_warming_3h_c) > 0.4
      ? [`HRDPS bias-corrected path still leaves about ${safeNum(shortHorizonProjection?.predicted_additional_warming_3h_c).toFixed(1)}C of upside over the next three hours`]
      : []),
    ...lakeSupport.filter((item) => item !== 'Inland stations are still warming').slice(0, 2),
  ]))
  const disruptiveSignals = Array.from(new Set([
    ...(warming1h < 0 ? ['CYYZ has already turned cooler over the last hour'] : []),
    ...(dewpointChange > 0.8 ? ['Rapid moistening suggests lake-modified air'] : []),
    ...(shortHorizonProjection?.current_bias_c !== null && safeNum(shortHorizonProjection?.current_bias_c) < -1.2
      ? ['Current observation is running materially below HRDPS at the anchor, which weakens the short-horizon warming path']
      : []),
    ...lakeRisk.slice(0, 3),
  ]))

  const activeEcccStations = WATCH_IDS
    .filter((id) => STATIONS[id].ecccCode && (ecccHistory[id]?.length ?? 0) > 0)
    .map((id) => ({ stationId: id, name: STATIONS[id].name, ecccCode: STATIONS[id].ecccCode as string, zone: STATIONS[id].zone, historyPoints: ecccHistory[id].length }))
  const activeMetarStations = WATCH_IDS
    .filter((id) => STATIONS[id].metarId && (metarHistory[id]?.length ?? 0) > 0)
    .map((id) => ({ stationId: id, name: STATIONS[id].name, metarId: STATIONS[id].metarId as string, historyPoints: metarHistory[id].length }))

  return {
    oracle: {
      cityKey: TORONTO_CITY_KEY,
      cityName: TORONTO_CITY_NAME,
      stationId: TORONTO_STATION_ID,
      latestTime: latestAnchorTime.toISOString(),
      analysisContext: {
        window_status,
        note: window_status === 'optimal' ? 'Main daytime heating window for Toronto.' : window_status === 'degraded' ? 'Late-day heating now competes more directly with lake influence.' : window_status === 'expired' ? 'Primary daytime heating window is over.' : 'Still early before the full inland heating regime develops.',
        hours_to_model_peak: modelState?.time_to_model_peak ?? null,
        model_peak_timing_label: modelState?.peak_timing_label ?? null,
        model_peak_window_start: modelState?.model_peak_window_start ?? null,
        model_peak_window_end: modelState?.model_peak_window_end ?? null,
      },
      dataSufficiency: {
        analysis_allowed,
        lake_breeze_analysis_allowed,
        active_neighbor_count: activeNeighborCount,
        active_inland_neighbor_count: inlandCompositeState.station_count,
        active_lakeshore_neighbor_count: lakeshoreState.station_count,
        status_codes,
      },
      facts: {
        stationState,
        neighborStates: {
          lakeshoreState,
          westInlandState,
          northInlandState,
          eastInlandState,
          inlandCompositeState,
          lakeBreezeSignalState: {
            signal: lakeSignal,
            score: lakeScore,
            anchor_onshore_flow: anchorOnshoreFlow,
            anchor_moistening: anchorMoistening,
            supportiveSignals: lakeSupport,
            disruptiveSignals: lakeRisk,
          },
        },
        modelState,
        modelObservationAlignment,
        shortHorizonProjection,
      },
      citySpecificAnalysis: {
        diagnosticLabel: 'Toronto inland heating versus lake-breeze interruption',
        chainBias,
        supportiveSignals,
        disruptiveSignals,
      },
      diagnostics: {
        observationSources: {
          primarySource: 'eccc_past_conditions_plus_metar',
          anchorStationId: TORONTO_STATION_ID,
          anchorSourceMix: ['eccc', 'metar'],
          activeEcccStations,
          activeMetarStations,
        },
      },
    },
    signalSummary: {
      weather_scores: {
        continuation_score: chainBias === 'supportive' ? 1 : chainBias === 'mixed' ? 0.5 : 0,
        exhaustion_score: chainBias === 'disruptive' ? 1 : chainBias === 'mixed' ? 0.5 : 0,
        net_edge_score: chainBias === 'supportive' ? 1 : chainBias === 'disruptive' ? -1 : 0,
        model_trust_score: Number(modelTrust.toFixed(4)),
      },
      peak_window_projection: {
        current_temp_c: Number(safeNum(stationState.temp_now).toFixed(2)),
        current_max_so_far_c: Number(safeNum(stationState.current_max_so_far).toFixed(2)),
        projected_additional_warming_low_c: Number(safeNum(shortHorizonProjection?.predicted_additional_warming_3h_c).toFixed(2)),
        projected_additional_warming_high_c: Number(safeNum(shortHorizonProjection?.predicted_additional_warming_3h_c).toFixed(2)),
        projected_target_bucket_low: shortHorizonProjection?.projected_target_bucket_low ?? Math.round(safeNum(stationState.current_max_so_far)),
        projected_target_bucket_high: shortHorizonProjection?.projected_target_bucket_high ?? Math.round(safeNum(stationState.current_max_so_far)),
        peak_anchor_time: modelState?.model_peak_time ?? null,
        hours_to_peak_anchor: modelState?.time_to_model_peak ?? null,
        peak_window_start: modelState?.model_peak_window_start ?? null,
        peak_window_end: modelState?.model_peak_window_end ?? null,
        peak_timing_label: modelState?.peak_timing_label ?? null,
        model_consensus_score: modelState?.model_consensus_score ?? null,
        ensemble_members: modelState?.ensemble_members ?? [],
      },
      short_horizon_projection: shortHorizonProjection,
      thesis: supportiveSignals.slice(0, 4).length ? supportiveSignals.slice(0, 4) : ['The anchor does not currently have a strong continuation case'],
      invalidations: [
        'If CYYZ 1h warming turns zero or negative, the continuation case weakens',
        'If dewpoint jumps and spread compresses, lake-modified air is likely gaining control',
        'If inland stations stop warming while the anchor nears peak, further bucket migration becomes less likely',
        'If the next METAR/SPECI keeps printing below the HRDPS-adjusted path, the 3-hour warming chain should be discounted',
      ],
    },
    chainGroups: [
      { groupKey: 'lakeshore', groupLabel: 'Lakeshore watchers', stationCount: lakeshoreState.station_count, stationIds: lakeshoreState.station_ids, tempMean: lakeshoreState.temp_mean, dewpointMean: lakeshoreState.dewpoint_mean, spreadMean: lakeshoreState.spread_mean, tempDeltaVsAnchor: lakeshoreState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: lakeshoreState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: lakeshoreState.temp_trend_60m_mean, cloudCodeMean: lakeshoreState.cloud_code_mean },
      { groupKey: 'lakefront_watch', groupLabel: 'Lakefront watch layer', stationCount: lakefrontWatchState.station_count, stationIds: lakefrontWatchState.station_ids, tempMean: lakefrontWatchState.temp_mean, dewpointMean: lakefrontWatchState.dewpoint_mean, spreadMean: lakefrontWatchState.spread_mean, tempDeltaVsAnchor: lakefrontWatchState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: lakefrontWatchState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: lakefrontWatchState.temp_trend_60m_mean, cloudCodeMean: lakefrontWatchState.cloud_code_mean },
      { groupKey: 'inland_composite', groupLabel: 'Inland composite', stationCount: inlandCompositeState.station_count, stationIds: inlandCompositeState.station_ids, tempMean: inlandCompositeState.temp_mean, dewpointMean: inlandCompositeState.dewpoint_mean, spreadMean: inlandCompositeState.spread_mean, tempDeltaVsAnchor: inlandCompositeState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: inlandCompositeState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: inlandCompositeState.temp_trend_60m_mean, cloudCodeMean: inlandCompositeState.cloud_code_mean },
      { groupKey: 'west_inland', groupLabel: 'West inland', stationCount: westInlandState.station_count, stationIds: westInlandState.station_ids, tempMean: westInlandState.temp_mean, dewpointMean: westInlandState.dewpoint_mean, spreadMean: westInlandState.spread_mean, tempDeltaVsAnchor: westInlandState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: westInlandState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: westInlandState.temp_trend_60m_mean, cloudCodeMean: westInlandState.cloud_code_mean },
      { groupKey: 'north_inland', groupLabel: 'North inland', stationCount: northInlandState.station_count, stationIds: northInlandState.station_ids, tempMean: northInlandState.temp_mean, dewpointMean: northInlandState.dewpoint_mean, spreadMean: northInlandState.spread_mean, tempDeltaVsAnchor: northInlandState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: northInlandState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: northInlandState.temp_trend_60m_mean, cloudCodeMean: northInlandState.cloud_code_mean },
      { groupKey: 'east_inland', groupLabel: 'East inland', stationCount: eastInlandState.station_count, stationIds: eastInlandState.station_ids, tempMean: eastInlandState.temp_mean, dewpointMean: eastInlandState.dewpoint_mean, spreadMean: eastInlandState.spread_mean, tempDeltaVsAnchor: eastInlandState.temp_delta_mean_vs_anchor, dewpointDeltaVsAnchor: eastInlandState.dewpoint_delta_mean_vs_anchor, tempTrend60mMean: eastInlandState.temp_trend_60m_mean, cloudCodeMean: eastInlandState.cloud_code_mean },
    ],
  }
}
