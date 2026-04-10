import { NextResponse } from 'next/server'
import { buildBeijingWeatherBundle } from '@/services/beijing-weather-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  console.log('[weather:beijing] API request start')
  try {
    const payload = await buildBeijingWeatherBundle()
    console.log('[weather:beijing] API request success', {
      latestTime: payload.oracle.latestTime,
      chainBias: payload.oracle.citySpecificAnalysis.chainBias,
      projectedLow: payload.signalSummary.peak_window_projection.projected_target_bucket_low,
      projectedHigh: payload.signalSummary.peak_window_projection.projected_target_bucket_high,
    })
    return NextResponse.json({
      success: true,
      data: payload,
    })
  } catch (error) {
    console.error('[weather:beijing] API request failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to build Beijing weather bundle',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
