import type { WeatherCity } from '@/app/weather/cities'
import type { NwpModelPeakSource } from '@/app/weather/nwp-opinion-types'
import { localForecastTime } from './forecast-time'

export const OPEN_METEO_MODELS = [
  { key: 'ecmwf_ifs', label: 'ECMWF IFS', endpoint: 'https://api.open-meteo.com/v1/ecmwf' },
  { key: 'dwd_icon', label: 'DWD ICON', endpoint: 'https://api.open-meteo.com/v1/dwd-icon' },
  { key: 'gfs_global', label: 'NOAA GFS', endpoint: 'https://api.open-meteo.com/v1/gfs', model: 'gfs_global' },
  { key: 'hrrr_conus', label: 'NOAA HRRR', endpoint: 'https://api.open-meteo.com/v1/gfs', model: 'ncep_hrrr_conus', usOnly: true },
] as const

type ModelKey = (typeof OPEN_METEO_MODELS)[number]['key']
type ForecastData = {
  key: string; label: string
  points: Array<{ time: string; temperature: number }>
}
type Forecast = ForecastData & { capturedAtUtc: string; capturedAtLocal: string }
const CACHE_MS = 10 * 60_000

/** Cache the successful fetch timestamp with the data, never the time of a cache read. */
export class ForecastCache {
  private cache = new Map<string, Forecast>()
  private inFlight = new Map<string, Promise<Forecast>>()

  constructor(private clock = () => new Date()) {}

  async read(city: WeatherCity, date: string, key: string, load: () => Promise<ForecastData>, force = false): Promise<Forecast> {
    const cacheKey = `${city.id}:${date}:${key}`
    const now = this.clock().getTime()
    for (const [id, value] of Array.from(this.cache)) {
      if (now - Date.parse(value.capturedAtUtc) >= CACHE_MS) this.cache.delete(id)
    }
    const cached = this.cache.get(cacheKey)
    if (!force && cached) return cached
    const pending = this.inFlight.get(cacheKey)
    if (pending) return pending
    const work = (async () => {
      const data = await load()
      const capturedAtUtc = this.clock().toISOString()
      const value = { ...data, capturedAtUtc, capturedAtLocal: localForecastTime(capturedAtUtc, city.timezone)! }
      this.cache.set(cacheKey, value)
      return value
    })()
    this.inFlight.set(cacheKey, work)
    try { return await work } finally { this.inFlight.delete(cacheKey) }
  }
}

export class OpenMeteoForecasts {
  private cache: ForecastCache

  constructor(private fetcher: typeof fetch = (input, init) => fetch(input, init), clock = () => new Date()) {
    this.cache = new ForecastCache(clock)
  }

  async read(city: WeatherCity, date: string, key: ModelKey, force = false): Promise<Forecast> {
    const model = OPEN_METEO_MODELS.find((item) => item.key === key)!
    if ('usOnly' in model && city.country !== '美国') throw new Error('HRRR 仅支持美国城市')
    return this.cache.read(city, date, key, async () => {
      const params = new URLSearchParams({
        latitude: String(city.latitude), longitude: String(city.longitude), timezone: city.timezone,
        hourly: 'temperature_2m', start_date: date, end_date: date,
      })
      if ('model' in model) params.set('models', model.model)
      const response = await this.fetcher(`${model.endpoint}?${params}`, {
        cache: 'no-store', signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) throw new Error(`${model.label}: HTTP ${response.status}`)
      const body = await response.json() as { hourly?: { time?: string[]; temperature_2m?: Array<number | null> } }
      const times = body.hourly?.time
      const temperatures = body.hourly?.temperature_2m
      if (!Array.isArray(times) || !Array.isArray(temperatures) || times.length !== temperatures.length) {
        throw new Error(`${model.label}: 无有效逐小时温度`)
      }
      const points = times.flatMap((time, index) => {
        const temperature = temperatures[index]
        return typeof time === 'string' && time.startsWith(`${date}T`) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(time)
          && typeof temperature === 'number' && Number.isFinite(temperature) ? [{ time, temperature }] : []
      }).sort((a, b) => a.time.localeCompare(b.time))
      if (!points.length) throw new Error(`${model.label}: 当天没有有效温度点`)
      return { key, label: model.label, points }
    }, force)
  }
}

export function modelPeakSummary(forecast: Forecast, date: string): NwpModelPeakSource {
  const points = forecast.capturedAtLocal.startsWith(`${date}T`) ? forecast.points.filter((point) =>
    point.time >= forecast.capturedAtLocal && point.time.slice(11, 16) >= '06:00' && point.time.slice(11, 16) <= '21:00') : []
  const highest = points.length ? Math.max(...points.map((point) => point.temperature)) : null
  const tiedHoursLocal = points.filter((point) => point.temperature === highest).map((point) => point.time.slice(11, 16))
  return {
    status: highest === null ? 'no_today' : 'available',
    capturedAtUtc: forecast.capturedAtUtc, capturedAtLocal: forecast.capturedAtLocal,
    peak: highest === null ? null : { temperatureC: highest, firstLocal: tiedHoursLocal[0], lastLocal: tiedHoursLocal.at(-1)!, tiedHoursLocal },
  }
}

const runtime = globalThis as typeof globalThis & { __weatherOpenMeteoForecasts?: OpenMeteoForecasts }
export const openMeteoForecasts = runtime.__weatherOpenMeteoForecasts ??= new OpenMeteoForecasts()
