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

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const label = searchParams.get('label')
    const limit = Number(searchParams.get('limit') ?? 100)
    const cityName = searchParams.get('cityName') ?? undefined
    const signalType = searchParams.get('signalType') ?? undefined
    const excludeSignalType = searchParams.get('excludeSignalType') ?? undefined
    const normalizedLabel = label === 'unlabeled' || (label && validLabels.has(label as WeatherShadowManualLabel))
      ? (label as WeatherShadowManualLabel | 'unlabeled')
      : undefined

    return NextResponse.json({
      success: true,
      signals: weatherShadowService.listSignals({
        limit: Number.isFinite(limit) ? limit : 100,
        label: normalizedLabel,
        cityName,
        signalType,
        excludeSignalType,
      }),
    })
  } catch (error) {
    console.error('[weather-shadow][signals] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to list weather shadow signals',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
