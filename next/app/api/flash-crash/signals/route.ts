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

function isRetiredFlashCrashStrategy(reasonsJson: string | null | undefined) {
  return reasonsJson?.includes('flash_strategy=bid_ask_amount_drop') || reasonsJson?.includes('flash_strategy=no_bid_ask_rise')
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const label = searchParams.get('label')
    const limit = Number(searchParams.get('limit') ?? 100)
    const cityName = searchParams.get('cityName') ?? undefined
    const normalizedLabel = label === 'unlabeled' || (label && validLabels.has(label as WeatherShadowManualLabel))
      ? (label as WeatherShadowManualLabel | 'unlabeled')
      : undefined

    return NextResponse.json({
      success: true,
      signals: weatherShadowService.listSignalsWithFlashTradeConfirmations({
        limit: Number.isFinite(limit) ? limit : 100,
        label: normalizedLabel,
        cityName,
        signalType: 'flash_crash',
      }).filter((signal) => !isRetiredFlashCrashStrategy(signal.reasons_json)),
    })
  } catch (error) {
    console.error('[flash-crash][signals] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to list flash crash signals',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
