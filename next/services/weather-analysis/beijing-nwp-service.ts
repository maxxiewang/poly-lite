const BEIJING_TIMEZONE = 'Asia/Shanghai'
const BEIJING_LATITUDE = 40.0799
const BEIJING_LONGITUDE = 116.6031
const BEIJING_CHAOYANG_LATITUDE = 39.9219
const BEIJING_CHAOYANG_LONGITUDE = 116.44355
const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'
const BEIJING_METAR_STATION = 'ZBAA'
const GEOVIS_AREA_URL = 'https://api.open.geovisearth.com/v2/cn/area/professional'
const GEOVIS_HOURLY_URL = 'https://api.open.geovisearth.com/v2/cn/hourly/basic'
const GEOVIS_TOKEN = process.env.GEOVIS_TOKEN || '1773b5754a36d8f057b2d284bd8030e2'

type OpenMeteoForecastResponse = {
  latitude: number
  longitude: number
  generationtime_ms?: number
  timezone?: string
  current?: {
    time?: string
    temperature_2m?: number | null
  }
  hourly?: {
    time?: string[]
    temperature_2m?: Array<number | null>
  }
  daily?: {
    time?: string[]
    temperature_2m_max?: Array<number | null>
    temperature_2m_min?: Array<number | null>
  }
}

type AviationMetarRecord = {
  icaoId?: string
  obsTime?: number | string
  rawOb?: string
  temp?: number | null
}

export type BeijingNwpOpinionPoint = {
  time: string
  temperature_2m: number | null
}

export type BeijingNwpOpinionModel = {
  modelKey: string
  modelLabel: string
  sourceApi: string
  docsUrl: string
  updateFrequencyHours: number
  current: {
    time: string | null
    temperature_2m: number | null
  }
  daily: {
    date: string
    temperature_2m_max: number | null
    temperature_2m_min: number | null
    diurnal_range_c: number | null
  } | null
  hourly: BeijingNwpOpinionPoint[]
  nextHours: BeijingNwpOpinionPoint[]
  intradayPeak: {
    peak_temp_c: number | null
    peak_time: string | null
    current_to_peak_delta_c: number | null
  }
  freshness: {
    latest_valid_time: string | null
    latest_valid_age_hours: number | null
    expected_update_interval_hours: number
    status: 'fresh' | 'aging' | 'stale' | 'unknown'
    note: string
  }
}

export type BeijingNwpOpinionPayload = {
  cityKey: 'beijing'
  cityName: 'Beijing'
  timezone: string
  generatedAt: string
  localDate: string
  thesis: string
  marketView: {
    high_temp_range_low_c: number | null
    high_temp_range_high_c: number | null
    high_temp_spread_c: number | null
  }
  metarRows: Array<{
    observed_at_utc: string
    observed_at_local: string
    temp_c: number | null
    raw_text: string
  }>
  models: BeijingNwpOpinionModel[]
  supplementalModels: BeijingNwpOpinionModel[]
  geovisChinaSource: {
    label: string
    location: string
    daily: {
      date: string
      temperature_2m_max: number | null
      peak_time: string | null
      current_to_peak_delta_c: number | null
    } | null
    current: {
      time: string | null
      weather: string | null
      temperature_2m: number | null
      dew_point_2m: number | null
      wind_speed_10m: number | null
      wind_direction_10m: number | null
      cloud_cover: number | null
      precipitation_1h: number | null
      pressure_hpa: number | null
      visibility_m: number | null
      radiation_wm2: number | null
    } | null
    nextHours: Array<{
      time: string
      weather: string | null
      temperature_2m: number | null
      dew_point_2m: number | null
      wind_speed_10m: number | null
      wind_direction_10m: number | null
      cloud_cover: number | null
      precipitation_1h: number | null
      pressure_hpa: number | null
      visibility_m: number | null
    }>
  } | null
}

