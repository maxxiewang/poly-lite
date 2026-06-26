import { NextResponse } from 'next/server'

import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(_request: Request, { params }: { params: { id: string } }) {
  try {
    const id = Number(params.id)
    if (!Number.isInteger(id)) {
      return NextResponse.json({ success: false, error: 'Invalid capture session id' }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      stopped: weatherShadowService.stopFlashTradeCaptureSession(id),
    })
  } catch (error) {
    console.error('[flash-crash][captures] stop failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to stop flash trade capture',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
