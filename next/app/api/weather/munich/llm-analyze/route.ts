import { NextResponse } from 'next/server'
import { runMunichLlmAnalysis } from '@/services/weather-llm/munich-llm-service'

export const dynamic = 'force-dynamic'

export async function POST() {
  console.log('[weather:munich:llm] analysis start')
  try {
    const result = await runMunichLlmAnalysis()
    console.log('[weather:munich:llm] analysis success', {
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
    console.error('[weather:munich:llm] analysis failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to run Munich LLM analysis',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
