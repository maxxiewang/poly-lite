import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { weatherPositionFuseRepository } from '@/database/repositories/weather-position-fuse-repository'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function localDate(timezone: string, now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export async function GET(request: Request) {
  const requestedCityIds = new URL(request.url).searchParams.get('cityIds')
  const cityIds = Array.from(new Set((requestedCityIds ?? '')
    .split(',')
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && cities.some((city) => city.id === value))))
  if (!cityIds.length || cityIds.length > 100) {
    return NextResponse.json({ success: false, error: 'Invalid cityIds' }, { status: 400 })
  }

  const selectedCities = cityIds.flatMap((cityId) => {
    const city = cities.find((candidate) => candidate.id === cityId)
    const stationIcao = city?.airportCode?.trim().toUpperCase()
    return city && stationIcao ? [{ city, stationIcao, localDate: localDate(city.timezone) }] : []
  })
  const rows = weatherPositionFuseRepository.listEnforcedEventFusesForStationDates(
    selectedCities.map((item) => item.stationIcao),
    selectedCities.map((item) => item.localDate),
  )

  return NextResponse.json({
    success: true,
    statuses: Object.fromEntries(selectedCities.map(({ city, stationIcao, localDate: targetDate }) => {
      const row = rows.find((candidate) => candidate.station_icao === stationIcao && candidate.local_date === targetDate)
      return [city.id, row ? {
        fused: true,
        localDate: targetDate,
        source: row.weather_source,
        triggerType: row.trigger_type,
        reason: row.trigger_reason,
        codes: row.abnormal_codes.split(',').filter(Boolean),
        triggeredAt: row.metar_observed_at,
        eventSlug: row.event_slug,
      } : null]
    })),
  })
}
