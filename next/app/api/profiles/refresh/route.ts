import { NextRequest, NextResponse } from 'next/server'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'
import { collectAndCalculateSmartScore } from '@/services/user-collector'

/**
 * POST /api/profiles/refresh
 * 批量刷新"有效玩家"及以上用户的持仓数据并重算 Smart Score（不走缓存）
 */
export async function POST(request: NextRequest) {
  const startTime = Date.now()
  console.log(`[Refresh] ========== 开始执行 ==========`)
  try {
    // 1. 获取 SKILLED 及以上的用户（去重）
    console.log(`[Refresh] 查询 minScore>=65 的用户...`)
    const profiles = userSportsProfileRepository.getAllSportsProfiles({
      minScore: 65
    })
    const traderIds = Array.from(new Set(profiles.map(p => p.trader_id)))
    console.log(`[Refresh] 待刷新用户数: ${traderIds.length}`)
    if (traderIds.length === 0) {
      return NextResponse.json({ message: '没有需要刷新的用户', refreshed: 0 })
    }
    // 2. 逐个采集（不走缓存）
    let successCount = 0
    let failCount = 0
    const errors: { trader_id: string; error: string }[] = []
    for (let i = 0; i < traderIds.length; i++) {
      const traderId = traderIds[i]
      const progress = `[${i + 1}/${traderIds.length}]`
      const userStartTime = Date.now()
      try {
        const result = await collectAndCalculateSmartScore(traderId)
        const userDuration = Date.now() - userStartTime
        if (result.status === 'success' || result.status === 'skipped') {
          successCount++
          console.log(`${progress} ✓ ${traderId.slice(0, 10)}... ${result.status} (${userDuration}ms)`)
        } else {
          failCount++
          errors.push({ trader_id: traderId, error: result.message || 'failed' })
          console.log(`${progress} ✗ ${traderId.slice(0, 10)}... ${result.message || 'failed'} (${userDuration}ms)`)
        }
      } catch (err: any) {
        const userDuration = Date.now() - userStartTime
        const errMsg = err?.message || String(err)
        console.log(`${progress} ✗ ${traderId.slice(0, 10)}... ERROR: ${errMsg} (${userDuration}ms)`)
        errors.push({ trader_id: traderId, error: errMsg })
        failCount++
      }
    }
    const totalDuration = Date.now() - startTime
    console.log(`[Refresh] ========== 完成 ==========`)
    console.log(`[Refresh] 成功: ${successCount}, 失败: ${failCount}, 总耗时: ${totalDuration}ms`)
    if (errors.length > 0) {
      console.log(`[Refresh] 失败详情:`, errors.slice(0, 5))
    }
    return NextResponse.json({
      message: '批量刷新完成',
      total: traderIds.length,
      success: successCount,
      failed: failCount,
      duration_ms: totalDuration,
      errors: errors.slice(0, 10) // 只返回前10个错误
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
