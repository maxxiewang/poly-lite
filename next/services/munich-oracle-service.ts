import { strFromU8, unzipSync } from 'fflate'
import {
  analyzeMunichCitySignals,
  buildMunichSignalSummary,
  computeMunichAnalysisContext,
  MUNICH_CITY_KEY,
  MUNICH_CITY_NAME,
  MUNICH_STATION_ID,
  MUNICH_STATION_NAME,
  MUNICH_TIMEZONE,
  MunichDataSufficiency,
  MunichFacts,
  MunichModelObservationAlignment,
  MunichModelState,
  MunichNeighborGroupState,
  MunichNeighborStates,
  MunichOracleResult,
  MunichStationState,
} from '@/services/munich-weather-service'

const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'
const DWD_BASE_URL =
  'https://opendata.dwd.de/climate_environment/CDC/observations_germany/climate/10_minutes'

type LocalHistoryPoint = {
  time: Date
  temp_c: number | null
  dewpoint_c: number | null
  wind_dir: number | null
  wind_spd: number | null
  wind_gust: number | null
  cloud_code: number | null
  wx: string | null
}

type LatestObservation = {
  source: 'metar' | 'dwd'
  obsTime: number | null
  temp: number | null
  dewp: number | null
  wdir: number | null
  wspd: number | null
  wgst: number | null
  wxString: string | null
  cloudCode: number | null
}

type StationMeta = {
  name: string
  lat: number
  lon: number
  zone:
    | 'urban_core'
    | 'alpine_north_foothill'
    | 'alpine_south_gateway'
    | 'southwest_plain'
    | 'west_plain'
    | 'north_plain'
    | 'east_plain'
  priority: number
  source: 'metar_anchor' | 'metar_remote' | 'dwd'
  dwdId?: string
}

const TZ_FORMATTER = new Intl.DateTimeFormat('sv-SE', {
  timeZone: MUNICH_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

const STATION_META: Record<string, StationMeta> = {
  EDDM: { name: MUNICH_STATION_NAME, lat: 48.3538, lon: 11.7861, zone: 'urban_core', priority: 10, source: 'metar_anchor' },
  LOWS: { name: 'Salzburg', lat: 47.7933, lon: 13.0043, zone: 'alpine_north_foothill', priority: 8, source: 'metar_remote' },
  LOWI: { name: 'Innsbruck', lat: 47.2602, lon: 11.3439, zone: 'alpine_south_gateway', priority: 9, source: 'metar_remote' },
  EDNY: { name: 'Friedrichshafen', lat: 47.6713, lon: 9.5115, zone: 'alpine_north_foothill', priority: 6, source: 'metar_remote' },
  DWD_MUC_CITY: { dwdId: '03379', name: 'Munchen-Stadt', lat: 48.1632, lon: 11.5429, zone: 'urban_core', priority: 10, source: 'dwd' },
  DWD_HOLZKIRCHEN: { dwdId: '02319', name: 'Holzkirchen', lat: 47.8823, lon: 11.6961, zone: 'alpine_north_foothill', priority: 9, source: 'dwd' },
  DWD_OBERHACHING: { dwdId: '07431', name: 'Oberhaching-Laufzorn', lat: 48.013, lon: 11.5524, zone: 'alpine_north_foothill', priority: 8, source: 'dwd' },
  DWD_HOHENPEISSENBERG: { dwdId: '02290', name: 'Hohenpeissenberg', lat: 47.8018, lon: 11.0096, zone: 'alpine_north_foothill', priority: 9, source: 'dwd' },
  DWD_ATTENKAM: { dwdId: '00217', name: 'Attenkam', lat: 47.95, lon: 11.4833, zone: 'southwest_plain', priority: 7, source: 'dwd' },
  DWD_MAISACH: { dwdId: '06346', name: 'Maisach-Galgen', lat: 48.207, lon: 11.2035, zone: 'west_plain', priority: 8, source: 'dwd' },
  DWD_AUGSBURG: { dwdId: '00232', name: 'Augsburg', lat: 48.4253, lon: 10.9318, zone: 'west_plain', priority: 8, source: 'dwd' },
  DWD_ALTOMUENSTER: { dwdId: '00142', name: 'Altomunster-Maisbrunn', lat: 48.3833, lon: 11.25, zone: 'north_plain', priority: 6, source: 'dwd' },
  DWD_WEIHENSTEPHAN: { dwdId: '05404', name: 'Weihenstephan-Durnast', lat: 48.4094, lon: 11.7289, zone: 'north_plain', priority: 7, source: 'dwd' },
  DWD_EBERSBERG: { dwdId: '01103', name: 'Ebersberg-Halbing', lat: 48.1194, lon: 11.9981, zone: 'east_plain', priority: 6, source: 'dwd' },
  DWD_WIELENBACH: { dwdId: '05538', name: 'Wielenbach', lat: 47.8745, lon: 11.1573, zone: 'southwest_plain', priority: 6, source: 'dwd' },
}

const REMOTE_METAR_STATIONS = ['LOWS', 'LOWI', 'EDNY'] as const
const CORE_ZONES = new Set(['west_plain', 'southwest_plain', 'north_plain', 'east_plain'])
const FOEHN_NORTH_ZONES = new Set(['alpine_north_foothill'])
const FOEHN_SOUTH_ZONES = new Set(['alpine_south_gateway'])
const MIN_ANCHOR_HISTORY_POINTS = 6
const MIN_ACTIVE_NEIGHBORS = 3
const MIN_CORE_NEIGHBORS = 3

type DwdDirectoryIndexes = {
  airNow: Map<string, string>
  windNow: Map<string, string>
}

export type MunichChainGroupView = {
  groupKey: string
  groupLabel: string
  stationCount: number
  stationIds: string[]
  tempMean: number | null
  dewpointMean: number | null
  spreadMean: number | null
  tempDeltaVsAnchor: number | null
  dewpointDeltaVsAnchor: number | null
  spreadDeltaVsAnchor: number | null
  tempTrend60mMean: number | null
  cloudCodeMean: number | null
  windAlignmentMean: number | null
}

export type MunichOracleBundle = {
  oracle: MunichOracleResult
  signalSummary: ReturnType<typeof buildMunichSignalSummary>
  chainGroups: MunichChainGroupView[]
  diagnostics: {
    dwdStations: Record<string, { historyPoints: number }>
  }
}

function parseLocalDate(date: Date) {
  const parts = TZ_FORMATTER.formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    second: Number(get('second')),
  }
}

function zonedLocalStringToUtcDate(localIsoLike: string, timeZone: string) {
  const [datePart, timePart = '00:00'] = localIsoLike.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hour, minute] = timePart.split(':').map(Number)
  let utcMillis = Date.UTC(year, month - 1, day, hour, minute, 0)

  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })

  for (let i = 0; i < 3; i += 1) {
    const parts = formatter.formatToParts(new Date(utcMillis))
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0')
    const actualUtcAsLocal = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
    )
    const desiredUtcAsLocal = Date.UTC(year, month - 1, day, hour, minute, 0)
    const diff = desiredUtcAsLocal - actualUtcAsLocal
    utcMillis += diff
    if (diff === 0) break
  }

  return new Date(utcMillis)
}

