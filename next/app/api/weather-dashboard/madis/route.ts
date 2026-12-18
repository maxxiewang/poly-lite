import { NextRequest, NextResponse } from 'next/server'
import { madisCities, readMadisDay } from '@/weather-madis/archive'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const city = madisCities.find((item) => item.id === Number(searchParams.get('cityId')))
  const date = searchParams.get('date') ?? ''
  if (!city || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    return NextResponse.json({ error: 'MADIS 城市或日期无效' }, { status: 400 })
  }
  try { return NextResponse.json(readMadisDay(city, date)) }
  catch { return NextResponse.json({ error: 'MADIS 归档读取失败' }, { status: 503 }) }
}
