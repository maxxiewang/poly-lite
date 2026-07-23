import { NextResponse } from 'next/server'

import { llmInteractionRepository } from '@/database/repositories/llm-interaction-repository'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))
    if (!Number.isFinite(cityId)) return NextResponse.json({ success: false, error: 'cityId is required' }, { status: 400 })
    const limit = Number(searchParams.get('limit') ?? 100)
    const logs = llmInteractionRepository.list({
      cityId,
      featureKeyPrefix: 'weather_analysis.market_',
      limit: Number.isFinite(limit) ? limit : 100,
    })
    return NextResponse.json({
      success: true,
      items: logs.map((log) => ({
        id: log.id,
        runGroup: log.runGroup,
        createdAt: log.createdAt,
        modelName: log.modelName,
        provider: log.provider,
        templateKey: log.templateKey,
        templateVersion: log.templateVersion,
        templateVariant: log.templateVariant,
        status: log.status,
      })),
    })
  } catch (error) {
    console.error('[weather-analysis][decision-experiment][history] failed', error)
    return NextResponse.json({ success: false, error: 'Unable to list decision experiment history', detail: error instanceof Error ? error.message : 'Unknown error' }, { status: 500 })
  }
}
