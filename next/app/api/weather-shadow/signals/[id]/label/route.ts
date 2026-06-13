import { NextResponse } from 'next/server'

import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'
import type { WeatherShadowManualLabel } from '@/services/weather-shadow/types'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const validLabels = new Set<WeatherShadowManualLabel>([
  'true_switch',
  'fake_switch',
  'too_late',
  'flat_already',
  'bad_liquidity',
  'unclear',
])

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const id = Number(params.id)
    if (!Number.isInteger(id)) {
      return NextResponse.json({ success: false, error: 'Invalid signal id' }, { status: 400 })
    }

    const body = (await request.json()) as { label?: string; note?: string | null }
    if (!body.label || !validLabels.has(body.label as WeatherShadowManualLabel)) {
      return NextResponse.json({ success: false, error: 'Invalid label' }, { status: 400 })
    }

    const updated = weatherShadowService.labelSignal(id, body.label as WeatherShadowManualLabel, body.note)
    if (!updated) {
      return NextResponse.json({ success: false, error: 'Signal not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[weather-shadow][label] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to label weather shadow signal',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
