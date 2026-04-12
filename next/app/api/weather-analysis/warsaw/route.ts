import { NextResponse } from 'next/server'

import { buildWarsawNwpOpinionPayload } from '@/services/weather-analysis/warsaw-nwp-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const data = await buildWarsawNwpOpinionPayload()
    return NextResponse.json({
      success: true,
      data,
    })
  } catch (error) {
    console.error('[weather-analysis][warsaw] failed to build NWP payload', error)
    return NextResponse.json(
      {
        success: false,
        error: '无法获取华沙 EPWA NWP 数据',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
