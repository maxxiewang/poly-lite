import { NextRequest, NextResponse } from 'next/server'

import { weatherCities } from '@/app/weather/cities'
import { currentTafHigh } from '@/app/weather/taf-high'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const AVIATION_TAF_URL = 'https://aviationweather.gov/api/data/taf'

type AviationTaf = {
  icaoId?: string
  rawTAF?: string
  issueTime?: string
  validTimeFrom?: number
  validTimeTo?: number
  mostRecent?: number
}

function localDate(timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

async function fetchReports(airportCodes: string[], batch = false) {
  const response = await fetch(`${AVIATION_TAF_URL}?ids=${encodeURIComponent(airportCodes.join(','))}&format=json`, {
    ...(batch ? { next: { revalidate: 60 } } : { cache: 'no-store' as const }),
    headers: { 'User-Agent': 'poly-lite-weather-dashboard/1.0' },
    signal: AbortSignal.timeout(8_000),
  })
  if (response.status === 204) return [] as AviationTaf[]
  if (!response.ok) throw new Error(`AviationWeather ${response.status}`)
  const reports: unknown = await response.json()
  if (!Array.isArray(reports)) throw new Error('AviationWeather 返回了无效 TAF 数据')
  return reports as AviationTaf[]
}

function isoFromUnixSeconds(value: number | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? new Date(value * 1_000).toISOString() : null
}

export async function GET(request: NextRequest) {
  const requestedCityIds = request.nextUrl.searchParams.get('cityIds')
  if (requestedCityIds) {
    const cityIds = Array.from(new Set(requestedCityIds.split(',').map(Number)))
    if (!cityIds.length || cityIds.length > weatherCities.length || cityIds.some((id) => !Number.isInteger(id) || !weatherCities.some((city) => city.id === id))) {
      return NextResponse.json({ success: false, error: '无效城市列表' }, { status: 400 })
    }
    const cities = cityIds.map((id) => weatherCities.find((city) => city.id === id)!)
    const groups = Array.from({ length: Math.ceil(cities.length / 15) }, (_, index) => cities.slice(index * 15, index * 15 + 15))
    const results = await Promise.allSettled(groups.map((group) => fetchReports(group.map((city) => city.airportCode), true)))
    const forecasts = Object.fromEntries(groups.flatMap((group, index) => group.map((city) => {
      const result = results[index]
      if (result.status === 'rejected') return [city.id, { status: 'failed', highC: null, highAtUtc: null, issueTimeUtc: null }]
      const reports = result.value.filter((report) => report.icaoId?.toUpperCase() === city.airportCode && report.rawTAF?.trim())
      const high = currentTafHigh(reports, city.timezone, localDate(city.timezone))
      const latest = [...reports].sort((left, right) => (right.issueTime || '').localeCompare(left.issueTime || ''))[0]
      return [city.id, {
        status: !latest ? 'no_report' : high ? 'available' : 'no_tx',
        highC: high?.temperatureC ?? null,
        highAtUtc: high?.atUtc ?? null,
        issueTimeUtc: latest?.issueTime ?? null,
      }]
    })))
    return NextResponse.json({ success: true, forecasts })
  }

  const cityId = Number(request.nextUrl.searchParams.get('cityId'))
  const city = weatherCities.find((item) => item.id === cityId)
  if (!city) return NextResponse.json({ success: false, error: '未知城市' }, { status: 400 })

  try {
    const reports = (await fetchReports([city.airportCode]))
      .filter((report) => report.rawTAF?.trim())
      .sort((left, right) => (right.issueTime || '').localeCompare(left.issueTime || ''))
      .map((report, index) => ({
        id: `${city.airportCode}-${report.issueTime || index}`,
        rawTaf: report.rawTAF!.trim(),
        issueTimeUtc: report.issueTime || null,
        validFromUtc: isoFromUnixSeconds(report.validTimeFrom),
        validToUtc: isoFromUnixSeconds(report.validTimeTo),
        mostRecent: report.mostRecent === 1,
      }))

    return NextResponse.json({ success: true, cityId: city.id, airportCode: city.airportCode, reports })
  } catch (error) {
    return NextResponse.json(
      { success: false, error: '无法获取机场 TAF 报文', detail: error instanceof Error ? error.message : 'Unknown error' },
      { status: 502 },
    )
  }
}
