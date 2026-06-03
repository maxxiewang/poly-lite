import { NextResponse } from 'next/server'

import { runMetarSummaryAnalysis } from '@/services/weather-analysis/metar-summary-service'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const result = await runMetarSummaryAnalysis(body)

    return NextResponse.json({
      success: true,
      data: result,
    })
  } catch (error) {
    console.error('[weather-analysis][metar-summary] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to run METAR summary analysis',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
