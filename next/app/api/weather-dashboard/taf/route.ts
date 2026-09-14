import { NextRequest, NextResponse } from 'next/server'

import { weatherCities } from '@/app/weather/cities'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const AVIATION_TAF_URL = 'https://aviationweather.gov/api/data/taf'

type AviationTaf = {
  rawTAF?: string
  issueTime?: string
  validTimeFrom?: number
  validTimeTo?: number
  mostRecent?: number
}

function isoFromUnixSeconds(value: number | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? new Date(value * 1_000).toISOString() : null
}

export async function GET(request: NextRequest) {
  const cityId = Number(request.nextUrl.searchParams.get('cityId'))
  const city = weatherCities.find((item) => item.id === cityId)
  if (!city) return NextResponse.json({ success: false, error: '未知城市' }, { status: 400 })

  try {
    const response = await fetch(`${AVIATION_TAF_URL}?ids=${city.airportCode}&format=json`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) throw new Error(`AviationWeather ${response.status}`)
    const reports = (await response.json() as AviationTaf[])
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
