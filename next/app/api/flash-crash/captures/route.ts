import { NextResponse } from 'next/server'

import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function isFlashCrashSignal(signal: { reasons_json?: string | null } | undefined) {
  if (!signal?.reasons_json) return false
  try {
    const reasons = JSON.parse(signal.reasons_json)
    return Array.isArray(reasons) && reasons.includes('signal_type=flash_crash')
  } catch {
    return false
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>
    const signalId = Number(body.signalId)
    const lineLabel = String(body.lineLabel ?? '').trim()
    const yesAssetId = String(body.yesAssetId ?? '').trim()
    const noAssetId = String(body.noAssetId ?? '').trim()
    const tempC = typeof body.tempC === 'number' && Number.isFinite(body.tempC) ? body.tempC : null

    if (!Number.isInteger(signalId) || !lineLabel || !yesAssetId || !noAssetId) {
      return NextResponse.json({ success: false, error: 'Invalid capture request' }, { status: 400 })
    }

    const detail = weatherShadowService.getSignalDetail(signalId)
    if (!detail || !isFlashCrashSignal(detail.signal)) {
      return NextResponse.json({ success: false, error: 'Flash crash signal not found' }, { status: 404 })
    }

    const sessionId = weatherShadowService.createFlashTradeCaptureSession({
      signalId,
      cityName: detail.signal.city_name,
      eventSlug: detail.signal.event_slug,
      eventTitle: detail.signal.event_title,
      lineLabel,
      tempC,
      yesAssetId,
      noAssetId,
    })

    return NextResponse.json({ success: true, sessionId })
  } catch (error) {
    console.error('[flash-crash][captures] create failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to create flash trade capture',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
