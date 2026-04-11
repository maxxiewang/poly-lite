import { NextResponse } from 'next/server'

import { buildMadridNwpOpinionPayload } from '@/services/weather-analysis/madrid-nwp-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const data = await buildMadridNwpOpinionPayload()
    return NextResponse.json({
      success: true,
      data,
    })
  } catch (error) {
    console.error('[weather-analysis][madrid] failed to build NWP payload', error)
    return NextResponse.json(
      {
        success: false,
        error: '无法获取马德里 NWP 最高温意见',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
