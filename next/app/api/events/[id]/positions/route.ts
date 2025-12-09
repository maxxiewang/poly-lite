import { NextRequest, NextResponse } from 'next/server'
import { positionRepository } from '@/database/repositories/position-repository'
import getDatabase from '@/database/db'
import { identifyMarket } from '@/config/markets'

// 计算中位数
function median(arr: number[]): number {
  if (arr.length === 0) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * GET /api/events/[id]/positions
 * 获取比赛的持仓信息
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const eventId = params.id
    const searchParams = request.nextUrl.searchParams

    const orderBy = searchParams.get('order_by') || 'current_value'
    const limit = parseInt(searchParams.get('limit') || '100')

    // 查询持仓列表
    const positions = positionRepository.getEventPositions(eventId, orderBy, limit)

    // 查询统计信息
    const stats = positionRepository.getEventPositionsStats(eventId)

    // 获取比赛市场
    const db = getDatabase()
    let eventMarket: string | null = null
    const eventsStmt = db.prepare('SELECT tags FROM events WHERE event_id = ?')
    const eventsInfo = eventsStmt.get(eventId) as { tags?: string } | undefined
    if (eventsInfo?.tags) {
      eventMarket = identifyMarket(eventsInfo.tags)
    }

    // 计算 confidence_ratio
    if (eventMarket && positions.length > 0) {
      const traderIds = Array.from(new Set(positions.map(p => p.trader_id)))

      // 批量查询用户在该市场的历史持仓
      const historyQuery = db.prepare(`
        SELECT trader_id, invested_usd
        FROM user_positions
        WHERE trader_id IN (${traderIds.map(() => '?').join(',')})
          AND tags LIKE ?
          AND invested_usd > 0
        ORDER BY created_at DESC
      `)
      const historyRows = historyQuery.all(...traderIds, `%${eventMarket}%`) as any[]

      // 按用户分组，每人取最近50单
      const historyMap = new Map<string, number[]>()
      for (const row of historyRows) {
        if (!historyMap.has(row.trader_id)) historyMap.set(row.trader_id, [])
        const arr = historyMap.get(row.trader_id)!
        if (arr.length < 50) arr.push(row.invested_usd)
      }

      // 为每条持仓计算 confidence_ratio
      for (const pos of positions) {
        const history = historyMap.get(pos.trader_id) || []
        if (history.length >= 10) {
          const med = median(history)
            ; (pos as any).confidence_ratio = med > 0 ? pos.invested_usd / med : null
        } else {
          ; (pos as any).confidence_ratio = null
        }
      }
    }

    return NextResponse.json({
      positions,
      stats,
      total: positions.length
    })
  } catch (error) {
    console.error('获取持仓信息失败:', error)
    return NextResponse.json(
      { error: '获取持仓信息失败', details: String(error) },
      { status: 500 }
    )
  }
}