type GeovisAreaProfessionalResponse = {
  status?: number
  date?: {
    time?: string
    timeZone?: string
  }
  result?: {
    wp?: string
    tem?: number | null
    dp_tem?: number | null
    wd?: number | null
    ws?: number | null
    cloud_cover?: number | null
    pre_1h?: number | null
    prs?: number | null
    vis?: number | null
    rad?: number | null
  }
}

type GeovisHourlyBasicResponse = {
  status?: number
  date?: {
    time?: string
    timeZone?: string
  }
  result?: {
    datas?: Array<{
      fc_time?: string
      wp?: string
      tem?: number | null
      dp_tem?: number | null
      wd?: number | null
      ws?: number | null
      cloud_cover?: number | null
      pre?: number | null
      prs?: number | null
      vis?: number | null
    }>
  }
}

const MODEL_SPECS = [
  {
    key: 'ecmwf_ifs',
    label: 'ECMWF IFS',
    endpoint: 'https://api.open-meteo.com/v1/ecmwf',
    docsUrl: 'https://open-meteo.com/en/docs/ecmwf-api',
    updateFrequencyHours: 6,
  },
  {
    key: 'cma_gfs_grapes',
    label: 'CMA GFS GRAPES',
    endpoint: 'https://api.open-meteo.com/v1/cma',
    docsUrl: 'https://open-meteo.com/en/docs/cma-api',
    updateFrequencyHours: 6,
  },
  {
    key: 'dwd_icon',
    label: 'DWD ICON Global (Enhanced)',
    endpoint: 'https://api.open-meteo.com/v1/dwd-icon',
    docsUrl: 'https://open-meteo.com/en/docs/dwd-api',
    updateFrequencyHours: 3,
  },
] as const

const SUPPLEMENTAL_MODEL_SPECS = [
  {
    key: 'jma_gsm',
    label: 'JMA GSM',
    endpoint: 'https://api.open-meteo.com/v1/jma',
    docsUrl: 'https://open-meteo.com/en/docs/jma-api',
    updateFrequencyHours: 6,
  },
  {
    key: 'kma_gdps',
    label: 'KMA GDPS',
    endpoint: 'https://api.open-meteo.com/v1/kma',
    docsUrl: 'https://open-meteo.com/en/docs/kma-api',
    updateFrequencyHours: 6,
  },
] as const

function getLocalDateString(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function localIsoLikeToUtcDate(localIsoLike: string, timeZone: string) {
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

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'poly-lite-weather-analysis/0.1' },
    next: { revalidate: 0 },
  })
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${response.statusText}`)
  }
  return (await response.json()) as T
}

function toNum(value: unknown) {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function normalizeObservedAtUtc(obsTime: number | string | undefined) {
  if (typeof obsTime === 'number' && Number.isFinite(obsTime)) {
    return new Date(obsTime * 1000).toISOString()
  }

  if (typeof obsTime === 'string') {
    const numeric = Number(obsTime)
    if (Number.isFinite(numeric)) {
      return new Date(numeric * 1000).toISOString()
    }

    const parsed = new Date(obsTime)
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString()
    }
  }

  return null
}

function formatLocalTimestamp(isoString: string, timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(new Date(isoString))
    .replace(' ', 'T')
}

async function fetchBeijingMetarRows() {
  const url = `${AVIATION_METAR_URL}?ids=${BEIJING_METAR_STATION}&format=json&hours=24`
  const records = await fetchJson<AviationMetarRecord[]>(url)

  return records
    .filter((record) => String(record.icaoId || '') === BEIJING_METAR_STATION)
    .map((record) => {
      const observedAtUtc = normalizeObservedAtUtc(record.obsTime)
      return {
        observed_at_utc: observedAtUtc ?? '',
        observed_at_local: observedAtUtc ? formatLocalTimestamp(observedAtUtc, BEIJING_TIMEZONE) : '',
        temp_c: toNum(record.temp),
        raw_text: typeof record.rawOb === 'string' ? record.rawOb : '',
      }
    })
    .filter((row) => row.observed_at_utc && row.raw_text)
    .sort((a, b) => new Date(b.observed_at_utc).getTime() - new Date(a.observed_at_utc).getTime())
    .slice(0, 6)
}

function formatGeovisForecastTime(value: string | undefined) {
  if (!value || value.length !== 10) return null
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:00`
}

