import { NextRequest, NextResponse } from 'next/server'
import { smartMoneyService } from '@/services/smart-money-service'
import { positionRepository } from '@/database/repositories/position-repository'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'

/**
 * GET /api/smart-money/[eventId]
 * 获取某个比赛的聪明钱持仓详情
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { eventId: string } }
) {
  try {
    const eventId = params.eventId

    if (!eventId) {
      return NextResponse.json(
        { success: false, error: '缺少 eventId 参数' },
        { status: 400 }
      )
    }

    const positions = smartMoneyService.getEventSmartMoneyDetails(eventId)

    // 计算 confidence_ratio
    const market = positions.length > 0 ? positions[0].market_type : null
    
    // 获取 median 和 remark（与监控页一致，使用预计算的 median_invested）
    const medianMap = new Map<string, number>()
    const remarkMap = new Map<string, string>()
    if (market) {
      const uniqueTraderIds = Array.from(new Set(positions.map(p => p.trader_id)))
      for (const traderId of uniqueTraderIds) {
        const profile = userSportsProfileRepository.getSportsProfile(traderId, market)
        if (profile?.median_invested && profile.median_invested > 0) {
          medianMap.set(traderId, profile.median_invested)
        }
        if (profile?.remark) {
          remarkMap.set(traderId, profile.remark)
        }
      }
    }
    
    // 计算 confidence_ratio（与监控页一致的逻辑）
    const ratioMap = new Map<string, number | null>()
    for (const pos of positions) {
      const median = medianMap.get(pos.trader_id)
      // 通过 size_history 判断仓位变化
      // 10%以内用 initial_value；超过10%但 current_value>=10 用 current_value；否则用 initial_value 保底
      let effectiveValue = pos.initial_value || 0
      if (pos.size_history && pos.size_history.includes(';')) {
        const sizes = pos.size_history.split(';').map(Number).filter(s => !isNaN(s))
        if (sizes.length >= 2) {
          const initialSize = sizes[0]
          const currentSize = sizes[sizes.length - 1]
          if (initialSize > 0) {
            const changeRatio = Math.abs(currentSize - initialSize) / initialSize
            // 仓位变化超过 10% 且未归零，用 current_value；否则用 initial_value 保底
            if (changeRatio > 0.1 && (pos.current_value || 0) >= 10) {
              effectiveValue = pos.current_value || 0
            }
          }
        }
      }
      const confidenceRatio = median && median > 0 && effectiveValue > 0 ? effectiveValue / median : null
      ratioMap.set(pos.trader_id, confidenceRatio ? Math.round(confidenceRatio * 10) / 10 : null)
    }

    // 计算汇总信息
    const traderIds = new Set(positions.map(p => p.trader_id))
    const totalValue = positions.reduce((sum, p) => sum + (p.current_value || 0), 0)
    const totalSize = positions.reduce((sum, p) => sum + (p.size || 0), 0)

    // 按 outcome 分组统计
    const outcomeStats: Record<string, { count: number; value: number; size: number }> = {}
    for (const pos of positions) {
      const outcome = pos.outcome || 'Unknown'
      if (!outcomeStats[outcome]) {
        outcomeStats[outcome] = { count: 0, value: 0, size: 0 }
      }
      outcomeStats[outcome].count++
      outcomeStats[outcome].value += pos.current_value || 0
      outcomeStats[outcome].size += pos.size || 0
    }

    return NextResponse.json({
      success: true,
      eventId,
      summary: {
        smartCount: traderIds.size,
        totalValue: Math.round(totalValue * 100) / 100,
        totalSize: Math.round(totalSize * 100) / 100,
        outcomeStats
      },
      positions: positions.map(p => ({
        ...p,
        current_size: p.size || 0,
        current_value: Math.round((p.current_value || 0) * 100) / 100,
        initial_value: Math.round((p.initial_value || 0) * 100) / 100,
        cash_pnl: Math.round((p.cash_pnl || 0) * 100) / 100,
        confidence_ratio: ratioMap.get(p.trader_id) ?? null,
        remark: remarkMap.get(p.trader_id) || null
      }))
    })
  } catch (error) {
    console.error('[API] 获取聪明钱详情失败:', error)
    return NextResponse.json(
      { success: false, error: '获取聪明钱详情失败', details: String(error) },
      { status: 500 }
    )
  }
}
