import { NextResponse } from 'next/server'

import { getTomorrowForecastHistory } from '@/services/tomorrow-forecast-service'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))
    const date = searchParams.get('date') || undefined
    const limit = Number(searchParams.get('limit') ?? 6)

    if (!Number.isFinite(cityId)) {
      return NextResponse.json({ success: false, error: 'cityId is required' }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      data: getTomorrowForecastHistory(cityId, date, Number.isFinite(limit) ? limit : 6),
    })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to load Tomorrow.io forecast history',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
