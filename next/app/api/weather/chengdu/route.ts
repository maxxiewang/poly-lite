import { NextResponse } from 'next/server'
import { collectChengduWeather } from '@/services/weather-collector-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  console.log('[weather:chengdu] API request start')
  try {
    const payload = await collectChengduWeather()
    console.log('[weather:chengdu] API request success', {
      generatedAt: payload.generatedAt,
      metarObsTime: payload.metar.obsTime,
      bestProxy: payload.bestProxy?.proxy || null,
      geovisCount: payload.geovis.length,
      recentStoredRows: payload.recentStoredRows.length,
    })
    return NextResponse.json({
      success: true,
      data: payload,
    })
  } catch (error) {
    console.error('[weather:chengdu] API request failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to collect Chengdu weather data',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    )
  }
}