function localDateKey(date: Date) {
  const parts = parseLocalDate(date)
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
}

function sameLocalDay(a: Date, b: Date) {
  return localDateKey(a) === localDateKey(b)
}

function localHour(date: Date) {
  return parseLocalDate(date).hour
}

function toIsoOrNull(value: Date | null | undefined) {
  return value ? value.toISOString() : null
}

function toNum(value: unknown, fallback: number | null = null) {
  if (value === null || value === undefined || value === '' || value === 'M' || value === 'VRB') return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function cloudCodeFromMetar(clouds: Array<{ cover?: string }> | undefined) {
  if (!clouds?.length) return 0
  const covers = clouds.map((layer) => layer.cover).filter(Boolean)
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
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon)
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360
}

function selectAtOrBefore(rows: LocalHistoryPoint[], target: Date) {
  let selected: LocalHistoryPoint | null = null
  for (const row of rows) {
    if (row.time.getTime() <= target.getTime()) selected = row
    else break
  }
  return selected
}

function valueNMinutesAgo(rows: LocalHistoryPoint[], field: keyof LocalHistoryPoint, minutes: number) {
  if (!rows.length) return null
  const target = new Date(rows[rows.length - 1].time.getTime() - minutes * 60_000)
  return selectAtOrBefore(rows, target)?.[field] ?? null
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'User-Agent': 'poly-lite-weather/0.1',
      ...(init?.headers || {}),
    },
    next: { revalidate: 0 },
  })
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${response.statusText} ${url}`)
  }
  return (await response.json()) as T
}

async function fetchText(url: string) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'poly-lite-weather/0.1' },
    next: { revalidate: 0 },
  })
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${response.statusText} ${url}`)
  }
  return response.text()
}

