import { NextResponse } from 'next/server'

import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  try {
    return NextResponse.json({
      success: true,
      report: weatherShadowService.getReport(),
    })
  } catch (error) {
    console.error('[weather-shadow][report] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to build weather shadow report',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
