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

function forecastForLocalDate(
  snapshots: AviationTafSnapshotRow[],
  city: City,
  targetLocalDate: string,
  includeRawTaf = false,
) {
  // A current cancellation must not revive an older forecast. For a normal
  // report that has already rolled over to tomorrow, retain today's latest
  // known TX by walking backwards through the preceding reports.
  if (snapshots[0]?.report_type === 'cnl') return null
  const snapshot = snapshots.find((candidate) => (
    candidate.report_type !== 'cnl'
    && tafHighForLocalDate(candidate.raw_taf, candidate.issue_time_utc, city.timezone, targetLocalDate) !== null
  ))
  return snapshot ? forecastPayload(snapshot, city, targetLocalDate, includeRawTaf) : null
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
    const snapshots = aviationTafForecastRepository.getRecentForCities(cityIds)
    const snapshotsByCity = new Map<number, AviationTafSnapshotRow[]>()
    for (const snapshot of snapshots) {
      const citySnapshots = snapshotsByCity.get(snapshot.city_id) ?? []
      citySnapshots.push(snapshot)
      snapshotsByCity.set(snapshot.city_id, citySnapshots)
    }
    const now = new Date()
    return NextResponse.json({
      success: true,
      forecasts: Object.fromEntries(cityIds.flatMap((cityId) => {
        const city = cities.find((item) => item.id === cityId)
        const targetLocalDate = city ? localDate(now, city.timezone) : null
        if (!city || !targetLocalDate) return []
        return [[
          cityId,
          forecastForLocalDate(snapshotsByCity.get(cityId) ?? [], city, targetLocalDate),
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
  const recentSnapshots = aviationTafForecastRepository.getRecentForCity(city.id)
  const reports = includeHistory && targetLocalDate
    ? recentSnapshots
        .filter((row) => row.issue_time_utc && localDate(row.issue_time_utc, city.timezone) === targetLocalDate)
        .map((row) => ({
          id: row.id,
          ...forecastPayload(row, city, targetLocalDate, true),
        }))
    : undefined

  return NextResponse.json({
    success: true,
    forecast: targetLocalDate
      ? forecastForLocalDate(recentSnapshots, city, targetLocalDate, true)
      : null,
    ...(includeHistory ? { targetLocalDate, reports: reports ?? [] } : {}),
  })
}
