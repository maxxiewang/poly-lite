import { NextRequest, NextResponse } from 'next/server'
import { positionRepository } from '@/database/repositories/position-repository'
import { userProfileRepository } from '@/database/repositories/user-profile-repository'
import { getLeaderboardPnl } from '@/services/user-collector'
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

    // 补全 pnl 数据：筛选 sports_pnl 或 overall_pnl 为 null 的记录
    try {
      const needPnlPositions = positions.filter(
        p => p.sports_pnl == null || p.sports_pnl === 0 || p.overall_pnl == null || p.overall_pnl === 0
      )
      console.log(`[PNL补全] 总持仓: ${positions.length}, 需补全: ${needPnlPositions.length}`)
      if (needPnlPositions.length > 0) {
        console.log(`[PNL补全] 需补全的用户:`, needPnlPositions.map(p => ({
          trader_id: p.trader_id,
          sports_pnl: p.sports_pnl,
          overall_pnl: p.overall_pnl
        })))
        const pnlResults = await Promise.all(
          needPnlPositions.map(async p => {
            try {
              const pnl = await getLeaderboardPnl(p.trader_id)
              console.log(`[PNL补全] API返回 ${p.trader_id.slice(0, 10)}...: sports=${pnl.sports_pnl}, overall=${pnl.overall_pnl}`)
              return { trader_id: p.trader_id, ...pnl, success: true }
            } catch (err) {
              console.error(`[PNL补全] API失败 ${p.trader_id.slice(0, 10)}...:`, err)
              return { trader_id: p.trader_id, sports_pnl: 0, overall_pnl: 0, success: false }
            }
          })
        )
        // 存入数据库并补全 positions 列表
        const pnlMap = new Map<string, { sports_pnl: number; overall_pnl: number }>()
        for (const result of pnlResults) {
          if (result.success) {
            console.log(`[PNL补全] 存入DB ${result.trader_id.slice(0, 10)}...: sports=${result.sports_pnl}, overall=${result.overall_pnl}`)
            userProfileRepository.saveUserProfile({
              trader_id: result.trader_id,
              sports_pnl: result.sports_pnl,
              overall_pnl: result.overall_pnl
            })
            pnlMap.set(result.trader_id, { sports_pnl: result.sports_pnl, overall_pnl: result.overall_pnl })
          }
        }
        // 补全 positions 中的 pnl 字段
        for (const pos of positions) {
          const pnl = pnlMap.get(pos.trader_id)
          if (pnl) {
            console.log(`[PNL补全] 补全列表 ${pos.trader_id.slice(0, 10)}...: sports=${pnl.sports_pnl}, overall=${pnl.overall_pnl}`)
            pos.sports_pnl = pnl.sports_pnl
            pos.overall_pnl = pnl.overall_pnl
          }
        }
      }
    } catch (e) {
      console.error('补全 pnl 数据失败:', e)
    }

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
