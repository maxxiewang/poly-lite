const MEXICO_CITY_TIMEZONE = 'America/Mexico_City'
const MEXICO_CITY_LATITUDE = 19.4361
const MEXICO_CITY_LONGITUDE = -99.0719
const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'
const MEXICO_CITY_METAR_STATION = 'MMMX'

type OpenMeteoForecastResponse = {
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

export type MexicoCityNwpOpinionPoint = {
  time: string
  temperature_2m: number | null
}

export type MexicoCityNwpOpinionModel = {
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
  hourly: MexicoCityNwpOpinionPoint[]
  nextHours: MexicoCityNwpOpinionPoint[]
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

export type MexicoCityNwpOpinionPayload = {
  cityKey: 'mexico_city'
  cityName: 'Mexico City'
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
  models: MexicoCityNwpOpinionModel[]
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
    key: 'gfs_global',
    label: 'NOAA GFS',
    endpoint: 'https://api.open-meteo.com/v1/gfs',
    docsUrl: 'https://open-meteo.com/en/docs/gfs-api',
    updateFrequencyHours: 6,
  },
  {
    key: 'gem_regional_global',
    label: 'GEM',
    endpoint: 'https://api.open-meteo.com/v1/gem',
    docsUrl: 'https://open-meteo.com/en/docs/gem-api',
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
  if (typeof obsTime === 'number' && Number.isFinite(obsTime)) return new Date(obsTime * 1000).toISOString()
  if (typeof obsTime === 'string') {
    const numeric = Number(obsTime)
    if (Number.isFinite(numeric)) return new Date(numeric * 1000).toISOString()
    const parsed = new Date(obsTime)
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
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

async function fetchMexicoCityMetarRows() {
  const url = `${AVIATION_METAR_URL}?ids=${MEXICO_CITY_METAR_STATION}&format=json&hours=24`
  const records = await fetchJson<AviationMetarRecord[]>(url)

  return records
    .filter((record) => String(record.icaoId || '') === MEXICO_CITY_METAR_STATION)
    .map((record) => {
      const observedAtUtc = normalizeObservedAtUtc(record.obsTime)
      return {
        observed_at_utc: observedAtUtc ?? '',
        observed_at_local: observedAtUtc ? formatLocalTimestamp(observedAtUtc, MEXICO_CITY_TIMEZONE) : '',
        temp_c: toNum(record.temp),
        raw_text: typeof record.rawOb === 'string' ? record.rawOb : '',
      }
    })
    .filter((row) => row.observed_at_utc && row.raw_text)
    .sort((a, b) => new Date(b.observed_at_utc).getTime() - new Date(a.observed_at_utc).getTime())
    .slice(0, 6)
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

  const latestDate = localIsoLikeToUtcDate(latestValidTime, MEXICO_CITY_TIMEZONE)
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
    note: `当前有效时间距现在约 ${ageHours} 小时，建议留意是否已有新一轮更新`,
  }
}

function buildModelOpinion(
  spec: (typeof MODEL_SPECS)[number],
  data: OpenMeteoForecastResponse,
  now: Date,
  localDate: string,
): MexicoCityNwpOpinionModel {
  const hourlyTimes = data.hourly?.time ?? []
  const hourlyTemps = data.hourly?.temperature_2m ?? []
  const hourly = hourlyTimes
    .map((time, index) => ({
      time,
      temperature_2m: hourlyTemps[index] ?? null,
    }))
    .filter((point) => point.time.startsWith(localDate))

  const nextHours = hourly
    .filter((point) => localIsoLikeToUtcDate(point.time, MEXICO_CITY_TIMEZONE).getTime() >= now.getTime())
    .slice(0, 6)

  const peakPoint = hourly.reduce<MexicoCityNwpOpinionPoint | null>((best, point) => {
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

function buildMexicoCityNwpThesis(models: MexicoCityNwpOpinionModel[]) {
  const maxTemps = models
    .map((model) => model.daily?.temperature_2m_max)
    .filter((value): value is number => value !== null && value !== undefined)

  if (!maxTemps.length) {
    return '当前还没有拿到可用的墨西哥城 MMMX NWP 日内最高温意见。'
  }

  const low = Math.min(...maxTemps)
  const high = Math.max(...maxTemps)
  return `当前墨西哥城 MMMX 页面使用 ECMWF + GFS + GEM 主组合；现有模型对今日最高温的意见区间大致在 ${low.toFixed(1)}°C 到 ${high.toFixed(1)}°C。`
}

function buildMarketView(models: MexicoCityNwpOpinionModel[]) {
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

export async function buildMexicoCityNwpOpinionPayload(): Promise<MexicoCityNwpOpinionPayload> {
  const now = new Date()
  const localDate = getLocalDateString(now, MEXICO_CITY_TIMEZONE)

  const [models, metarRows] = await Promise.all([
    Promise.all(
      MODEL_SPECS.map(async (spec) => {
        const params = new URLSearchParams({
          latitude: String(MEXICO_CITY_LATITUDE),
          longitude: String(MEXICO_CITY_LONGITUDE),
          current: 'temperature_2m',
          hourly: 'temperature_2m',
          daily: 'temperature_2m_max,temperature_2m_min',
          forecast_days: '2',
          timezone: MEXICO_CITY_TIMEZONE,
        })

        const data = await fetchJson<OpenMeteoForecastResponse>(`${spec.endpoint}?${params.toString()}`)
        return buildModelOpinion(spec, data, now, localDate)
      }),
    ),
    fetchMexicoCityMetarRows(),
  ])

  return {
    cityKey: 'mexico_city',
    cityName: 'Mexico City',
    timezone: MEXICO_CITY_TIMEZONE,
    generatedAt: now.toISOString(),
    localDate,
    thesis: buildMexicoCityNwpThesis(models),
    marketView: buildMarketView(models),
    metarRows,
    models,
  }
}
