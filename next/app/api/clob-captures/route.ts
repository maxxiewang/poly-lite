import { NextResponse } from 'next/server'

import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function normalizeStatus(value: string | null): 'running' | 'stopped' | 'expired' | undefined {
  if (value === 'running' || value === 'stopped' || value === 'expired') return value
  return undefined
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const limit = Number(searchParams.get('limit') ?? 100)

    const captureDetails = weatherShadowService.listFlashTradeCaptureSessions({
        limit: Number.isFinite(limit) ? limit : 100,
        status: normalizeStatus(searchParams.get('status')),
      })

    return NextResponse.json({
      success: true,
      captures: captureDetails
        .map((capture) => capture.session)
        .filter((session) => session.signal_id == null),
    })
  } catch (error) {
    console.error('[clob-captures] list failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to list CLOB captures',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>
    const cityName = String(body.cityName ?? '').trim()
    const eventSlug = String(body.eventSlug ?? '').trim()
    const eventTitle = String(body.eventTitle ?? eventSlug).trim()
    const lineLabel = String(body.lineLabel ?? '').trim()
    const yesAssetId = String(body.yesAssetId ?? '').trim()
    const noAssetId = String(body.noAssetId ?? '').trim()
    const tempC = typeof body.tempC === 'number' && Number.isFinite(body.tempC) ? body.tempC : null

    if (!cityName || !eventSlug || !lineLabel || !yesAssetId || !noAssetId) {
      return NextResponse.json({ success: false, error: 'Invalid CLOB capture request' }, { status: 400 })
    }

    const sessionId = weatherShadowService.createFlashTradeCaptureSession({
      signalId: null,
      cityName,
      eventSlug,
      eventTitle,
      lineLabel,
      tempC,
      yesAssetId,
      noAssetId,
    })

    return NextResponse.json({ success: true, sessionId })
  } catch (error) {
    console.error('[clob-captures] create failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to create CLOB capture',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
