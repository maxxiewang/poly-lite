import type { WeatherCity } from '@/app/weather/cities'
import { localForecastTime } from './forecast-time'

type TomorrowHour = { time?: string; values?: { temperature?: number | null } }
type TomorrowResponse = { timelines?: { hourly?: TomorrowHour[] } }
type TomorrowInterval = { startTime?: string; values?: { temperature?: number | null } }
type TomorrowTimelineResponse = { data?: { timelines?: Array<{ timestep?: string; intervals?: TomorrowInterval[] }> } }
const keyCooldownUntil = new Map<string, number>()

export function tomorrowApiKeys() {
  return Array.from(new Set(['TOMORROW_IO_API_KEY', 'TOMORROW_IO_API_KEY_2', 'TOMORROW_IO_API_KEY_3', 'TOMORROW_IO_API_KEY_4']
    .map((name) => process.env[name]?.trim()).filter((key): key is string => Boolean(key))))
}

function retryAfterMs(header: string | null) {
  if (!header) return 15 * 60_000
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(60_000, seconds * 1000)
  const date = Date.parse(header)
  return Number.isFinite(date) ? Math.max(60_000, date - Date.now()) : 15 * 60_000
}

async function requestTomorrow<T>(url: string | URL, options: RequestInit & { next?: { revalidate: number } }, parse: (body: unknown) => T): Promise<T> {
  const keys = tomorrowApiKeys()
  if (!keys.length) throw new Error('Tomorrow.io API Key 未配置')
  let lastError: Error = new Error('Tomorrow.io API Key 暂不可用')
  let attempted = false
  for (const key of keys) {
    options.signal?.throwIfAborted()
    if ((keyCooldownUntil.get(key) ?? 0) > Date.now()) continue
    attempted = true
    try {
      const headers = new Headers(options.headers)
      headers.set('apikey', key)
      const timeout = AbortSignal.timeout(10_000)
      const response = await fetch(url, {
        ...options,
        headers,
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      })
      if (!response.ok) {
        if (response.status === 429) keyCooldownUntil.set(key, Date.now() + retryAfterMs(response.headers.get('retry-after')))
        if (response.status === 401 || response.status === 403) keyCooldownUntil.set(key, Date.now() + 60 * 60_000)
        throw new Error(`HTTP ${response.status}`)
      }
      return parse(await response.json())
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
    }
  }
  if (!attempted) throw new Error('Tomorrow.io 所有 API Key 暂处于限流或认证冷却期')
  throw lastError
}

export function parseTomorrowHours(hours: TomorrowHour[] | undefined, timezone: string, date: string) {
  if (!Array.isArray(hours)) return []
  return hours.flatMap((hour) => {
    const value = hour.values?.temperature
    const time = hour.time && localForecastTime(hour.time, timezone)
    if (typeof value !== 'number' || !Number.isFinite(value) || !time?.startsWith(`${date}T`)) return []
    const localTime = time.slice(11, 16)
    return localTime >= '06:00' && localTime <= '21:00' ? [{ time, temperature: value }] : []
  }).sort((left, right) => left.time.localeCompare(right.time))
}

export function parseTomorrowQuarterHours(intervals: TomorrowInterval[] | undefined, timezone: string, date: string) {
  return parseTomorrowHours(intervals?.map((interval) => ({ time: interval.startTime, values: interval.values })), timezone, date)
}

export function tomorrowAvailability() {
  return process.env.TOMORROW_IO_ENABLED === 'true' && tomorrowApiKeys().length
    ? 'ready' as const : 'unconfigured' as const
}

export async function fetchTomorrowHourly(city: WeatherCity, date: string, forceRefresh: boolean, signal?: AbortSignal) {
  const url = new URL('https://api.tomorrow.io/v4/weather/forecast')
  url.searchParams.set('location', `${city.latitude},${city.longitude}`)
  url.searchParams.set('timesteps', '1h')
  url.searchParams.set('units', 'metric')
  return requestTomorrow(url, { signal, ...(forceRefresh ? { cache: 'no-store' } : { next: { revalidate: 600 } }) }, (body) => {
    const forecast = body as TomorrowResponse
    if (!Array.isArray(forecast.timelines?.hourly)) throw new Error('无有效逐小时温度')
    return { key: 'tomorrow', label: 'Tomorrow.io', points: parseTomorrowHours(forecast.timelines.hourly, city.timezone, date) }
  })
}

export async function fetchTomorrowQuarterHourly(city: WeatherCity, date: string, forceRefresh: boolean) {
  return requestTomorrow('https://api.tomorrow.io/v4/timelines', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      location: `${city.latitude},${city.longitude}`,
      fields: ['temperature'],
      units: 'metric',
      timesteps: ['15m'],
      startTime: 'now',
      endTime: 'nowPlus6h',
    }),
    ...(forceRefresh ? { cache: 'no-store' as const } : { next: { revalidate: 300 } }),
  }, (body) => {
    const forecast = body as TomorrowTimelineResponse
    const intervals = forecast.data?.timelines?.find((timeline) => timeline.timestep === '15m')?.intervals
    if (!Array.isArray(intervals)) throw new Error('无有效 15 分钟温度')
    return { key: 'tomorrow_15m', label: 'Tomorrow.io 15 分钟', points: parseTomorrowQuarterHours(intervals, city.timezone, date) }
  })
}

/** Uncached five-minute forecast; retain UTC and the raw response for honest replay. */
export async function fetchTomorrowFiveMinute(city: WeatherCity) {
  return requestTomorrow('https://api.tomorrow.io/v4/timelines', {
    method: 'POST', cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ location: `${city.latitude},${city.longitude}`, fields: ['temperature'], units: 'metric', timesteps: ['5m'], startTime: 'now', endTime: 'nowPlus6h' }),
  }, (body) => {
    const forecast = body as TomorrowTimelineResponse
    const intervals = forecast.data?.timelines?.find((item) => item.timestep === '5m')?.intervals
    if (!Array.isArray(intervals)) throw new Error('无有效 5 分钟温度')
    const points = intervals.flatMap((item) => {
      const temperature = item.values?.temperature
      const time = Date.parse(item.startTime ?? '')
      return Number.isFinite(time) && typeof temperature === 'number' && Number.isFinite(temperature)
        ? [{ time: new Date(time).toISOString(), temperature }] : []
    }).sort((a, b) => a.time.localeCompare(b.time))
    if (!points.length) throw new Error('无有效 5 分钟温度')
    return { points, raw: body }
  })
}
