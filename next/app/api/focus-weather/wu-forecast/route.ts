import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { weatherComForecastRepository } from '@/database/repositories/weather-com-forecast-repository'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const searchParams = new URL(request.url).searchParams
  const requestedCityIds = searchParams.get('cityIds')
  if (requestedCityIds) {
    const cityIds = Array.from(new Set(
      requestedCityIds.split(',').map(Number)
        .filter((value) => Number.isInteger(value) && cities.some((city) => city.id === value)),
    ))
    if (!cityIds.length || cityIds.length > 100) {
      return NextResponse.json({ success: false, error: 'Invalid cityIds' }, { status: 400 })
    }
    const snapshots = weatherComForecastRepository.getLatestForCities(cityIds)
    const byCityId = new Map(snapshots.map((snapshot) => [snapshot.city_id, snapshot]))
    return NextResponse.json({
      success: true,
      forecasts: Object.fromEntries(cityIds.map((cityId) => {
        const snapshot = byCityId.get(cityId)
        return [cityId, snapshot ? {
          highF: snapshot.forecast_high_f,
          targetLocalDate: snapshot.target_local_date,
          collectedAtUtc: snapshot.collected_at_utc,
        } : null]
      })),
    })
  }

  const cityId = Number(searchParams.get('cityId'))
  const city = cities.find((item) => item.id === cityId)
  if (!city) return NextResponse.json({ success: false, error: 'City not found' }, { status: 400 })

  const snapshot = weatherComForecastRepository.getLatestForCity(city.id)
  const requestedDate = searchParams.get('date')
  if (requestedDate && !/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
    return NextResponse.json({ success: false, error: 'Invalid date' }, { status: 400 })
  }
  const targetLocalDate = requestedDate ?? snapshot?.target_local_date ?? null
  const includeHistory = searchParams.get('history') === '1'
  const history = includeHistory && targetLocalDate
    ? weatherComForecastRepository.getHistoryForCityDate(city.id, targetLocalDate).map((row) => ({
        id: row.id,
        highF: row.forecast_high_f,
        lowF: row.forecast_low_f,
        calendarDayHighF: row.calendar_day_high_f,
        calendarDayLowF: row.calendar_day_low_f,
        collectedAtUtc: row.collected_at_utc,
        forecastValidTimeLocal: row.forecast_valid_time_local,
        changedFields: JSON.parse(row.changed_fields_json || '[]') as string[],
      }))
    : undefined

  return NextResponse.json({
    success: true,
    forecast: snapshot ? {
      highF: snapshot.forecast_high_f,
      targetLocalDate: snapshot.target_local_date,
      collectedAtUtc: snapshot.collected_at_utc,
    } : null,
    ...(includeHistory ? { targetLocalDate, history: history ?? [] } : {}),
  })
}
