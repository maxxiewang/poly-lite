import { NextResponse } from 'next/server'

import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: rawId } = await params
    const id = Number(rawId)
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ success: false, error: 'Invalid capture session id' }, { status: 400 })
    }

    const { searchParams } = new URL(request.url)
    const limit = Number(searchParams.get('limit') ?? 1000)
    const eventType = searchParams.get('eventType')?.trim() || undefined

    return NextResponse.json({
      success: true,
      events: weatherShadowService.listClobCaptureRawEvents({
        sessionId: id,
        eventType,
        limit: Number.isFinite(limit) ? limit : 1000,
      }),
    })
  } catch (error) {
    console.error('[clob-captures] list events failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to list CLOB capture events',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
