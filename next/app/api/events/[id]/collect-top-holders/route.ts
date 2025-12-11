import { NextRequest, NextResponse } from 'next/server'
import { positionRepository } from '@/database/repositories/position-repository'
import { collectAndCalculateSmartScore, isProfileCacheValid, getCachedProfileInfo } from '@/services/user-collector'
import { checkpoint } from '@/database/db'

/**
 * POST /api/events/[id]/collect-top-holders
 * 采集 TOP 持仓者的用户画像（走缓存，48小时内有效）
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const eventId = params.id
    const searchParams = request.nextUrl.searchParams
    const limit = parseInt(searchParams.get('limit') || '20')

    console.log(`[TopHolders] event=${eventId} limit=${limit}`)

    // 1. 获取 TOP 交易员列表
    const topTraders = positionRepository.getTopTraders(eventId, limit)
    if (topTraders.length === 0) {
      return NextResponse.json({
        message: '未找到持仓数据，请先同步持仓',
        collected: 0,
        traders: []
      })
    }
    console.log(`[TopHolders] found ${topTraders.length} traders`)

    // 2. 采集每个交易员的画像
    const results = []
    let successCount = 0
    let failCount = 0

    for (let i = 0; i < topTraders.length; i++) {
      const traderId = topTraders[i]
      console.log(`\n[${i + 1}/${topTraders.length}] 采集交易员: ${traderId.substring(0, 10)}...`)

      try {
        // 2.1 检查缓存（48小时内有效）
        const cache = isProfileCacheValid(traderId)
        if (cache.valid) {
          console.log(`  [cache] hit, ${cache.remainingHours}h left`)
          successCount++
          const cachedInfo = getCachedProfileInfo(traderId)
          results.push({ ...cachedInfo, cache_remaining_hours: cache.remainingHours })
          continue
        }
        // 2.2 采集并计算 Smart Score
        const result = await collectAndCalculateSmartScore(traderId)
        if (result.status === 'success') {
          console.log(`  [OK] ${result.top_market}(${result.smart_score}) ${result.smart_level}`)
          successCount++
        } else if (result.status === 'skipped') {
          console.log(`  [SKIP] ${result.message}`)
          successCount++
        } else {
          console.log(`  [ERR] ${result.message}`)
          failCount++
        }
        results.push(result)
      } catch (error) {
        console.error(`  [ERR] collect failed:`, error)
        failCount++
        results.push({ trader_id: traderId, status: 'failed', message: String(error) })
      }
    }

    console.log(`[TopHolders] done: success=${successCount} fail=${failCount}`)

    // 强制 checkpoint
    checkpoint()

    return NextResponse.json({
      message: `采集完成: 成功 ${successCount}/${topTraders.length}`,
      success_count: successCount,
      fail_count: failCount,
      results
    })
  } catch (error) {
    console.error('采集 TOP 持仓者失败:', error)
    return NextResponse.json(
      { error: '采集失败', details: String(error) },
      { status: 500 }
    )
  }
}