async function fetchBeijingGeovisChinaSource() {
  const location = `${BEIJING_CHAOYANG_LONGITUDE},${BEIJING_CHAOYANG_LATITUDE}`
  const areaQuery = new URLSearchParams({
    location,
    token: GEOVIS_TOKEN,
  })
  const hourlyQuery = new URLSearchParams({
    location,
    token: GEOVIS_TOKEN,
  })

  const [areaPayload, hourlyPayload] = await Promise.all([
    fetchJson<GeovisAreaProfessionalResponse>(`${GEOVIS_AREA_URL}?${areaQuery.toString()}`),
    fetchJson<GeovisHourlyBasicResponse>(`${GEOVIS_HOURLY_URL}?${hourlyQuery.toString()}`),
  ])

  if (areaPayload.status !== 0 || hourlyPayload.status !== 0) {
    return null
  }

  const allHours = (hourlyPayload.result?.datas ?? [])
    .map((item) => ({
      time: formatGeovisForecastTime(item.fc_time) ?? String(item.fc_time ?? ''),
      weather: item.wp ?? null,
      temperature_2m: toNum(item.tem),
      dew_point_2m: toNum(item.dp_tem),
      wind_speed_10m: toNum(item.ws),
      wind_direction_10m: toNum(item.wd),
      cloud_cover: toNum(item.cloud_cover),
      precipitation_1h: toNum(item.pre),
      pressure_hpa: toNum(item.prs),
      visibility_m: toNum(item.vis),
    }))
    .filter((item) => item.time)

  const dailyHours = allHours.filter((item) => item.time.startsWith(getLocalDateString(new Date(), BEIJING_TIMEZONE)))
  const peakPoint = dailyHours.reduce<(typeof dailyHours)[number] | null>((best, point) => {
    if (point.temperature_2m === null) return best
    if (!best || best.temperature_2m === null || point.temperature_2m > best.temperature_2m) return point
    return best
  }, null)
  const currentTemp = areaPayload.result ? toNum(areaPayload.result.tem) : null

  return {
    label: 'GeoVis 北京朝阳',
    location,
    daily: peakPoint
      ? {
          date: getLocalDateString(new Date(), BEIJING_TIMEZONE),
          temperature_2m_max: peakPoint.temperature_2m,
          peak_time: peakPoint.time,
          current_to_peak_delta_c:
            peakPoint.temperature_2m !== null && currentTemp !== null
              ? Number((peakPoint.temperature_2m - currentTemp).toFixed(2))
              : null,
        }
      : null,
    current: areaPayload.result
      ? {
          time: areaPayload.date?.time ?? null,
          weather: areaPayload.result.wp ?? null,
          temperature_2m: toNum(areaPayload.result.tem),
          dew_point_2m: toNum(areaPayload.result.dp_tem),
          wind_speed_10m: toNum(areaPayload.result.ws),
          wind_direction_10m: toNum(areaPayload.result.wd),
          cloud_cover: toNum(areaPayload.result.cloud_cover),
          precipitation_1h: toNum(areaPayload.result.pre_1h),
          pressure_hpa: toNum(areaPayload.result.prs),
          visibility_m: toNum(areaPayload.result.vis),
          radiation_wm2: toNum(areaPayload.result.rad),
        }
      : null,
    nextHours: allHours.slice(0, 6),
  }
}

