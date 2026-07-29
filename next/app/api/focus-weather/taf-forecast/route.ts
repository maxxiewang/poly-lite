import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { aviationTafForecastRepository } from '@/database/repositories/aviation-taf-forecast-repository'

export const dynamic = 'force-dynamic'

function localDate(value: string | number | Date, timezone: string) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export async function GET(request: Request) {
  const searchParams = new URL(request.url).searchParams
  const requestedCityIds = searchParams.get('cityIds')
  if (requestedCityIds) {
    const cityIds = Array.from(new Set(
      requestedCityIds
        .split(',')
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && cities.some((city) => city.id === value)),
    ))
    if (!cityIds.length || cityIds.length > 100) {
      return NextResponse.json({ success: false, error: 'Invalid cityIds' }, { status: 400 })
    }
    const snapshots = aviationTafForecastRepository.getLatestForCities(cityIds)
    return NextResponse.json({
      success: true,
      forecasts: Object.fromEntries(snapshots.map((snapshot) => [
        snapshot.city_id,
        snapshot.report_type !== 'cnl' ? {
          highC: snapshot.forecast_high_c,
          highAtUtc: snapshot.forecast_high_at_utc,
          reportType: snapshot.report_type,
          issueTimeUtc: snapshot.issue_time_utc,
          validFromUtc: snapshot.valid_from_utc,
          validToUtc: snapshot.valid_to_utc,
        } : null,
      ])),
    })
  }

  const cityId = Number(searchParams.get('cityId'))
  const city = cities.find((item) => item.id === cityId)
  if (!city) return NextResponse.json({ success: false, error: 'City not found' }, { status: 400 })

  const requestedDate = searchParams.get('date')
  if (requestedDate && !/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
    return NextResponse.json({ success: false, error: 'Invalid date' }, { status: 400 })
  }
  const includeHistory = searchParams.get('history') === '1'
  const targetLocalDate = requestedDate ?? localDate(new Date(), city.timezone)
  const snapshot = aviationTafForecastRepository.getLatestForCity(city.id)
  const reports = includeHistory && targetLocalDate
    ? aviationTafForecastRepository
        .getRecentForCity(city.id)
        .filter((row) => row.issue_time_utc && localDate(row.issue_time_utc, city.timezone) === targetLocalDate)
        .map((row) => ({
          id: row.id,
          highC: row.forecast_high_c,
          highAtUtc: row.forecast_high_at_utc,
          reportType: row.report_type,
          issueTimeUtc: row.issue_time_utc,
          validFromUtc: row.valid_from_utc,
          validToUtc: row.valid_to_utc,
          rawTaf: row.raw_taf,
        }))
    : undefined

  return NextResponse.json({
    success: true,
    forecast: snapshot && snapshot.report_type !== 'cnl' ? {
      highC: snapshot.forecast_high_c,
      highAtUtc: snapshot.forecast_high_at_utc,
      reportType: snapshot.report_type,
      issueTimeUtc: snapshot.issue_time_utc,
      validFromUtc: snapshot.valid_from_utc,
      validToUtc: snapshot.valid_to_utc,
      rawTaf: snapshot.raw_taf,
    } : null,
    ...(includeHistory ? { targetLocalDate, reports: reports ?? [] } : {}),
  })
}
