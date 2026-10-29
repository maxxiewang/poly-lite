import { NextRequest, NextResponse } from 'next/server'
import { weatherCities } from '@/app/weather/cities'
import { localForecastTime } from '../forecast-time'
import { modelPeakSummary, openMeteoForecasts } from '../open-meteo'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const value = request.nextUrl.searchParams.get('cityId') ?? ''
  const city = /^\d+$/.test(value) ? weatherCities.find((item) => item.id === Number(value)) : undefined
  if (!city) return NextResponse.json({ success: false, error: '未知城市' }, { status: 404 })
  const date = localForecastTime(new Date().toISOString(), city.timezone)!.slice(0, 10)
  const sources = await Promise.all((['ecmwf_ifs', 'dwd_icon'] as const).map(async (key) => {
    try {
      return [key, modelPeakSummary(await openMeteoForecasts.read(city, date, key), date)] as const
    } catch {
      return [key, { status: 'failed', capturedAtUtc: null, capturedAtLocal: null, peak: null }] as const
    }
  }))
  return NextResponse.json({ success: true, cityId: city.id, date, sources: Object.fromEntries(sources) })
}
