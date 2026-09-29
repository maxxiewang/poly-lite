import type { WeatherCity } from '@/app/weather/cities'
import { localForecastTime } from './forecast-time'

type TomorrowHour = { time?: string; values?: { temperature?: number | null } }
type TomorrowResponse = { timelines?: { hourly?: TomorrowHour[] } }

export function parseTomorrowHours(hours: TomorrowHour[] | undefined, timezone: string, date: string) {
  if (!Array.isArray(hours)) return []
  return hours.flatMap((hour) => {
    const value = hour.values?.temperature
    const time = hour.time && localForecastTime(hour.time, timezone)
    if (typeof value !== 'number' || !Number.isFinite(value) || !time?.startsWith(`${date}T`)) return []
    const localHour = Number(time.slice(11, 13))
    return localHour >= 6 && localHour <= 21 ? [{ time, temperature: value }] : []
  }).sort((left, right) => left.time.localeCompare(right.time))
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
