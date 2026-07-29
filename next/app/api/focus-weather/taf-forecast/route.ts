import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { aviationTafForecastRepository } from '@/database/repositories/aviation-taf-forecast-repository'
import type { AviationTafSnapshotRow } from '@/database/repositories/aviation-taf-forecast-repository'
import { tafHighForLocalDate } from '@/utils/taf-temperature'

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

function forecastPayload(snapshot: AviationTafSnapshotRow, city: City, targetLocalDate: string, includeRawTaf = false) {
  const high = tafHighForLocalDate(snapshot.raw_taf, snapshot.issue_time_utc, city.timezone, targetLocalDate)
  return {
    highC: high?.temperatureC ?? null,
    highAtUtc: high?.atUtc ?? null,
    reportType: snapshot.report_type,
    issueTimeUtc: snapshot.issue_time_utc,
    validFromUtc: snapshot.valid_from_utc,
    validToUtc: snapshot.valid_to_utc,
    ...(includeRawTaf ? { rawTaf: snapshot.raw_taf } : {}),
  }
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
    const now = new Date()
    return NextResponse.json({
      success: true,
      forecasts: Object.fromEntries(snapshots.flatMap((snapshot) => {
        const city = cities.find((item) => item.id === snapshot.city_id)
        const targetLocalDate = city ? localDate(now, city.timezone) : null
        if (!city || !targetLocalDate) return []
        return [[
          snapshot.city_id,
          snapshot.report_type !== 'cnl' ? forecastPayload(snapshot, city, targetLocalDate) : null,
        ]]
      })),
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
          ...forecastPayload(row, city, targetLocalDate, true),
        }))
    : undefined

  return NextResponse.json({
    success: true,
    forecast: snapshot && snapshot.report_type !== 'cnl' && targetLocalDate
      ? forecastPayload(snapshot, city, targetLocalDate, true)
      : null,
    ...(includeHistory ? { targetLocalDate, reports: reports ?? [] } : {}),
  })
}
