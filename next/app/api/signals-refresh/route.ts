import { NextRequest, NextResponse } from 'next/server'
import { runSignalsRefresh } from '@/scripts/signals-refresh'

/**
 * POST /api/signals-refresh
 * 手动触发 signals-refresh 任务
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}))
    const minutesAhead = body.minutesAhead ?? 47
    const minScore = body.minScore ?? 70

    console.log(`[API] signals-refresh 开始执行: minutesAhead=${minutesAhead}, minScore=${minScore}`)
    
    const result = await runSignalsRefresh({ minutesAhead, minScore })
    
    return NextResponse.json(result)
  } catch (error: any) {
    console.error('[API] signals-refresh 执行失败:', error)
    return NextResponse.json(
      { success: false, error: error?.message || String(error) },
      { status: 500 }
    )
  }
}
