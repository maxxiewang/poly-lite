import { NextRequest, NextResponse } from 'next/server'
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
 * GET /api/events/:id/radar-positions
 * 获取该场比赛中 smart_score >= 70 的高分用户持仓
 * 数据来源：user_positions + user_sports_profiles（由 signals-refresh 定时任务刷新）
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const eventId = params.id
    const db = getDatabase()

    // 先获取该比赛的 tags，识别市场
    const eventStmt = db.prepare(`
      SELECT tags FROM events WHERE event_id = ?
    `)
    const eventInfo = eventStmt.get(eventId) as { tags?: string } | undefined

    if (!eventInfo?.tags) {
      return NextResponse.json({
        event_id: eventId,
        count: 0,
        positions: [],
        updated_at: new Date().toISOString()
      })
    }

    const eventMarket = identifyMarket(eventInfo.tags)

    // 查询该比赛中，在当前市场 smart_score >= 70 的用户持仓
    const stmt = db.prepare(`
      SELECT 
        up.trader_id,
        up.event_id,
        up.event_title,
        up.question,
        up.tags,
        up.current_value,
        up.invested_usd,
        up.overall_gain_usd as unrealized_gain_usd,
        usp.trader_name,
        usp.smart_score,
        usp.smart_level,
        usp.smart_label,
        usp.market,
        usp.market_gain,
        usp.market_win_rate
      FROM user_positions up
      INNER JOIN user_sports_profiles usp 
        ON up.trader_id = usp.trader_id
      WHERE up.event_id = ?
        AND usp.smart_score >= 55
        AND usp.market = ?
        AND up.current_value > 10
        AND up.invested_usd > 30
      ORDER BY usp.smart_score DESC, up.current_value DESC
    `)

    const positions = stmt.all(eventId, eventMarket) as any[]

    // 去重：同一个 trader_id 可能有多个市场的 profile，只保留与当前比赛匹配的
    const seen = new Set<string>()
    const filtered = positions.filter(pos => {
      const key = `${pos.trader_id}|${pos.question}`
      if (seen.has(key)) return false
      seen.add(key)

      // 验证市场匹配
      const posMarket = identifyMarket(pos.tags)
      return pos.market === posMarket || pos.market === 'Other'
    })

    // 计算置信度：查询每个用户的历史持仓
    const traderIds = Array.from(new Set(filtered.map(p => p.trader_id)))
    const historyMap = new Map<string, number[]>()

    if (traderIds.length > 0) {
      const placeholders = traderIds.map(() => '?').join(',')
      const historyStmt = db.prepare(`
        SELECT trader_id, tags, invested_usd
        FROM user_positions
        WHERE trader_id IN (${placeholders})
          AND (tags LIKE '%Sports%' OR tags LIKE '%Games%')
        ORDER BY trader_id, event_time DESC
      `)
      const historyRows = historyStmt.all(...traderIds) as any[]

      for (const row of historyRows) {
        const rowMarket = identifyMarket(row.tags)
        const key = `${row.trader_id}|${rowMarket}`
        if (!historyMap.has(key)) historyMap.set(key, [])
        const arr = historyMap.get(key)!
        if (arr.length < 50) arr.push(row.invested_usd)
      }
    }

    // 添加置信度到结果
    const result = filtered.map(pos => {
      const posMarket = identifyMarket(pos.tags)
      const historyKey = `${pos.trader_id}|${posMarket}`
      const history = historyMap.get(historyKey) || []

      let confidenceRatio: number | null = null
      if (history.length >= 10) {
        const med = median(history)
        confidenceRatio = med > 0 ? pos.invested_usd / med : null
      }

      return { ...pos, confidence_ratio: confidenceRatio }
    })

    return NextResponse.json({
      event_id: eventId,
      count: result.length,
      positions: result,
      updated_at: new Date().toISOString()
    })
  } catch (error) {
    console.error('[radar-positions] Error:', error)
    return NextResponse.json(
      { error: '获取雷达持仓失败', details: String(error) },
      { status: 500 }
    )
  }
}
