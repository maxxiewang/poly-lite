import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { weatherComForecastRepository } from '@/database/repositories/weather-com-forecast-repository'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const cityId = Number(new URL(request.url).searchParams.get('cityId'))
  const city = cities.find((item) => item.id === cityId)
  if (!city) return NextResponse.json({ success: false, error: 'City not found' }, { status: 400 })

  const snapshot = weatherComForecastRepository.getLatestForCity(city.id)
  return NextResponse.json({
    success: true,
    forecast: snapshot ? {
      highF: snapshot.forecast_high_f,
      targetLocalDate: snapshot.target_local_date,
      collectedAtUtc: snapshot.collected_at_utc,
    } : null,
  })
}
