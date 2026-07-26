import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'

import { cities } from '@/app/weatherlist/cities'
import { decisionExperimentJobRepository } from '@/database/repositories/decision-experiment-job-repository'
import { executeDecisionExperimentJob, type StoredDecisionExperimentRequest } from '@/services/weather-analysis/decision-experiment-job-service'
import type { WeatherDecisionExperimentInput, WeatherDecisionModelKey, WeatherDecisionPromptKey } from '@/services/weather-analysis/weather-market-decision-service'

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
      ? Array.from(new Set(body.promptKeys.filter((key): key is WeatherDecisionPromptKey => key === 'mispricing_v4' || key === 'investment_v1' || key === 'investment_v2' || key === 'investment_v3' || key === 'investment_v4')))
      : ['mispricing_v4']
    if (!promptKeys.length) return NextResponse.json({ success: false, error: '至少选择一个 Prompt' }, { status: 400 })

    const input: WeatherDecisionExperimentInput = {
      metarRaw: Array.isArray(body.metarRaw) ? body.metarRaw.filter((item): item is string => typeof item === 'string') : [],
      metarData: Array.isArray(body.metarData)
        ? body.metarData.flatMap((item) => {
            if (!item || typeof item !== 'object') return []
            const row = item as Record<string, unknown>
            if (typeof row.rawText !== 'string') return []
            return [{
              rawText: row.rawText,
              observedAtUtc: typeof row.observedAtUtc === 'string' ? row.observedAtUtc : null,
              observedAtLocal: typeof row.observedAtLocal === 'string' ? row.observedAtLocal : null,
              temperatureC: typeof row.temperatureC === 'number' && Number.isFinite(row.temperatureC) ? row.temperatureC : null,
              dewpointC: typeof row.dewpointC === 'number' && Number.isFinite(row.dewpointC) ? row.dewpointC : null,
            }]
          })
        : [],
      tafRaw: Array.isArray(body.tafRaw) ? body.tafRaw.filter((item): item is string => typeof item === 'string') : [],
      nwpData: Array.isArray(body.nwpData) ? body.nwpData : [],
      marketLines: Array.isArray(body.marketLines) ? body.marketLines : [],
    }
    const jobId = `weather-decision-${randomUUID()}`
    const task: StoredDecisionExperimentRequest = { cityId: city.id, input, modelKeys, promptKeys }
    const job = decisionExperimentJobRepository.create(jobId, city.id, JSON.stringify(task))
    setTimeout(() => { void executeDecisionExperimentJob(jobId) }, 0)
    return NextResponse.json({ success: true, job }, { status: 202 })
  } catch (error) {
    console.error('[weather-analysis][decision-experiment] failed', error)
    return NextResponse.json({ success: false, error: 'Unable to run weather decision experiment', detail: error instanceof Error ? error.message : 'Unknown error' }, { status: 500 })
  }
}
