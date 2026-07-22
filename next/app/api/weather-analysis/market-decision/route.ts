import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { runWeatherMarketDecision } from '@/services/weather-analysis/weather-market-decision-service'
import type { WeatherMarketDecisionRequest } from '@/services/weather-analysis/weather-market-decision-types'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    const body = await request.json() as Partial<WeatherMarketDecisionRequest>
    const city = cities.find((entry) => entry.id === Number(body?.cityId))
    if (!city) {
      return NextResponse.json({ success: false, error: '未找到城市' }, { status: 400 })
    }
    const result = await runWeatherMarketDecision(city, {
      metarRows: Array.isArray(body?.metarRows) ? body.metarRows : [],
      tafRows: Array.isArray(body?.tafRows) ? body.tafRows : [],
      nwpModels: Array.isArray(body?.nwpModels) ? body.nwpModels : [],
      marketLines: Array.isArray(body?.marketLines) ? body.marketLines : [],
    })
    return NextResponse.json({ success: true, data: result })
  } catch (error) {
    console.error('[weather-analysis][market-decision] failed', error)
    return NextResponse.json(
      { success: false, error: 'Unable to run weather market decision', detail: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 },
    )
  }
}