function buildFreshness(latestValidTime: string | null, expectedUpdateIntervalHours: number, now: Date) {
  if (!latestValidTime) {
    return {
      latest_valid_time: null,
      latest_valid_age_hours: null,
      expected_update_interval_hours: expectedUpdateIntervalHours,
      status: 'unknown' as const,
      note: '尚未识别到当前有效时间',
    }
  }

  const latestDate = localIsoLikeToUtcDate(latestValidTime, BEIJING_TIMEZONE)
  const ageHours = Number(((now.getTime() - latestDate.getTime()) / 3600_000).toFixed(2))

  if (!Number.isFinite(ageHours) || ageHours < 0) {
    return {
      latest_valid_time: latestValidTime,
      latest_valid_age_hours: null,
      expected_update_interval_hours: expectedUpdateIntervalHours,
      status: 'unknown' as const,
      note: '当前有效时间不可用',
    }
  }

  if (ageHours <= expectedUpdateIntervalHours) {
    return {
      latest_valid_time: latestValidTime,
      latest_valid_age_hours: ageHours,
      expected_update_interval_hours: expectedUpdateIntervalHours,
      status: 'fresh' as const,
      note: `当前有效时间距现在约 ${ageHours} 小时`,
    }
  }

  if (ageHours <= expectedUpdateIntervalHours * 2) {
    return {
      latest_valid_time: latestValidTime,
      latest_valid_age_hours: ageHours,
      expected_update_interval_hours: expectedUpdateIntervalHours,
      status: 'aging' as const,
      note: `当前有效时间距现在约 ${ageHours} 小时，接近下一次更新窗口`,
    }
  }

  return {
    latest_valid_time: latestValidTime,
    latest_valid_age_hours: ageHours,
    expected_update_interval_hours: expectedUpdateIntervalHours,
    status: 'stale' as const,
    note: `当前有效时间距现在约 ${ageHours} 小时，建议留意是否已有更新 run`,
  }
}

function buildModelOpinion(
  spec: (typeof MODEL_SPECS)[number],
  data: OpenMeteoForecastResponse,
  now: Date,
  localDate: string,
): BeijingNwpOpinionModel {
  const hourlyTimes = data.hourly?.time ?? []
  const hourlyTemps = data.hourly?.temperature_2m ?? []
  const hourly = hourlyTimes
    .map((time, index) => ({
      time,
      temperature_2m: hourlyTemps[index] ?? null,
    }))
    .filter((point) => point.time.startsWith(localDate))

  const nextHours = hourly
    .filter((point) => {
      const pointDate = localIsoLikeToUtcDate(point.time, BEIJING_TIMEZONE)
      return pointDate.getTime() >= now.getTime()
    })
    .slice(0, 6)

  const peakPoint = hourly.reduce<BeijingNwpOpinionPoint | null>((best, point) => {
    if (point.temperature_2m === null) return best
    if (!best || best.temperature_2m === null || point.temperature_2m > best.temperature_2m) return point
    return best
  }, null)

  const todayIndex = (data.daily?.time ?? []).findIndex((date) => date === localDate)
  const dailyMax = todayIndex >= 0 ? data.daily?.temperature_2m_max?.[todayIndex] ?? null : null
  const dailyMin = todayIndex >= 0 ? data.daily?.temperature_2m_min?.[todayIndex] ?? null : null
  const daily =
    todayIndex >= 0
      ? {
          date: localDate,
          temperature_2m_max: dailyMax,
          temperature_2m_min: dailyMin,
          diurnal_range_c:
            dailyMax !== null && dailyMin !== null ? Number((dailyMax - dailyMin).toFixed(2)) : null,
        }
      : null

  const currentTemp = data.current?.temperature_2m ?? nextHours[0]?.temperature_2m ?? null
  const currentTime = data.current?.time ?? nextHours[0]?.time ?? null

  return {
    modelKey: spec.key,
    modelLabel: spec.label,
    sourceApi: spec.endpoint,
    docsUrl: spec.docsUrl,
    updateFrequencyHours: spec.updateFrequencyHours,
    current: {
      time: currentTime,
      temperature_2m: currentTemp,
    },
    daily,
    hourly,
    nextHours,
    intradayPeak: {
      peak_temp_c: peakPoint?.temperature_2m ?? daily?.temperature_2m_max ?? null,
      peak_time: peakPoint?.time ?? null,
      current_to_peak_delta_c:
        peakPoint?.temperature_2m !== null &&
        peakPoint?.temperature_2m !== undefined &&
        currentTemp !== null &&
        currentTemp !== undefined
          ? Number((peakPoint.temperature_2m - currentTemp).toFixed(2))
          : null,
    },
    freshness: buildFreshness(currentTime, spec.updateFrequencyHours, now),
  }
}

