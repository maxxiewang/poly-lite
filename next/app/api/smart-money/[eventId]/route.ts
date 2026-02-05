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
    const ratioMap = market
      ? positionRepository.calculateSmartMoneyConfidenceRatios(positions, market)
      : new Map()

    // 获取所有 trader 的 remark（根据 market）
    const remarkMap = new Map<string, string>()
    if (market) {
      const uniqueTraderIds = Array.from(new Set(positions.map(p => p.trader_id)))
      for (const traderId of uniqueTraderIds) {
        const profile = userSportsProfileRepository.getSportsProfile(traderId, market)
        if (profile?.remark) {
          remarkMap.set(traderId, profile.remark)
        }
      }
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
