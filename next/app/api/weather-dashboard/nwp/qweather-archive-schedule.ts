import type { WeatherCity } from '@/app/weather/cities'
import { localForecastTime } from './forecast-time'

const MINUTES = new Set([10, 20, 40, 50])

/** Capture 06:00 before it begins, then poll through 20:50 for the 21:00 point. */
export function forecastArchiveSlot(city: WeatherCity, now: Date) {
  const local = localForecastTime(now.toISOString(), city.timezone)
  if (!local) return null
  const hour = Number(local.slice(11, 13))
  const minute = Number(local.slice(14, 16))
  if (!(hour === 5 && minute === 50) && !(hour >= 6 && hour <= 20 && MINUTES.has(minute))) return null
  return { date: local.slice(0, 10), slotUtc: new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString() }
}

export const qweatherArchiveSlot = forecastArchiveSlot
