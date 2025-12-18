import { NextRequest, NextResponse } from 'next/server'
import { positionRepository } from '@/database/repositories/position-repository'
import getDatabase from '@/database/db'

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

    // 获取比赛 tags
    const db = getDatabase()
    const eventsStmt = db.prepare('SELECT tags FROM events WHERE event_id = ?')
    const eventsInfo = eventsStmt.get(eventId) as { tags?: string } | undefined

    // 计算 confidence_ratio（复用 repository 方法）
    if (eventsInfo?.tags && positions.length > 0) {
      const ratioMap = positionRepository.calculateConfidenceRatios(positions, eventsInfo.tags)
      for (const pos of positions) {
        ; (pos as any).confidence_ratio = ratioMap.get(pos.trader_id) ?? null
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
