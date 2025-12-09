import { NextRequest, NextResponse } from 'next/server'
import { polymarketAnalytics } from '@/services/polymarket-analytics'
import { positionRepository } from '@/database/repositories/position-repository'
import { eventRepository } from '@/database/repositories/event-repository'

/**
 * POST /api/events/[id]/sync-positions
 * 同步比赛的持仓数据
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const eventId = params.id
    const searchParams = request.nextUrl.searchParams
    const forceRefresh = searchParams.get('force_refresh') === 'true'
    
    console.log(`📡 同步比赛 ${eventId} 的持仓数据...`)
    
    // 1. 从外部 API 获取持仓数据
    const positions = await polymarketAnalytics.getEventPositions(eventId)
    
    console.log(`📥 外部 API 返回 ${positions?.length || 0} 条持仓`)
    if (positions && positions.length > 0) {
      console.log('📝 第一条数据示例:', JSON.stringify(positions[0], null, 2))
    }
    
    if (!positions || positions.length === 0) {
      return NextResponse.json({
        message: '未获取到持仓数据',
        fetched: 0,
        saved: 0
      })
    }
    
    // 2. 按 current_value 排序，只保留 TOP 30
    console.log(`🔝 筛选 TOP 30 持仓（按 current_value 排序）...`)
    const sortedPositions = positions
      .sort((a, b) => (b.current_value || 0) - (a.current_value || 0))
      .slice(0, 30)
    
    console.log(`  ├─ 原始数据: ${positions.length} 条`)
    console.log(`  └─ 保留 TOP: ${sortedPositions.length} 条`)
    
    // 3. 先删除该事件的旧数据（每次都重新保存 TOP 30）
    console.log(`🗑️ 删除旧持仓数据...`)
    positionRepository.deleteEventPositions(eventId)
    
    // 4. 保存 TOP 30 到数据库
    console.log(`💾 保存 TOP ${sortedPositions.length} 条持仓数据...`)
    const savedCount = positionRepository.batchCreateOrUpdatePositions(
      sortedPositions.map(pos => ({
        event_id: eventId,
        trader_id: pos.trader_id || '',
        trader_name: pos.trader_name || '',
        trader_tags: pos.trader_tags || '',
        question: pos.question || '',
        current_shares: pos.current_shares || 0,
        current_value: pos.current_value || 0,
        invested_usd: pos.invested_usd || 0,
        unrealized_gain_usd: pos.unrealized_gain_usd || 0,
        realized_gain_usd: pos.realized_gain_usd || 0,
        overall_gain_usd: pos.overall_gain_usd || 0
      }))
    )
    
    // 5. 更新事件的同步时间
    eventRepository.updateSyncTime(eventId)
    
    return NextResponse.json({
      message: `成功同步 ${savedCount} 条持仓数据`,
      fetched: positions.length,
      saved: savedCount
    })
  } catch (error) {
    console.error('同步持仓失败:', error)
    return NextResponse.json(
      { error: '同步持仓失败', details: String(error) },
      { status: 500 }
    )
  }
}
