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

    console.log(`📊 采集比赛 ${eventId} 的 TOP ${limit} 持仓者用户画像...`)

    // 1. 获取 TOP 交易员列表
    const topTraders = positionRepository.getTopTraders(eventId, limit)
    if (topTraders.length === 0) {
      return NextResponse.json({
        message: '未找到持仓数据，请先同步持仓',
        collected: 0,
        traders: []
      })
    }
    console.log(`✅ 找到 ${topTraders.length} 个 TOP 交易员，开始采集画像...`)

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
          console.log(`  └─ ✅ 使用缓存数据 (剩余 ${cache.remainingHours}h 有效期)`)
          successCount++
          const cachedInfo = getCachedProfileInfo(traderId)
          results.push({ ...cachedInfo, cache_remaining_hours: cache.remainingHours })
          continue
        }
        // 2.2 采集并计算 Smart Score
        const result = await collectAndCalculateSmartScore(traderId)
        if (result.status === 'success') {
          console.log(`  └─ ✅ 最佳市场 ${result.top_market}: Smart Score ${result.smart_score} (${result.smart_level})`)
          successCount++
        } else if (result.status === 'skipped') {
          console.log(`  └─ ⚠️ ${result.message}`)
          successCount++
        } else {
          console.log(`  └─ ❌ ${result.message}`)
          failCount++
        }
        results.push(result)
      } catch (error) {
        console.error(`  └─ ❌ 采集失败:`, error)
        failCount++
        results.push({ trader_id: traderId, status: 'failed', message: String(error) })
      }
    }

    console.log(`\n📊 采集完成: 成功 ${successCount}，失败 ${failCount}`)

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
