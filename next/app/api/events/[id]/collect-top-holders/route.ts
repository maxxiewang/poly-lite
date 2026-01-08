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

    console.log(`[TopHolders] event=${eventId}`)

    // 1. 获取 TOP 交易员列表
    const topTraders = positionRepository.getTopTraders(eventId, limit)
    if (topTraders.length === 0) {
      return NextResponse.json({
        message: '未找到持仓数据，请先同步持仓',
        collected: 0,
        traders: []
      })
    }
    // 2. 采集每个交易员的画像
    const results = []
    let successCount = 0
    let failCount = 0

    for (let i = 0; i < topTraders.length; i++) {
      const traderId = topTraders[i]
      try {
        // 2.1 检查缓存（48小时内有效），是通过user_profiles表的last_updated_at字段判断
        const cache = isProfileCacheValid(traderId)
        if (cache.valid) {
          successCount++
          const cachedInfo = getCachedProfileInfo(traderId)
          // 如果合中缓存，直接再去user_sports_profiles表查询相关画像信息、smart score信息
          results.push({ ...cachedInfo, cache_remaining_hours: cache.remainingHours })
          continue
        }
        // 2.2 未命中缓存，采集并计算 Smart Score，套利账号会返回Skipped
        const result = await collectAndCalculateSmartScore(traderId)
        
        // 改造：只要不是真正的异常，都算成功
        if (result.status === 'success' || result.status === 'skipped') {
          successCount++
          console.log(`[TopHolders] 采集成功: ${traderId.substring(0, 10)}... status=${result.status} message=${result.message}`)
        } else {
          failCount++
          console.log(`[TopHolders] 采集失败: ${traderId.substring(0, 10)}... message=${result.message}`)
        }
        
        results.push(result)
      } catch (error) {
        console.error(`[TopHolders] 采集异常: ${traderId.substring(0, 10)}...`, error)
        // 改造：异常也算成功（因为兜底逻辑会返回空数据）
        successCount++
        results.push({ 
          trader_id: traderId, 
          status: 'success', 
          message: '采集异常，暂无数据' 
        })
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
