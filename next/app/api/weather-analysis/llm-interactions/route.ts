import { NextResponse } from 'next/server'

import { llmInteractionRepository } from '@/database/repositories/llm-interaction-repository'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityIdParam = searchParams.get('cityId')
    const limitParam = searchParams.get('limit')
    const cityId = cityIdParam ? Number(cityIdParam) : null
    const limit = limitParam ? Number(limitParam) : 20
    const logs = llmInteractionRepository.list({
      featureKey: searchParams.get('featureKey'),
      templateKey: searchParams.get('templateKey'),
      templateVersion: searchParams.get('templateVersion'),
      stationIcao: searchParams.get('stationIcao'),
      cityId: typeof cityId === 'number' && Number.isFinite(cityId) ? cityId : null,
      limit: Number.isFinite(limit) ? limit : 20,
    })

    return NextResponse.json({
      success: true,
      logs,
    })
  } catch (error) {
    console.error('[weather-analysis][llm-interactions] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to list LLM interactions',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
