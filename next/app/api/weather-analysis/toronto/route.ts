import { NextResponse } from 'next/server'

import { buildTorontoNwpOpinionPayload } from '@/services/weather-analysis/toronto-nwp-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const data = await buildTorontoNwpOpinionPayload()
    return NextResponse.json({
      success: true,
      data,
    })
  } catch (error) {
    console.error('[weather-analysis][toronto] failed to build NWP payload', error)
    return NextResponse.json(
      {
        success: false,
        error: '无法获取多伦多 NWP 数据',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}

