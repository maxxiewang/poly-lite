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
  const headers = { 'Cache-Control': 'private, no-store' }
  try {
    return NextResponse.json(readDashboard(getDatabasePath(), {
      detail: params.get('detail') === '1',
      city: cities.some(item => item.id === city) ? city : undefined,
      before: Number.isSafeInteger(before) && before > 0 ? before : undefined,
      event: /^[a-z_]{1,50}$/.test(event) ? event : undefined,
      day: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined,
    }), { headers })
  } catch {
    return NextResponse.json({ state: 'unavailable' }, { status: 503, headers })
  }
}
