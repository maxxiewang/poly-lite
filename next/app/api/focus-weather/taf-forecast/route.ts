import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { aviationTafForecastRepository } from '@/database/repositories/aviation-taf-forecast-repository'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const cityId = Number(new URL(request.url).searchParams.get('cityId'))
  const city = cities.find((item) => item.id === cityId)
  if (!city) return NextResponse.json({ success: false, error: 'City not found' }, { status: 400 })

  const snapshot = aviationTafForecastRepository.getLatestForCity(city.id)
  return NextResponse.json({
    success: true,
    forecast: snapshot && snapshot.report_type !== 'cnl' ? {
      highC: snapshot.forecast_high_c,
      highAtUtc: snapshot.forecast_high_at_utc,
      reportType: snapshot.report_type,
      issueTimeUtc: snapshot.issue_time_utc,
      validToUtc: snapshot.valid_to_utc,
      rawTaf: snapshot.raw_taf,
    } : null,
  })
}
