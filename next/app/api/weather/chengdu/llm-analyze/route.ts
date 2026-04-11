import { NextResponse } from 'next/server'
import { runChengduLlmAnalysis } from '@/services/weather-llm/chengdu-llm-service'

export const dynamic = 'force-dynamic'

export async function POST() {
  console.log('[weather:chengdu:llm] analysis start')
  try {
    const result = await runChengduLlmAnalysis()
    console.log('[weather:chengdu:llm] analysis success', {
      analyzedAt: result.analyzedAt,
      modelName: result.modelName,
      durationMs: result.durationMs,
      analysisAllowed: result.analysis.analysis_allowed,
      tradingBias: result.analysis.trading_bias,
      confidence: result.analysis.chain_assessment.confidence,
    })
    return NextResponse.json({
      success: true,
      data: result,
    })
  } catch (error) {
    console.error('[weather:chengdu:llm] analysis failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to run Chengdu LLM analysis',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
