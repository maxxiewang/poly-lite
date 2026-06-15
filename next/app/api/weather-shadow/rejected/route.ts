import { NextResponse } from 'next/server'

import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const limit = Number(searchParams.get('limit') ?? 100)
    const cityName = searchParams.get('cityName') ?? undefined

    return NextResponse.json({
      success: true,
      rejected: weatherShadowService.listRejected({
        limit: Number.isFinite(limit) ? limit : 100,
        cityName,
      }),
    })
  } catch (error) {
    console.error('[weather-shadow][rejected] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to list weather shadow rejected candidates',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
