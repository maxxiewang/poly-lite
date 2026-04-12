import { NextResponse } from 'next/server'

import { buildBeijingNwpOpinionPayload } from '@/services/weather-analysis/beijing-nwp-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const data = await buildBeijingNwpOpinionPayload()
    return NextResponse.json({
      success: true,
      data,
    })
  } catch (error) {
    console.error('[weather-analysis][beijing] failed to build NWP payload', error)
    return NextResponse.json(
      {
        success: false,
        error: '无法获取北京 ZBAA NWP 数据',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
