import { NextRequest, NextResponse } from 'next/server'
import { weatherCities, type WeatherCity } from '@/app/weather/cities'
import { localForecastTime } from '../forecast-time'
import { ForecastCache, modelPeakSummary, openMeteoForecasts } from '../open-meteo'
import { fetchQWeatherHourly, qweatherAvailability } from '../qweather'
import { fetchTomorrowHourly, tomorrowAvailability } from '../tomorrow'

export const dynamic = 'force-dynamic'

const providers = new ForecastCache()
const failed = { status: 'failed', capturedAtUtc: null, capturedAtLocal: null, peak: null } as const
const unconfigured = { ...failed, status: 'unconfigured' } as const

async function readProvider(key: 'qweather' | 'tomorrow', city: WeatherCity, date: string) {
  const qweather = key === 'qweather'
  if ((qweather ? qweatherAvailability() : tomorrowAvailability()) !== 'ready') return unconfigured
  try {
    const forecast = await providers.read(city, date, key, () => qweather
      ? fetchQWeatherHourly(city, date, true)
      : fetchTomorrowHourly(city, date, true, AbortSignal.timeout(12_000)))
    return modelPeakSummary(forecast, date)
  } catch {
    return failed
  }
}

export async function GET(request: NextRequest) {
  const value = request.nextUrl.searchParams.get('cityId') ?? ''
  const city = /^\d+$/.test(value) ? weatherCities.find((item) => item.id === Number(value)) : undefined
  if (!city) return NextResponse.json({ success: false, error: '未知城市' }, { status: 404 })
  const date = localForecastTime(new Date().toISOString(), city.timezone)!.slice(0, 10)
  const openMeteo = Promise.all((['ecmwf_ifs', 'dwd_icon'] as const).map(async (key) => {
    try {
      return [key, modelPeakSummary(await openMeteoForecasts.read(city, date, key), date)] as const
    } catch {
      return [key, failed] as const
    }
  }))
  const additional = request.nextUrl.searchParams.get('providers') === '1'
    ? Promise.all((['qweather', 'tomorrow'] as const).map(async (key) => [key, await readProvider(key, city, date)] as const))
    : []
  const [publicSources, providerSources] = await Promise.all([openMeteo, additional])
  return NextResponse.json({ success: true, cityId: city.id, date, sources: Object.fromEntries([...publicSources, ...providerSources]) })
}
