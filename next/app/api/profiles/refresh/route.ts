import { NextRequest, NextResponse } from 'next/server'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'
import { collectAndCalculateSmartScore } from '@/services/user-collector'

/**
 * POST /api/profiles/refresh
 * 批量刷新"有效玩家"及以上用户的持仓数据并重算 Smart Score（不走缓存）
 */
export async function POST(request: NextRequest) {
  try {
    // 1. 获取 SKILLED 及以上的用户（去重）
    const profiles = userSportsProfileRepository.getAllSportsProfiles({
      minScore: 65
    })
    const traderIds = Array.from(new Set(profiles.map(p => p.trader_id)))
    console.log(`[Refresh] start: ${traderIds.length} users`)
    if (traderIds.length === 0) {
      return NextResponse.json({ message: '没有需要刷新的用户', refreshed: 0 })
    }
    // 2. 逐个采集（不走缓存）
    let successCount = 0
    let failCount = 0
    const results: { trader_id: string; status: string; message?: string }[] = []
    for (let i = 0; i < traderIds.length; i++) {
      const traderId = traderIds[i]
      const progress = `[${i + 1}/${traderIds.length}]`
      try {
        const result = await collectAndCalculateSmartScore(traderId)
        results.push({ trader_id: traderId, status: result.status, message: result.message })
        if (result.status === 'success' || result.status === 'skipped') {
          successCount++
          console.log(`${progress} [OK] ${traderId.slice(0, 10)}... ${result.status}`)
        } else {
          failCount++
          console.log(`${progress} [WARN] ${traderId.slice(0, 10)}... ${result.message || 'failed'}`)
        }
      } catch (err) {
        console.log(`${progress} [ERR] ${traderId.slice(0, 10)}... ${(err as Error).message}`)
        results.push({ trader_id: traderId, status: 'error', message: String(err) })
        failCount++
      }
    }
    console.log(`[Refresh] done: success=${successCount} fail=${failCount}`)
    return NextResponse.json({
      message: '批量刷新完成',
      total: traderIds.length,
      success: successCount,
      failed: failCount,
      results
    })
  } catch (error) {
    console.error('批量刷新失败:', error)
    return NextResponse.json(
      { error: '刷新失败', details: String(error) },
      { status: 500 }
    )
  }
}
