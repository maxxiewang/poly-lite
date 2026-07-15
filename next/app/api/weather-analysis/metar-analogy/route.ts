import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { runMetarAnalogyAnalysis } from '@/services/weather-analysis/metar-analogy-service'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const cityId = Number(body?.cityId)
    const city = cities.find((entry) => entry.id === cityId)

    if (!city) {
      return NextResponse.json(
        {
          success: false,
          error: '未找到城市',
        },
        { status: 400 },
      )
    }

    const templateVersion = body?.templateVersion === 'template-1' ? 'template-1' : 'template-2'
    const result = await runMetarAnalogyAnalysis(city, { templateVersion })
    return NextResponse.json({
      success: true,
      data: result,
    })
  } catch (error) {
    console.error('[weather-analysis][metar-analogy] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to run METAR analogy analysis',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
