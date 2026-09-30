import { NextRequest, NextResponse } from 'next/server'
import { weatherCities } from '@/app/weather/cities'
import { readTafSnapshots } from './archive'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  const cityId = Number(request.nextUrl.searchParams.get('cityId'))
  const city = weatherCities.find((item) => item.id === cityId)
  if (!city) return NextResponse.json({ success: false, error: '未知城市' }, { status: 400 })
  const snapshot = readTafSnapshots([city.airportCode]).get(city.airportCode)!
  if (snapshot.summary.status === 'failed' && !snapshot.reports.length) return NextResponse.json({ success: false, error: 'TAF 后台采集或数据库读取失败' }, { status: 503 })
  return NextResponse.json({ success: true, cityId: city.id, airportCode: city.airportCode, reports: snapshot.reports, summary: snapshot.summary })
}
