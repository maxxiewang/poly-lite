import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { runGeminiWeatherMarketDecision } from '@/services/weather-analysis/weather-market-decision-service'
import type { WeatherMarketDecisionRequest } from '@/services/weather-analysis/weather-market-decision-types'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    const body = await request.json() as Partial<WeatherMarketDecisionRequest>
    const city = cities.find((entry) => entry.id === Number(body?.cityId))
    if (!city) return NextResponse.json({ success: false, error: '未找到城市' }, { status: 400 })

    const result = await runGeminiWeatherMarketDecision(city, {
      metarRaw: Array.isArray(body?.metarRaw) ? body.metarRaw.filter((item): item is string => typeof item === 'string') : [],
      tafRaw: Array.isArray(body?.tafRaw) ? body.tafRaw.filter((item): item is string => typeof item === 'string') : [],
      nwpData: Array.isArray(body?.nwpData) ? body.nwpData : [],
      marketLines: Array.isArray(body?.marketLines) ? body.marketLines : [],
    })
    return NextResponse.json({ success: true, data: result })
  } catch (error) {
    console.error('[weather-analysis][gemini-market-decision] failed', error)
    return NextResponse.json(
      { success: false, error: 'Unable to run Gemini market decision', detail: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 },
    )
  }
}
