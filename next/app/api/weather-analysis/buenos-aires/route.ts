import { NextResponse } from 'next/server'

import { buildBuenosAiresNwpOpinionPayload } from '@/services/weather-analysis/buenos-aires-nwp-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const data = await buildBuenosAiresNwpOpinionPayload()
    return NextResponse.json({
      success: true,
      data,
    })
  } catch (error) {
    console.error('[weather-analysis][buenos-aires] failed to build NWP payload', error)
    return NextResponse.json(
      {
        success: false,
        error: '无法获取布宜诺斯艾利斯 NWP 数据',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
