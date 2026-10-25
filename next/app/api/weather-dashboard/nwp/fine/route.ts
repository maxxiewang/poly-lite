import { NextRequest, NextResponse } from 'next/server'
import { weatherCities } from '@/app/weather/cities'
import { localForecastTime } from '../forecast-time'
import { captureFineForecast, readFineArchive } from '../tomorrow-fine-archive'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
async function respond(request: NextRequest, capture: boolean) {
  const city = weatherCities.find((c) => c.id === Number(request.nextUrl.searchParams.get('cityId')))
  if (!city) return NextResponse.json({ error: '未知城市' }, { status: 404 })
  const today = localForecastTime(new Date().toISOString(), city.timezone)!.slice(0, 10)
  const date = request.nextUrl.searchParams.get('date') || today
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00Z`)) || new Date(`${date}T00:00Z`).toISOString().slice(0, 10) !== date || date > today) {
    return NextResponse.json({ error: '无效日期或未来日期' }, { status: 400 })
  }
  let captureError: string | null = null
  if (capture && date === today) {
    try { await captureFineForecast(city) } catch { captureError = '本次归档失败或 Tomorrow.io 未启用；可继续查看已有归档' }
  }
  try {
    return NextResponse.json({ ...await readFineArchive(city, date), cityId: city.id, now: new Date().toISOString(), captureError })
  } catch {
    return NextResponse.json({ error: '5 分钟归档读取失败，请检查归档文件和目录权限' }, { status: 500 })
  }
}
export async function GET(request: NextRequest) { return respond(request, false) }
export async function POST(request: NextRequest) { return respond(request, true) }
