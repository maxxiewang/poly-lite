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

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const id = Number(params.id)
    if (!Number.isInteger(id)) {
      return NextResponse.json({ success: false, error: 'Invalid signal id' }, { status: 400 })
    }

    const detail = weatherShadowService.getSignalDetail(id)
    if (!detail || !isFlashCrashSignal(detail.signal)) {
      return NextResponse.json({ success: false, error: 'Flash crash signal not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true, ...detail })
  } catch (error) {
    console.error('[flash-crash][signal] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to load flash crash signal',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
