import { NextResponse } from 'next/server'

import { buildMoscowNwpOpinionPayload } from '@/services/weather-analysis/moscow-nwp-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const data = await buildMoscowNwpOpinionPayload()
    return NextResponse.json({
      success: true,
      data,
    })
  } catch (error) {
    console.error('[weather-analysis][moscow] failed to build NWP payload', error)
    return NextResponse.json(
      {
        success: false,
        error: '无法获取莫斯科 UUWW NWP 数据',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
