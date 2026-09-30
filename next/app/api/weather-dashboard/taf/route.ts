import { NextRequest, NextResponse } from 'next/server'
import { weatherCities } from '@/app/weather/cities'
import { loadTafReports } from './data'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  const cityId = Number(request.nextUrl.searchParams.get('cityId'))
  const city = weatherCities.find((item) => item.id === cityId)
  if (!city) return NextResponse.json({ success: false, error: '未知城市' }, { status: 400 })
  const result = await loadTafReports([city.airportCode])
  if (result.failed.has(city.airportCode)) return NextResponse.json({ success: false, error: '无法获取机场 TAF 报文' }, { status: 502 })
  return NextResponse.json({ success: true, cityId: city.id, airportCode: city.airportCode, reports: result.reports.get(city.airportCode) ?? [] })
}
