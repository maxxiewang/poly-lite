import { NextResponse } from 'next/server'
import { buildMadridOracleBundle } from '@/services/madrid-oracle-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  console.log('[weather:madrid] API request start')
  try {
    const payload = await buildMadridOracleBundle()
    console.log('[weather:madrid] API request success', {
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
    console.error('[weather:madrid] API request failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to build Madrid weather oracle',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
