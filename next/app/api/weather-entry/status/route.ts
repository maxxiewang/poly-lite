import { getDatabasePath } from '@/database/db'
import { NextRequest, NextResponse } from 'next/server'
import { readDashboard } from '@/weather-entry/status-reader'
import { cities } from '@/weather-entry/strategy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const city = Number(params.get('city'))
  const before = Number(params.get('before'))
  const event = params.get('event') ?? ''
  const day = params.get('day') ?? ''
  const startedAt = performance.now()
  const headers = { 'Cache-Control': 'private, no-store' }
  try {
    const data = readDashboard(getDatabasePath(), {
      detail: params.get('detail') === '1',
      download: params.get('download') === '1',
      summary: params.get('summary') === '1',
      city: cities.some(item => item.id === city) ? city : undefined,
      before: Number.isSafeInteger(before) && before > 0 ? before : undefined,
      event: /^[a-z_]{1,50}$/.test(event) ? event : undefined,
      day: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined,
    })
    if (params.get('download') === '1' && params.get('detail') === '1' &&
        cities.some(item=>item.id===city) && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return NextResponse.json({...data, exportNote:'近期数据库镜像；最多20,000条城市事件及100条相关运行事件。非完整30天归档；无记录不代表未触发。'}, {
        headers:{...headers,'Content-Disposition':`attachment; filename="weather-entry-${city}-${day}.json"`}})
    }
    return NextResponse.json(data, { headers: { ...headers, 'Server-Timing': `weather_status;dur=${(performance.now() - startedAt).toFixed(1)}` } })
  } catch {
    return NextResponse.json({ state: 'unavailable' }, { status: 503, headers })
  }
}
