import { NextRequest, NextResponse } from 'next/server'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'
import { collectAndCalculateSmartScore } from '@/services/user-collector'
import { runProfileRefreshByMarket } from '@/scripts/profile-refresh'

/**
 * POST /api/profiles/refresh
 * 批量刷新"有效玩家"及以上用户的持仓数据并重算 Smart Score（不走缓存）
 * 
 * 查询参数:
 * - market: 可选，指定市场（如 'NFL', 'NBA'），不传则刷新所有市场
 */
export async function POST(request: NextRequest) {
  const startTime = Date.now()
  console.log(`[Refresh] ========== 开始执行 ==========`)
  try {
    const searchParams = request.nextUrl.searchParams
    const market = searchParams.get('market') || undefined
    
    // 使用 runProfileRefreshByMarket 函数
    const result = await runProfileRefreshByMarket(market)
    
    return NextResponse.json({
      message: market ? `批量刷新完成 (${market})` : '批量刷新完成',
      total: result.total,
      success: result.success,
      failed: result.failed,
      duration_ms: result.duration_ms,
      market: result.market,
      errors: result.errors?.slice(0, 10)
    })
  } catch (error: any) {
    const totalDuration = Date.now() - startTime
    console.error(`[Refresh] ========== 异常 ==========`)
    console.error(`[Refresh] 错误类型: ${error?.name}`)
    console.error(`[Refresh] 错误信息: ${error?.message}`)
    console.error(`[Refresh] 错误堆栈:`, error?.stack)
    console.error(`[Refresh] 耗时: ${totalDuration}ms`)
    return NextResponse.json(
      { error: '刷新失败', details: error?.message || String(error), duration_ms: totalDuration },
      { status: 500 }
    )
  }
}
