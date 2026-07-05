import { NextResponse } from 'next/server'

import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: rawId } = await params
    const id = Number(rawId)
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ success: false, error: 'Invalid capture session id' }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      stopped: weatherShadowService.stopFlashTradeCaptureSession(id),
    })
  } catch (error) {
    console.error('[clob-captures] stop failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to stop CLOB capture',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
