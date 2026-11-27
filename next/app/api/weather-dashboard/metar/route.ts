import { NextRequest, NextResponse } from 'next/server'
import { weatherCities } from '@/app/weather/cities'
import { readMetar, refreshMetar } from './archive'
import { localDate } from './source'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const city = weatherCities.find(item => item.id === Number(params.get('cityId')))
  const date = params.get('date') ?? ''
  if (!city || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: '城市或日期无效' }, { status: 400 })
  const today = localDate(new Date(), city.timezone)
  const cached = readMetar(city, date)
  if (params.get('refresh') === '1' && date === today) {
    try { return NextResponse.json(await refreshMetar(city, date)) }
    catch { return NextResponse.json({ ...cached, refreshFailed: true }) }
  }
  return NextResponse.json({ ...cached, needsRefresh: date === today && Date.now() - (cached.checked ?? 0) >= 60_000 })
}
