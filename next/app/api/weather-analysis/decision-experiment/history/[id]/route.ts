import { NextResponse } from 'next/server'

import { llmInteractionRepository } from '@/database/repositories/llm-interaction-repository'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ success: false, error: 'Invalid history id' }, { status: 400 })
    const log = llmInteractionRepository.getById(id)
    if (!log || !log.featureKey.startsWith('weather_analysis.market_')) return NextResponse.json({ success: false, error: '未找到决策实验历史' }, { status: 404 })
    return NextResponse.json({ success: true, item: log })
  } catch (error) {
    console.error('[weather-analysis][decision-experiment][history][id] failed', error)
    return NextResponse.json({ success: false, error: 'Unable to load decision experiment history', detail: error instanceof Error ? error.message : 'Unknown error' }, { status: 500 })
  }
}
