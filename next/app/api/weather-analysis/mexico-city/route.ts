import { NextResponse } from 'next/server'

import { buildMexicoCityNwpOpinionPayload } from '@/services/weather-analysis/mexico-city-nwp-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const data = await buildMexicoCityNwpOpinionPayload()
    return NextResponse.json({
      success: true,
      data,
    })
  } catch (error) {
    console.error('[weather-analysis][mexico-city] failed to build NWP payload', error)
    return NextResponse.json(
      {
        success: false,
        error: '无法获取墨西哥城 MMMX NWP 数据',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
