import { NextResponse } from 'next/server'

import { loadTomorrowForecast } from '@/services/tomorrow-forecast-service'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))
    const save = searchParams.get('save') !== '0'
    const result = await loadTomorrowForecast(cityId, { source: 'manual', save })

    return NextResponse.json({
      success: true,
      data: result.data,
      runId: result.runId,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.error('[weather-analysis][tomorrow-forecast] failed', error)

    return NextResponse.json(
      {
        success: false,
        error: 'Unable to load Tomorrow.io forecast',
        detail: message,
      },
      { status: message === 'City not found' ? 404 : 500 },
    )
  }
}
