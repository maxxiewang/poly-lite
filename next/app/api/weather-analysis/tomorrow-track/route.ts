import { NextResponse } from 'next/server'

import {
  getTomorrowTrackedCities,
  startTomorrowTracking,
  untrackTomorrowCity,
} from '@/services/tomorrow-forecast-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    return NextResponse.json({
      success: true,
      trackedCities: getTomorrowTrackedCities(),
    })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to load tracked Tomorrow.io cities',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      cityId?: number
      intervalMinutes?: number
    }
    const cityId = Number(body.cityId)
    const intervalMinutes = Number(body.intervalMinutes ?? 20)

    if (!Number.isFinite(cityId)) {
      return NextResponse.json({ success: false, error: 'cityId is required' }, { status: 400 })
    }

    const result = await startTomorrowTracking(cityId, Number.isFinite(intervalMinutes) ? intervalMinutes : 20)
    return NextResponse.json({
      success: true,
      trackedCity: result.trackedCity,
      data: result.forecast.data,
      runId: result.forecast.runId,
    })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to track Tomorrow.io city',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))

    if (!Number.isFinite(cityId)) {
      return NextResponse.json({ success: false, error: 'cityId is required' }, { status: 400 })
    }

    untrackTomorrowCity(cityId)
    return NextResponse.json({ success: true })
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to untrack Tomorrow.io city',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