function buildBeijingNwpThesis(models: BeijingNwpOpinionModel[]) {
  const maxTemps = models
    .map((model) => model.daily?.temperature_2m_max)
    .filter((value): value is number => value !== null && value !== undefined)

  if (!maxTemps.length) {
    return '当前还没有拿到可用的北京 ZBAA NWP 日内最高温意见。当前页面优先使用 ECMWF + CMA-GFS，并用 ICON 作为增强参考。'
  }

  const low = Math.min(...maxTemps)
  const high = Math.max(...maxTemps)
  return `当前北京 ZBAA 页面已接入 ECMWF + CMA-GFS 主组合，并补充 ICON 作为增强参考；GeoVis 北京朝阳提供中国区逐小时业务预报增强。现有模型对今天最高温的意见区间大致在 ${low.toFixed(1)}°C 到 ${high.toFixed(1)}°C。`
}

function buildMarketView(models: BeijingNwpOpinionModel[]) {
  const maxTemps = models
    .map((model) => model.daily?.temperature_2m_max)
    .filter((value): value is number => value !== null && value !== undefined)

  if (!maxTemps.length) {
    return {
      high_temp_range_low_c: null,
      high_temp_range_high_c: null,
      high_temp_spread_c: null,
    }
  }

  const low = Math.min(...maxTemps)
  const high = Math.max(...maxTemps)
  return {
    high_temp_range_low_c: Number(low.toFixed(2)),
    high_temp_range_high_c: Number(high.toFixed(2)),
    high_temp_spread_c: Number((high - low).toFixed(2)),
  }
}

export async function buildBeijingNwpOpinionPayload(): Promise<BeijingNwpOpinionPayload> {
  const now = new Date()
  const localDate = getLocalDateString(now, BEIJING_TIMEZONE)

  const [models, supplementalModels, metarRows, geovisChinaSource] = await Promise.all([
    Promise.all(
      MODEL_SPECS.map(async (spec) => {
        const params = new URLSearchParams({
          latitude: String(BEIJING_LATITUDE),
          longitude: String(BEIJING_LONGITUDE),
          current: 'temperature_2m',
          hourly: 'temperature_2m',
          daily: 'temperature_2m_max,temperature_2m_min',
          forecast_days: '2',
          timezone: BEIJING_TIMEZONE,
        })

        const data = await fetchJson<OpenMeteoForecastResponse>(`${spec.endpoint}?${params.toString()}`)
        return buildModelOpinion(spec, data, now, localDate)
      }),
    ),
    Promise.all(
      SUPPLEMENTAL_MODEL_SPECS.map(async (spec) => {
        const params = new URLSearchParams({
          latitude: String(BEIJING_LATITUDE),
          longitude: String(BEIJING_LONGITUDE),
          current: 'temperature_2m',
          hourly: 'temperature_2m',
          daily: 'temperature_2m_max,temperature_2m_min',
          forecast_days: '2',
          timezone: BEIJING_TIMEZONE,
        })

        const data = await fetchJson<OpenMeteoForecastResponse>(`${spec.endpoint}?${params.toString()}`)
        return buildModelOpinion(spec, data, now, localDate)
      }),
    ),
    fetchBeijingMetarRows(),
    fetchBeijingGeovisChinaSource(),
  ])

  return {
    cityKey: 'beijing',
    cityName: 'Beijing',
    timezone: BEIJING_TIMEZONE,
    generatedAt: now.toISOString(),
    localDate,
    thesis: buildBeijingNwpThesis(models),
    marketView: buildMarketView(models),
    metarRows,
    models,
    supplementalModels,
    geovisChinaSource,
  }
}
