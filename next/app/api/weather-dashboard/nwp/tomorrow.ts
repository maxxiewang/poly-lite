import type { WeatherCity } from '@/app/weather/cities'
import { localForecastTime } from './forecast-time'

type TomorrowHour = { time?: string; values?: { temperature?: number | null } }
type TomorrowResponse = { timelines?: { hourly?: TomorrowHour[] } }
type TomorrowInterval = { startTime?: string; values?: { temperature?: number | null } }
type TomorrowTimelineResponse = { data?: { timelines?: Array<{ timestep?: string; intervals?: TomorrowInterval[] }> } }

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
  return process.env.TOMORROW_IO_ENABLED === 'true' && process.env.TOMORROW_IO_API_KEY?.trim()
    ? 'ready' as const : 'unconfigured' as const
}

export async function fetchTomorrowHourly(city: WeatherCity, date: string, forceRefresh: boolean) {
  const url = new URL('https://api.tomorrow.io/v4/weather/forecast')
  url.searchParams.set('location', `${city.latitude},${city.longitude}`)
  url.searchParams.set('timesteps', '1h')
  url.searchParams.set('units', 'metric')
  const response = await fetch(url, {
    headers: { apikey: process.env.TOMORROW_IO_API_KEY!.trim() },
    ...(forceRefresh ? { cache: 'no-store' as const } : { next: { revalidate: 600 } }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const body = await response.json() as TomorrowResponse
  if (!Array.isArray(body.timelines?.hourly)) throw new Error('无有效逐小时温度')
  return {
    key: 'tomorrow', label: 'Tomorrow.io',
    points: parseTomorrowHours(body.timelines.hourly, city.timezone, date),
  }
}

export async function fetchTomorrowQuarterHourly(city: WeatherCity, date: string, forceRefresh: boolean) {
  const response = await fetch('https://api.tomorrow.io/v4/timelines', {
    method: 'POST',
    headers: { apikey: process.env.TOMORROW_IO_API_KEY!.trim(), 'content-type': 'application/json' },
    body: JSON.stringify({
      location: `${city.latitude},${city.longitude}`,
      fields: ['temperature'],
      units: 'metric',
      timesteps: ['15m'],
      startTime: 'now',
      endTime: 'nowPlus6h',
    }),
    ...(forceRefresh ? { cache: 'no-store' as const } : { next: { revalidate: 300 } }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const body = await response.json() as TomorrowTimelineResponse
  const intervals = body.data?.timelines?.find((timeline) => timeline.timestep === '15m')?.intervals
  if (!Array.isArray(intervals)) throw new Error('无有效 15 分钟温度')
  return {
    key: 'tomorrow_15m', label: 'Tomorrow.io 15 分钟',
    points: parseTomorrowQuarterHours(intervals, city.timezone, date),
  }
}
