import type { WeatherCity } from '@/app/weather/cities'
import { localForecastTime, nextForecastHour } from './forecast-time'

const MINUTES = new Set([10, 20, 40, 50])

/** Archive the local date of the next forecast hour, including midnight. */
export function forecastArchiveSlot(city: WeatherCity, now: Date) {
  const local = localForecastTime(now.toISOString(), city.timezone)
  if (!local) return null
  const minute = Number(local.slice(14, 16))
  if (!MINUTES.has(minute)) return null
  const target = nextForecastHour(now.toISOString(), local, city.timezone)
  if (!target) return null
  return { date: target.slice(0, 10), slotUtc: new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString() }
}

export const qweatherArchiveSlot = forecastArchiveSlot