async function fetchBytes(url: string) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'poly-lite-weather/0.1' },
    next: { revalidate: 0 },
  })
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${response.statusText} ${url}`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

async function fetchMetarHistory() {
  const ids = [MUNICH_STATION_ID, ...REMOTE_METAR_STATIONS].join(',')
  const url = `${AVIATION_METAR_URL}?ids=${ids}&format=json&hours=24`
  const records = await fetchJson<Array<Record<string, unknown>>>(url)

  const history: Record<string, LocalHistoryPoint[]> = {}
  const latestObs: Record<string, LatestObservation> = {}
  for (const stationId of [MUNICH_STATION_ID, ...REMOTE_METAR_STATIONS]) {
    history[stationId] = []
  }

  for (const obs of records) {
    const stationId = String(obs.icaoId || '')
    if (!(stationId in history)) continue

    if (!latestObs[stationId]) {
      latestObs[stationId] = {
        source: 'metar',
        obsTime: toNum(obs.obsTime),
        temp: toNum(obs.temp),
        dewp: toNum(obs.dewp),
        wdir: typeof obs.wdir === 'string' && obs.wdir === 'VRB' ? null : toNum(obs.wdir),
        wspd: toNum(obs.wspd),
        wgst: toNum(obs.wgst),
        wxString: typeof obs.wxString === 'string' ? obs.wxString : null,
        cloudCode: cloudCodeFromMetar((obs.clouds as Array<{ cover?: string }>) || []),
      }
    }

    const obsTime = toNum(obs.obsTime)
    const temp = toNum(obs.temp)
    if (obsTime === null || temp === null) continue
    const time = new Date(obsTime * 1000)
    history[stationId].push({
      time,
      temp_c: temp,
      dewpoint_c: toNum(obs.dewp),
      wind_dir: typeof obs.wdir === 'string' && obs.wdir === 'VRB' ? null : toNum(obs.wdir),
      wind_spd: toNum(obs.wspd, 0),
      wind_gust: toNum(obs.wgst, 0),
      cloud_code: cloudCodeFromMetar((obs.clouds as Array<{ cover?: string }>) || []),
      wx: typeof obs.wxString === 'string' ? obs.wxString : null,
    })
  }

  const today = new Date()
  for (const stationId of Object.keys(history)) {
    history[stationId] = history[stationId]
      .filter((row) => sameLocalDay(row.time, today))
      .sort((a, b) => a.time.getTime() - b.time.getTime())
  }

  return { history, latestObs }
}

async function fetchDwdDirectoryIndexes(): Promise<DwdDirectoryIndexes> {
  const [airHtml, windHtml] = await Promise.all([
    fetchText(`${DWD_BASE_URL}/air_temperature/now/`),
    fetchText(`${DWD_BASE_URL}/wind/now/`),
  ])

  const parseIndex = (html: string, pattern: RegExp) => {
    const map = new Map<string, string>()
    const regex = /<a href="([^"]+)">[^<]+<\/a>/g
    let match: RegExpExecArray | null
    while ((match = regex.exec(html)) !== null) {
      const filename = match[1]
      const idMatch = filename.match(pattern)
      if (!idMatch) continue
      map.set(idMatch[1].padStart(5, '0'), filename)
    }
    return map
  }

  return {
    airNow: parseIndex(airHtml, /10minutenwerte_TU_(\d+)_now\.zip/),
    windNow: parseIndex(windHtml, /10minutenwerte_wind_(\d+)_now\.zip/),
  }
}

function decodeZipText(blob: Uint8Array) {
  const archive = unzipSync(blob)
  const txtEntry = Object.entries(archive).find(([name]) => name.endsWith('.txt'))
  if (!txtEntry) throw new Error('No .txt payload in DWD zip archive')
  return strFromU8(txtEntry[1], true)
}

function parseDwdRows(text: string) {
  const lines = text.split(/\r?\n/).filter(Boolean)
  if (lines.length <= 1) return []
  const headers = lines[0].split(';').map((cell) => cell.trim())
  return lines.slice(1).map((line) => {
    const values = line.split(';')
    const row: Record<string, string> = {}
    headers.forEach((header, index) => {
      row[header] = (values[index] ?? '').trim()
    })
    return row
  })
}

function parseDwdTime(value: string) {
  const cleaned = value.trim()
  const year = Number(cleaned.slice(0, 4))
  const month = Number(cleaned.slice(4, 6))
  const day = Number(cleaned.slice(6, 8))
  const hour = Number(cleaned.slice(8, 10))
  const minute = Number(cleaned.slice(10, 12))
  return new Date(Date.UTC(year, month - 1, day, hour, minute, 0))
}

async function fetchDwdStationSeries(
  logicalId: string,
  meta: StationMeta,
  indexes: DwdDirectoryIndexes,
) {
  const dwdId = meta.dwdId
  if (!dwdId) return { rows: [] as LocalHistoryPoint[] }

  const airFilename = indexes.airNow.get(dwdId)
  const windFilename = indexes.windNow.get(dwdId)

  let airRows: Record<string, string>[] = []
  let windRows: Record<string, string>[] = []

  if (airFilename) {
    const blob = await fetchBytes(`${DWD_BASE_URL}/air_temperature/now/${airFilename}`)
    airRows = parseDwdRows(decodeZipText(blob))
  }
  if (windFilename) {
    const blob = await fetchBytes(`${DWD_BASE_URL}/wind/now/${windFilename}`)
    windRows = parseDwdRows(decodeZipText(blob))
  }

  const byTime = new Map<string, LocalHistoryPoint>()
  const upsert = (time: Date) => {
    const key = time.toISOString()
    const existing = byTime.get(key)
    if (existing) return existing
    const created: LocalHistoryPoint = {
      time,
      temp_c: null,
      dewpoint_c: null,
      wind_dir: null,
      wind_spd: null,
      wind_gust: null,
      cloud_code: 0,
      wx: '',
    }
    byTime.set(key, created)
    return created
  }

  for (const row of airRows) {
    const time = parseDwdTime(row.MESS_DATUM)
    const target = upsert(time)
    target.temp_c = toNum(row.TT_10)
    target.dewpoint_c = toNum(row.TD_10)
  }
  for (const row of windRows) {
    const time = parseDwdTime(row.MESS_DATUM)
    const target = upsert(time)
    target.wind_dir = toNum(row.DD_10)
    target.wind_spd = toNum(row.FF_10)
  }

  const today = new Date()
  const rows = Array.from(byTime.values())
    .filter((row) => sameLocalDay(row.time, today))
    .sort((a, b) => a.time.getTime() - b.time.getTime())

  return { rows }
}

async function fetchDwdNetwork() {
  const indexes = await fetchDwdDirectoryIndexes()
  const stationIds = Object.entries(STATION_META).filter(([, meta]) => meta.source === 'dwd')
  const fetched = await Promise.all(
    stationIds.map(async ([logicalId, meta]) => {
      const data = await fetchDwdStationSeries(logicalId, meta, indexes)
      return [logicalId, data.rows] as const
    }),
  )

  const history: Record<string, LocalHistoryPoint[]> = {}
  const latestObs: Record<string, LatestObservation> = {}
  const diagnostics: Record<string, { historyPoints: number }> = {}

  for (const [logicalId, rows] of fetched) {
    history[logicalId] = rows
    diagnostics[logicalId] = { historyPoints: rows.length }
    const latest = rows.at(-1)
    if (latest) {
      latestObs[logicalId] = {
        source: 'dwd',
        obsTime: latest.time.getTime() / 1000,
        temp: latest.temp_c,
        dewp: latest.dewpoint_c,
        wdir: latest.wind_dir,
        wspd: latest.wind_spd,
        wgst: latest.wind_gust,
        wxString: latest.wx,
        cloudCode: latest.cloud_code,
      }
    }
  }

  return { history, latestObs, diagnostics }
}

async function fetchModelState(): Promise<MunichModelState | null> {
  const specs = [
    {
      key: 'dwd_icon',
      label: 'DWD ICON',
      endpoint: 'https://api.open-meteo.com/v1/dwd-icon',
      provider: 'open-meteo_dwd-icon',
      priority: 1,
    },
    {
      key: 'ecmwf_ifs',
      label: 'ECMWF IFS',
      endpoint: 'https://api.open-meteo.com/v1/ecmwf',
      provider: 'open-meteo_ecmwf-ifs',
      priority: 2,
    },
    {
      key: 'meteofrance',
      label: 'Meteo-France',
      endpoint: 'https://api.open-meteo.com/v1/meteofrance',
      provider: 'open-meteo_meteofrance',
      priority: 3,
    },
  ] as const

  const now = new Date()
  const requests = specs.map(async (spec) => {
    const params = new URLSearchParams({
      latitude: '48.3538',
      longitude: '11.7861',
      hourly:
        'temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m,shortwave_radiation,cloud_cover',
      timezone: MUNICH_TIMEZONE,
      forecast_days: '2',
    })
    const data = await fetchJson<{
      hourly?: {
        time?: string[]
        temperature_2m?: Array<number | null>
        dew_point_2m?: Array<number | null>
        wind_speed_10m?: Array<number | null>
        wind_direction_10m?: Array<number | null>
        shortwave_radiation?: Array<number | null>
        cloud_cover?: Array<number | null>
      }
    }>(`${spec.endpoint}?${params.toString()}`)

    const hourly = data.hourly
    if (!hourly?.time?.length) return null
    const rows = hourly.time.map((time, index) => ({
      time: zonedLocalStringToUtcDate(time, MUNICH_TIMEZONE),
      temperature_2m: hourly.temperature_2m?.[index] ?? null,
      dew_point_2m: hourly.dew_point_2m?.[index] ?? null,
      wind_speed_10m: hourly.wind_speed_10m?.[index] ?? null,
      wind_direction_10m: hourly.wind_direction_10m?.[index] ?? null,
      shortwave_radiation: hourly.shortwave_radiation?.[index] ?? null,
      cloud_cover: hourly.cloud_cover?.[index] ?? null,
    }))
    const todayRows = rows.filter((row) => sameLocalDay(row.time, now))
    if (!todayRows.length) return null
    let current = todayRows[0]
    for (const row of todayRows) {
      if (row.time.getTime() <= now.getTime()) current = row
    }
    const futureRows = todayRows.filter((row) => row.time.getTime() >= current.time.getTime())
    const peak = futureRows.reduce((best, row) =>
      (row.temperature_2m ?? -999) > (best.temperature_2m ?? -999) ? row : best,
    futureRows[0])
    const valueAfterHours = (hours: number, field: keyof typeof current) => {
      const target = new Date(now.getTime() + hours * 3600_000)
      let selected = todayRows[0]
      for (const row of todayRows) {
        if (row.time.getTime() <= target.getTime()) selected = row
      }
      return selected[field]
    }

    return {
      model_key: spec.key,
      model_label: spec.label,
      model_provider: spec.provider,
      model_reference_time: current.time.toISOString(),
      model_data_age_hours: Number(((now.getTime() - current.time.getTime()) / 3600_000).toFixed(2)),
      model_temp_now: current.temperature_2m,
      model_dewpoint_now: current.dew_point_2m,
      model_wind_speed_now: current.wind_speed_10m,
      model_wind_dir_now: current.wind_direction_10m,
      model_cloud_now: current.cloud_cover,
      model_radiation_now: current.shortwave_radiation,
      model_temp_plus1h: valueAfterHours(1, 'temperature_2m') as number | null,
      model_temp_plus2h: valueAfterHours(2, 'temperature_2m') as number | null,
      model_temp_plus3h: valueAfterHours(3, 'temperature_2m') as number | null,
      model_temp_trend_1h:
        (valueAfterHours(1, 'temperature_2m') as number | null) === null || current.temperature_2m === null
          ? null
          : Number(((valueAfterHours(1, 'temperature_2m') as number) - current.temperature_2m).toFixed(2)),
      model_temp_trend_2h:
        (valueAfterHours(2, 'temperature_2m') as number | null) === null || current.temperature_2m === null
          ? null
          : Number(((valueAfterHours(2, 'temperature_2m') as number) - current.temperature_2m).toFixed(2)),
      model_peak_time: peak.time.toISOString(),
      time_to_model_peak: Number(((peak.time.getTime() - now.getTime()) / 3600_000).toFixed(2)),
      remaining_model_warming:
        peak.temperature_2m === null || current.temperature_2m === null
          ? null
          : Number((peak.temperature_2m - current.temperature_2m).toFixed(2)),
    } satisfies MunichModelState
  })

  const states = (await Promise.all(requests)).filter(Boolean) as MunichModelState[]
  if (!states.length) return null
  const primary = states[0]
  const peakTimes = states
    .map((state) => (state.model_peak_time ? new Date(state.model_peak_time) : null))
    .filter(Boolean) as Date[]
  const hoursToPeak = states.map((state) => state.time_to_model_peak).filter((value): value is number => value !== null)
  const remaining = states.map((state) => state.remaining_model_warming).filter((value): value is number => value !== null)
  const trend1h = states.map((state) => state.model_temp_trend_1h).filter((value): value is number => value !== null)
  const trend2h = states.map((state) => state.model_temp_trend_2h).filter((value): value is number => value !== null)
  const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)]
  }
  const avg = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const peakWindowStart = peakTimes.length ? new Date(Math.min(...peakTimes.map((time) => time.getTime()))) : null
  const peakWindowEnd = peakTimes.length ? new Date(Math.max(...peakTimes.map((time) => time.getTime()))) : null
  const spanHours =
    peakWindowStart && peakWindowEnd ? (peakWindowEnd.getTime() - peakWindowStart.getTime()) / 3600_000 : null
  const peakTimingLabel =
    !hoursToPeak.length
      ? 'unknown'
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
    time_to_model_peak: hoursToPeak.length ? Number(median(hoursToPeak).toFixed(2)) : null,
    remaining_model_warming: remaining.length ? Number(avg(remaining).toFixed(2)) : null,
    model_temp_trend_1h: trend1h.length ? Number(avg(trend1h).toFixed(2)) : null,
    model_temp_trend_2h: trend2h.length ? Number(avg(trend2h).toFixed(2)) : null,
    model_peak_window_start: toIsoOrNull(peakWindowStart),
    model_peak_window_end: toIsoOrNull(peakWindowEnd),
    peak_timing_label: peakTimingLabel,
    model_consensus_score: spanHours === null ? null : Number(Math.max(0, Math.min(1, 1 - spanHours / 3)).toFixed(4)),
    peak_window_span_hours: spanHours === null ? null : Number(spanHours.toFixed(2)),
    ensemble_members: states.map((state) => ({
      model_key: state.model_key,
      model_label: state.model_label,
      model_provider: state.model_provider,
      model_reference_time: state.model_reference_time,
      model_peak_time: state.model_peak_time,
      time_to_model_peak: state.time_to_model_peak,
      remaining_model_warming: state.remaining_model_warming,
      model_temp_trend_1h: state.model_temp_trend_1h,
      model_temp_trend_2h: state.model_temp_trend_2h,
    })),
  }
}

function computeStationState(rows: LocalHistoryPoint[]): MunichStationState {
  const latest = rows[rows.length - 1]
  const tempNow = latest.temp_c
  const dewNow = latest.dewpoint_c
  const spreadNow = tempNow !== null && dewNow !== null ? tempNow - dewNow : null
  const temp30 = valueNMinutesAgo(rows, 'temp_c', 30) as number | null
  const temp60 = valueNMinutesAgo(rows, 'temp_c', 60) as number | null
  const temp120 = valueNMinutesAgo(rows, 'temp_c', 120) as number | null
  const dew60 = valueNMinutesAgo(rows, 'dewpoint_c', 60) as number | null
  const spread60 = temp60 !== null && dew60 !== null ? temp60 - dew60 : null
  const last30Rate = tempNow !== null && temp30 !== null ? tempNow - temp30 : null
  const prev30Rate = temp30 !== null && temp60 !== null ? temp30 - temp60 : null
  const morningRows = rows.filter((row) => {
    const hour = localHour(row.time)
    return hour >= 8 && hour <= 10
  })
  const morningBase =
    morningRows.length && morningRows.some((row) => row.temp_c !== null)
      ? morningRows.reduce((sum, row) => sum + (row.temp_c ?? 0), 0) /
        morningRows.filter((row) => row.temp_c !== null).length
      : rows[0].temp_c

  return {
    obs_time: latest.time.toISOString(),
    temp_now: tempNow,
    dewpoint_now: dewNow,
    spread_now: spreadNow,
    temp_change_30m: tempNow !== null && temp30 !== null ? Number((tempNow - temp30).toFixed(2)) : null,
    temp_change_60m: tempNow !== null && temp60 !== null ? Number((tempNow - temp60).toFixed(2)) : null,
    temp_change_120m: tempNow !== null && temp120 !== null ? Number((tempNow - temp120).toFixed(2)) : null,
    warming_rate_1h: tempNow !== null && temp60 !== null ? Number((tempNow - temp60).toFixed(2)) : null,
    warming_rate_2h:
      tempNow !== null && temp120 !== null ? Number(((tempNow - temp120) / 2).toFixed(2)) : null,
    warming_acceleration:
      last30Rate !== null && prev30Rate !== null ? Number((last30Rate - prev30Rate).toFixed(2)) : null,
    dewpoint_change_60m:
      dewNow !== null && dew60 !== null ? Number((dewNow - dew60).toFixed(2)) : null,
    spread_change_60m:
      spreadNow !== null && spread60 !== null ? Number((spreadNow - spread60).toFixed(2)) : null,
    wind_dir_now: latest.wind_dir,
    wind_speed_now: latest.wind_spd,
    wind_dir_change_60m: angularDiff(latest.wind_dir, valueNMinutesAgo(rows, 'wind_dir', 60) as number | null),
    wind_speed_change_60m:
      latest.wind_spd !== null && (valueNMinutesAgo(rows, 'wind_spd', 60) as number | null) !== null
        ? Number((latest.wind_spd - ((valueNMinutesAgo(rows, 'wind_spd', 60) as number) ?? 0)).toFixed(2))
        : null,
    cloud_code_now: latest.cloud_code,
    cloud_code_change_60m:
      latest.cloud_code !== null && (valueNMinutesAgo(rows, 'cloud_code', 60) as number | null) !== null
        ? Number((latest.cloud_code - ((valueNMinutesAgo(rows, 'cloud_code', 60) as number) ?? 0)).toFixed(2))
        : null,
    current_max_so_far: rows.reduce((max, row) => Math.max(max, row.temp_c ?? -999), -999),
    distance_above_morning_base:
      tempNow !== null && morningBase !== null ? Number((tempNow - morningBase).toFixed(2)) : null,
    wx_now: latest.wx,
  }
}

function buildNeighborSnapshot(stationId: string, rows: LocalHistoryPoint[]) {
  if (!rows.length) return null
  const latest = rows[rows.length - 1]
  const temp60 = valueNMinutesAgo(rows, 'temp_c', 60) as number | null
  const dewNow = latest.dewpoint_c
  const meta = STATION_META[stationId]
  return {
    station_id: stationId,
    name: meta.name,
    zone: meta.zone,
    distance_km: Number(haversineKm(48.3538, 11.7861, meta.lat, meta.lon).toFixed(1)),
    bearing_from_city: Number(bearingDegrees(48.3538, 11.7861, meta.lat, meta.lon).toFixed(1)),
    temp_now: latest.temp_c,
    dewpoint_now: dewNow,
    spread_now: latest.temp_c !== null && dewNow !== null ? Number((latest.temp_c - dewNow).toFixed(2)) : null,
    temp_trend_60m: latest.temp_c !== null && temp60 !== null ? Number((latest.temp_c - temp60).toFixed(2)) : null,
    wind_dir_now: latest.wind_dir,
    wind_spd_now: latest.wind_spd,
    cloud_code_now: latest.cloud_code,
    wx_now: latest.wx,
  }
}

function summarizeStationGroup(
  stations: Array<ReturnType<typeof buildNeighborSnapshot> extends infer T ? Exclude<T, null> : never>,
  cityState: MunichStationState,
): MunichNeighborGroupState {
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
      wx_codes_present: [],
    }
  }
  const avg = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const temps = stations.map((station) => station.temp_now).filter((value): value is number => value !== null)
  const dews = stations.map((station) => station.dewpoint_now).filter((value): value is number => value !== null)
  const spreads = stations.map((station) => station.spread_now).filter((value): value is number => value !== null)
  const trends = stations.map((station) => station.temp_trend_60m).filter((value): value is number => value !== null)
  const clouds = stations.map((station) => station.cloud_code_now).filter((value): value is number => value !== null)
  const alignments = stations
    .map((station) => angularDiff(station.wind_dir_now, cityState.wind_dir_now))
    .filter((value): value is number => value !== null)

  const tempMean = temps.length ? avg(temps) : null
  const dewMean = dews.length ? avg(dews) : null
  const spreadMean = spreads.length ? avg(spreads) : null

  return {
    station_ids: stations.map((station) => station.station_id),
    station_count: stations.length,
    temp_mean: tempMean === null ? null : Number(tempMean.toFixed(2)),
    temp_min: temps.length ? Number(Math.min(...temps).toFixed(2)) : null,
    temp_max: temps.length ? Number(Math.max(...temps).toFixed(2)) : null,
    temp_delta_mean_vs_city:
      tempMean !== null && cityState.temp_now !== null ? Number((tempMean - cityState.temp_now).toFixed(2)) : null,
    dewpoint_mean: dewMean === null ? null : Number(dewMean.toFixed(2)),
    dewpoint_delta_mean_vs_city:
      dewMean !== null && cityState.dewpoint_now !== null ? Number((dewMean - cityState.dewpoint_now).toFixed(2)) : null,
    spread_mean: spreadMean === null ? null : Number(spreadMean.toFixed(2)),
    spread_delta_mean_vs_city:
      spreadMean !== null && cityState.spread_now !== null ? Number((spreadMean - cityState.spread_now).toFixed(2)) : null,
    temp_trend_60m_mean: trends.length ? Number(avg(trends).toFixed(2)) : null,
    temp_trend_60m_min: trends.length ? Number(Math.min(...trends).toFixed(2)) : null,
    temp_trend_60m_max: trends.length ? Number(Math.max(...trends).toFixed(2)) : null,
    wind_alignment_mean: alignments.length ? Number(avg(alignments).toFixed(2)) : null,
    cloud_code_mean: clouds.length ? Number(avg(clouds).toFixed(2)) : null,
    cloud_code_max: clouds.length ? Number(Math.max(...clouds).toFixed(2)) : null,
    wx_codes_present: Array.from(new Set(stations.map((station) => station.wx_now).filter(Boolean))) as string[],
  }
}

function computeFoehnSignal(
  cityState: MunichStationState,
  northState: MunichNeighborGroupState,
  southState: MunichNeighborGroupState,
): MunichNeighborStates['foehnSignalState'] {
  const supportiveSignals: string[] = []
  const disruptiveSignals: string[] = []
  let score = 0

  if (southState.temp_delta_mean_vs_city !== null && southState.temp_delta_mean_vs_city >= 1.5) {
    supportiveSignals.push('阿尔卑斯南侧/山口站整体更暖，具备向北侧输入暖空气的背景。')
    score += 1
  }
  if (southState.spread_delta_mean_vs_city !== null && southState.spread_delta_mean_vs_city >= 1.5) {
    supportiveSignals.push('阿尔卑斯南侧/山口站整体更干，符合焚风型暖干下沉的前置信号。')
    score += 1
  }
  if (northState.temp_trend_60m_mean !== null && northState.temp_trend_60m_mean > 0) {
    supportiveSignals.push('阿尔卑斯北麓站最近1小时仍在升温，说明山前暖干推进仍在延续。')
    score += 1
  }
  if (northState.temp_delta_mean_vs_city !== null && northState.temp_delta_mean_vs_city >= 0) {
    supportiveSignals.push('阿尔卑斯北麓站整体不比 EDDM 更冷，山前并未显示冷池阻断。')
    score += 1
  }

  if (cityState.wind_dir_now !== null && cityState.wind_dir_now >= 120 && cityState.wind_dir_now <= 220) {
    supportiveSignals.push('EDDM 当前风向落在偏南象限，和潜在焚风入流方向并不冲突。')
    score += 1
  }
  if (cityState.spread_change_60m !== null && cityState.spread_change_60m > 0) {
    supportiveSignals.push('EDDM 最近1小时温露差继续扩大，符合暖干混合增强的地面响应。')
    score += 1
  }

  if (southState.station_count > 0 && southState.temp_delta_mean_vs_city !== null && southState.temp_delta_mean_vs_city < 0) {
    disruptiveSignals.push('阿尔卑斯南侧/山口站并不比 EDDM 更暖，南侧热力优势不足。')
    score -= 1
  }
  if (southState.station_count > 0 && southState.spread_delta_mean_vs_city !== null && southState.spread_delta_mean_vs_city < 0) {
    disruptiveSignals.push('阿尔卑斯南侧/山口站并不更干，典型焚风暖干信号偏弱。')
    score -= 1
  }
  if (northState.station_count > 0 && northState.temp_trend_60m_mean !== null && northState.temp_trend_60m_mean < 0) {
    disruptiveSignals.push('阿尔卑斯北麓站最近1小时转为降温，山前链路未见继续推进。')
    score -= 2
  }
  if (cityState.wind_dir_now !== null && (cityState.wind_dir_now >= 260 || cityState.wind_dir_now <= 40)) {
    disruptiveSignals.push('EDDM 当前风向更接近西北向冷平流背景，不利于典型南侧焚风输入。')
    score -= 1
  }
  if (cityState.warming_rate_1h !== null && cityState.warming_rate_1h < 0) {
    disruptiveSignals.push('EDDM 本站已转为降温，即使上游存在焚风背景也难支持继续刷高。')
    score -= 2
  }

  return {
    signal: score >= 4 ? 'supportive' : score <= -2 ? 'disruptive' : 'mixed',
    score,
    north_station_count: northState.station_count,
    south_station_count: southState.station_count,
    north_temp_trend_60m_mean: northState.temp_trend_60m_mean,
    south_temp_delta_mean_vs_city: southState.temp_delta_mean_vs_city,
    south_spread_delta_mean_vs_city: southState.spread_delta_mean_vs_city,
    supportiveSignals,
    disruptiveSignals,
  }
}

function computeNeighborStates(
  cityState: MunichStationState,
  historyFrames: Record<string, LocalHistoryPoint[]>,
): MunichNeighborStates {
  const snapshots = Object.entries(historyFrames)
    .filter(([stationId]) => stationId !== MUNICH_STATION_ID)
    .map(([stationId, rows]) => buildNeighborSnapshot(stationId, rows))
    .filter(Boolean) as Array<Exclude<ReturnType<typeof buildNeighborSnapshot>, null>>

  const coreStations = snapshots.filter((station) => CORE_ZONES.has(station.zone))
  const foehnNorthStations = snapshots.filter((station) => FOEHN_NORTH_ZONES.has(station.zone))
  const foehnSouthStations = snapshots.filter((station) => FOEHN_SOUTH_ZONES.has(station.zone))

  const coreNeighborState = summarizeStationGroup(coreStations, cityState)
  const foehnNorthState = summarizeStationGroup(foehnNorthStations, cityState)
  const foehnSouthState = summarizeStationGroup(foehnSouthStations, cityState)
  const foehnSignalState = computeFoehnSignal(cityState, foehnNorthState, foehnSouthState)

  return {
    coreNeighborState,
    foehnNorthState,
    foehnSouthState,
    foehnSignalState,
  }
}

function computeModelObservationAlignment(
  cityState: MunichStationState,
  modelState: MunichModelState | null,
): MunichModelObservationAlignment | null {
  if (!modelState) return null
  const diff = (a: number | null, b: number | null) => (a !== null && b !== null ? Number((a - b).toFixed(2)) : null)
  return {
    temp_model_minus_obs: diff(modelState.model_temp_now, cityState.temp_now),
    dewpoint_model_minus_obs: diff(modelState.model_dewpoint_now, cityState.dewpoint_now),
    wind_dir_model_vs_obs_diff: angularDiff(modelState.model_wind_dir_now, cityState.wind_dir_now),
    wind_speed_model_minus_obs: diff(modelState.model_wind_speed_now, cityState.wind_speed_now),
    cloud_model_minus_obs:
      modelState.model_cloud_now !== null && cityState.cloud_code_now !== null
        ? Number((modelState.model_cloud_now - cityState.cloud_code_now * 33).toFixed(2))
        : null,
  }
}

function assessDataSufficiency(
  anchorRows: LocalHistoryPoint[],
  historyFrames: Record<string, LocalHistoryPoint[]>,
  modelState: MunichModelState | null,
  analysisContext: MunichOracleResult['analysisContext'],
): MunichDataSufficiency {
  const activeNeighbors = Object.entries(historyFrames)
    .filter(([stationId, rows]) => stationId !== MUNICH_STATION_ID && rows.length)
    .map(([stationId]) => stationId)
  const coreNeighbors = activeNeighbors.filter((stationId) => CORE_ZONES.has(STATION_META[stationId].zone))
  const foehnNorthNeighbors = activeNeighbors.filter((stationId) => FOEHN_NORTH_ZONES.has(STATION_META[stationId].zone))
  const foehnSouthNeighbors = activeNeighbors.filter((stationId) => FOEHN_SOUTH_ZONES.has(STATION_META[stationId].zone))
  const hardBlockCodes: string[] = []
  const softBlockCodes: string[] = []
  const hardBlockReasons: string[] = []
  const softBlockReasons: string[] = []
  const addHard = (code: string, reason: string) => {
    hardBlockCodes.push(code)
    hardBlockReasons.push(reason)
  }
  const addSoft = (code: string, reason: string) => {
    softBlockCodes.push(code)
    softBlockReasons.push(reason)
  }

  if (!anchorRows.length) addHard('no_anchor_data', 'anchor station has no valid METAR history')
  else if (anchorRows.length < MIN_ANCHOR_HISTORY_POINTS) addHard('anchor_history_too_short', 'anchor station history is too short for intraday trend analysis')

  if (activeNeighbors.length < MIN_ACTIVE_NEIGHBORS) addHard('not_enough_neighbors', 'not enough nearby observation stations')
  else if (coreNeighbors.length < MIN_CORE_NEIGHBORS) addHard('not_enough_core_neighbors', 'not enough core plain observation stations')

  if (analysisContext.window_status === 'expired') addHard('outside_valid_window', 'outside the recommended daytime heating window')
  if (!modelState) addSoft('model_missing', 'model layer unavailable')
  if (foehnNorthNeighbors.length < 1) addSoft('not_enough_foehn_north_watchers', 'not enough alpine north foehn watcher stations')
  if (foehnSouthNeighbors.length < 1) addSoft('not_enough_foehn_south_watchers', 'not enough alpine south foehn watcher stations')

  return {
    anchor_ok: anchorRows.length >= MIN_ANCHOR_HISTORY_POINTS,
    neighbor_count_ok: activeNeighbors.length >= MIN_ACTIVE_NEIGHBORS,
    core_neighbor_ok: coreNeighbors.length >= MIN_CORE_NEIGHBORS,
    model_ok: !!modelState,
    time_window_ok: analysisContext.window_status !== 'expired',
    foehn_north_ok: foehnNorthNeighbors.length >= 1,
    foehn_south_ok: foehnSouthNeighbors.length >= 1,
    active_neighbor_count: activeNeighbors.length,
    active_core_neighbor_count: coreNeighbors.length,
    active_foehn_north_count: foehnNorthNeighbors.length,
    active_foehn_south_count: foehnSouthNeighbors.length,
    analysis_allowed: hardBlockCodes.length === 0,
    foehn_analysis_allowed: hardBlockCodes.length === 0 && foehnNorthNeighbors.length >= 1 && foehnSouthNeighbors.length >= 1,
    hard_block_codes: hardBlockCodes,
    soft_block_codes: softBlockCodes,
    status_codes: [...hardBlockCodes, ...softBlockCodes],
    hard_block_reasons: hardBlockReasons,
    soft_block_reasons: softBlockReasons,
    blocking_reasons: [...hardBlockReasons, ...softBlockReasons],
  }
}

export async function buildMunichOracleBundle(): Promise<MunichOracleBundle> {
  const [metarNetwork, dwdNetwork, modelState] = await Promise.all([
    fetchMetarHistory(),
    fetchDwdNetwork(),
    fetchModelState(),
  ])

  const historyFrames: Record<string, LocalHistoryPoint[]> = {
    [MUNICH_STATION_ID]: metarNetwork.history[MUNICH_STATION_ID] || [],
    LOWS: metarNetwork.history.LOWS || [],
    LOWI: metarNetwork.history.LOWI || [],
    EDNY: metarNetwork.history.EDNY || [],
    ...dwdNetwork.history,
  }

  const latestAnchorTime = historyFrames[MUNICH_STATION_ID].at(-1)?.time
  if (!latestAnchorTime) {
    throw new Error('Munich anchor METAR history is unavailable')
  }

  const stationState = computeStationState(historyFrames[MUNICH_STATION_ID])
  const neighborStates = computeNeighborStates(stationState, historyFrames)
  const analysisContext = computeMunichAnalysisContext(latestAnchorTime, modelState)
  const dataSufficiency = assessDataSufficiency(historyFrames[MUNICH_STATION_ID], historyFrames, modelState, analysisContext)
  const facts: MunichFacts = {
    stationState,
    neighborStates,
    modelState,
    modelEnsembleMembers: modelState?.ensemble_members ?? [],
    modelObservationAlignment: computeModelObservationAlignment(stationState, modelState),
  }

  const oracle: MunichOracleResult = {
    cityKey: MUNICH_CITY_KEY,
    cityName: MUNICH_CITY_NAME,
    stationId: MUNICH_STATION_ID,
    observationNetwork: 'hybrid_metar_dwd',
    latestTime: latestAnchorTime.toISOString(),
    analysisContext,
    dataSufficiency,
    facts,
    citySpecificAnalysis: analyzeMunichCitySignals(facts, dataSufficiency),
  }

  const chainGroups: MunichChainGroupView[] = [
    {
      groupKey: 'core_plain',
      groupLabel: '平原核心站组',
      stationCount: neighborStates.coreNeighborState.station_count,
      stationIds: neighborStates.coreNeighborState.station_ids,
      tempMean: neighborStates.coreNeighborState.temp_mean,
      dewpointMean: neighborStates.coreNeighborState.dewpoint_mean,
      spreadMean: neighborStates.coreNeighborState.spread_mean,
      tempDeltaVsAnchor: neighborStates.coreNeighborState.temp_delta_mean_vs_city,
      dewpointDeltaVsAnchor: neighborStates.coreNeighborState.dewpoint_delta_mean_vs_city,
      spreadDeltaVsAnchor: neighborStates.coreNeighborState.spread_delta_mean_vs_city,
      tempTrend60mMean: neighborStates.coreNeighborState.temp_trend_60m_mean,
      cloudCodeMean: neighborStates.coreNeighborState.cloud_code_mean,
      windAlignmentMean: neighborStates.coreNeighborState.wind_alignment_mean,
    },
    {
      groupKey: 'foehn_north',
      groupLabel: '焚风北麓站组',
      stationCount: neighborStates.foehnNorthState?.station_count ?? 0,
      stationIds: neighborStates.foehnNorthState?.station_ids ?? [],
      tempMean: neighborStates.foehnNorthState?.temp_mean ?? null,
      dewpointMean: neighborStates.foehnNorthState?.dewpoint_mean ?? null,
      spreadMean: neighborStates.foehnNorthState?.spread_mean ?? null,
      tempDeltaVsAnchor: neighborStates.foehnNorthState?.temp_delta_mean_vs_city ?? null,
      dewpointDeltaVsAnchor: neighborStates.foehnNorthState?.dewpoint_delta_mean_vs_city ?? null,
      spreadDeltaVsAnchor: neighborStates.foehnNorthState?.spread_delta_mean_vs_city ?? null,
      tempTrend60mMean: neighborStates.foehnNorthState?.temp_trend_60m_mean ?? null,
      cloudCodeMean: neighborStates.foehnNorthState?.cloud_code_mean ?? null,
      windAlignmentMean: neighborStates.foehnNorthState?.wind_alignment_mean ?? null,
    },
    {
      groupKey: 'foehn_south',
      groupLabel: '焚风南侧站组',
      stationCount: neighborStates.foehnSouthState?.station_count ?? 0,
      stationIds: neighborStates.foehnSouthState?.station_ids ?? [],
      tempMean: neighborStates.foehnSouthState?.temp_mean ?? null,
      dewpointMean: neighborStates.foehnSouthState?.dewpoint_mean ?? null,
      spreadMean: neighborStates.foehnSouthState?.spread_mean ?? null,
      tempDeltaVsAnchor: neighborStates.foehnSouthState?.temp_delta_mean_vs_city ?? null,
      dewpointDeltaVsAnchor: neighborStates.foehnSouthState?.dewpoint_delta_mean_vs_city ?? null,
      spreadDeltaVsAnchor: neighborStates.foehnSouthState?.spread_delta_mean_vs_city ?? null,
      tempTrend60mMean: neighborStates.foehnSouthState?.temp_trend_60m_mean ?? null,
      cloudCodeMean: neighborStates.foehnSouthState?.cloud_code_mean ?? null,
      windAlignmentMean: neighborStates.foehnSouthState?.wind_alignment_mean ?? null,
    },
  ]

  return {
    oracle,
    signalSummary: buildMunichSignalSummary(oracle),
    chainGroups,
    diagnostics: {
      dwdStations: dwdNetwork.diagnostics,
    },
  }
}
