import { NextResponse } from 'next/server'
import { buildTorontoWeatherBundle } from '@/services/toronto-weather-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  console.log('[weather:toronto] API request start')
  try {
    const payload = await buildTorontoWeatherBundle()
    console.log('[weather:toronto] API request success', {
      latestTime: payload.oracle.latestTime,
      analysisAllowed: payload.oracle.dataSufficiency.analysis_allowed,
      chainBias: payload.oracle.citySpecificAnalysis.chainBias,
      projectedLow: payload.signalSummary.peak_window_projection.projected_target_bucket_low,
      projectedHigh: payload.signalSummary.peak_window_projection.projected_target_bucket_high,
    })
    return NextResponse.json({
      success: true,
      data: payload,
    })
  } catch (error) {
    console.error('[weather:toronto] API request failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to build Toronto weather oracle',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
