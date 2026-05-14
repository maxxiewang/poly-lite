import { NextResponse } from 'next/server'

import { normalizeWeatherMarketRegions, weatherMarketService } from '@/services/weather-market/weather-market-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    await weatherMarketService.ensureStarted({
      forceDiscover: searchParams.get('refresh') === '1',
      regions: normalizeWeatherMarketRegions(searchParams.get('regions')),
    })
    return NextResponse.json(weatherMarketService.getSnapshot())
  } catch (error) {
    console.error('[weather-market][snapshot] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to build weather market snapshot',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
