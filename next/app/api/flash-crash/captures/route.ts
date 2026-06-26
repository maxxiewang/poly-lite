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

function normalizeStatus(value: string | null): 'running' | 'stopped' | 'expired' | undefined {
  if (value === 'running' || value === 'stopped' || value === 'expired') return value
  return undefined
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const limit = Number(searchParams.get('limit') ?? 100)
    const signalIdRaw = searchParams.get('signalId')
    const signalId = signalIdRaw ? Number(signalIdRaw) : undefined

    if (signalIdRaw && !Number.isInteger(signalId)) {
      return NextResponse.json({ success: false, error: 'Invalid signal id' }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      captures: weatherShadowService.listFlashTradeCaptureSessions({
        limit: Number.isFinite(limit) ? limit : 100,
        status: normalizeStatus(searchParams.get('status')),
        signalId,
      }),
    })
  } catch (error) {
    console.error('[flash-crash][captures] list failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to list flash trade captures',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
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
