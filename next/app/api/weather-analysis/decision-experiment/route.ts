import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { runWeatherDecisionExperiment, type WeatherDecisionExperimentInput, type WeatherDecisionModelKey, type WeatherDecisionPromptKey } from '@/services/weather-analysis/weather-market-decision-service'

export const dynamic = 'force-dynamic'

type RequestBody = WeatherDecisionExperimentInput & {
  cityId?: number
  modelKeys?: WeatherDecisionModelKey[]
  promptKeys?: WeatherDecisionPromptKey[]
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as Partial<RequestBody>
    const city = cities.find((entry) => entry.id === Number(body.cityId))
    if (!city) return NextResponse.json({ success: false, error: '未找到城市' }, { status: 400 })
    const modelKeys: WeatherDecisionModelKey[] = Array.isArray(body.modelKeys)
      ? Array.from(new Set(body.modelKeys.filter((key): key is WeatherDecisionModelKey => key === 'deepseek' || key === 'gemini' || key === 'gpt_56_sol' || key === 'claude_opus_46_high' || key === 'grok_45')))
      : ['deepseek', 'gemini']
    if (!modelKeys.length) return NextResponse.json({ success: false, error: '至少选择一个模型' }, { status: 400 })
    const promptKeys: WeatherDecisionPromptKey[] = Array.isArray(body.promptKeys)
      ? Array.from(new Set(body.promptKeys.filter((key): key is WeatherDecisionPromptKey => key === 'mispricing_v4' || key === 'investment_v1')))
      : ['mispricing_v4']
    if (!promptKeys.length) return NextResponse.json({ success: false, error: '至少选择一个 Prompt' }, { status: 400 })

    const experiment = await runWeatherDecisionExperiment(city, {
      metarRaw: Array.isArray(body.metarRaw) ? body.metarRaw.filter((item): item is string => typeof item === 'string') : [],
      tafRaw: Array.isArray(body.tafRaw) ? body.tafRaw.filter((item): item is string => typeof item === 'string') : [],
      nwpData: Array.isArray(body.nwpData) ? body.nwpData : [],
      marketLines: Array.isArray(body.marketLines) ? body.marketLines : [],
    }, modelKeys, promptKeys)
    return NextResponse.json({ success: true, data: experiment })
  } catch (error) {
    console.error('[weather-analysis][decision-experiment] failed', error)
    return NextResponse.json({ success: false, error: 'Unable to run weather decision experiment', detail: error instanceof Error ? error.message : 'Unknown error' }, { status: 500 })
  }
}
