import { NextRequest, NextResponse } from 'next/server'
import getDatabase from '@/database/db'
import { identifyMarket } from '@/config/markets'
import { utcToBeijing } from '@/utils/formatters'

export const dynamic = 'force-dynamic'

// 计算中位数
function median(arr: number[]): number {
  if (arr.length === 0) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * GET /api/signals
 * 获取高分用户（score > 50）的活跃持仓
 */
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const minScore = parseFloat(searchParams.get('minScore') || '50')
    const market = searchParams.get('market') || undefined

    const db = getDatabase()

    // 构建查询：获取高分用户的活跃持仓
    // 活跃持仓：current_value > 0 且 event_time >= 今天（北京时间）
    const now = new Date()
    const beijing = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
    const today = `${beijing.getFullYear()}-${String(beijing.getMonth() + 1).padStart(2, '0')}-${String(beijing.getDate()).padStart(2, '0')}`

    // 优先级：event_info.end_date > events.enddate > user_positions.event_time
    let query = `
      SELECT 
        up.trader_id,
        up.event_id,
        up.event_title,
        up.question,
        up.tags,
        up.current_value,
        up.invested_usd,
        up.unrealized_gain_usd,
        COALESCE(ei.end_date, e.enddate, up.event_time) as event_time,
        usp.trader_name,
        usp.smart_score,
        usp.smart_level,
        usp.smart_label,
        usp.market
      FROM user_positions up
      INNER JOIN user_sports_profiles usp ON up.trader_id = usp.trader_id
      LEFT JOIN events e ON up.event_id = e.event_id
      LEFT JOIN event_info ei ON up.event_id = ei.event_id
      WHERE usp.smart_score >= ?
        AND up.current_value > 10
        AND up.invested_usd >= 100
        AND date(COALESCE(ei.end_date, e.enddate, up.event_time)) >= ?
        AND (up.tags LIKE '%Sports%' OR up.tags LIKE '%Games%')
    `
    const params: (string | number)[] = [minScore, today]

    // 市场筛选
    if (market) {
      query += ` AND up.tags LIKE ?`
      params.push(`%${market}%`)
    }

    // 按比赛时间排序，最近的比赛优先
    // 统一时间格式：去掉 T 和 Z，确保字符串排序正确
    query += ` ORDER BY REPLACE(REPLACE(COALESCE(ei.end_date, e.enddate, up.event_time), 'T', ' '), 'Z', '') ASC, usp.smart_score DESC`

    const stmt = db.prepare(query)
    const positions = stmt.all(...params) as any[]

    // 收集所有 (trader_id, market) 组合，用于批量查历史
    const traderMarketPairs = new Set<string>()
    for (const pos of positions) {
      const posMarket = identifyMarket(pos.tags)
      traderMarketPairs.add(`${pos.trader_id}|${posMarket}`)
    }

    // 批量查询历史持仓，按用户和市场分组
    // key: "trader_id|market", value: invested_usd[]
    const historyMap = new Map<string, number[]>()

    if (traderMarketPairs.size > 0) {
      const traderIds = Array.from(new Set(positions.map(p => p.trader_id)))
      const historyQuery = db.prepare(`
        SELECT trader_id, tags, invested_usd
        FROM user_positions
        WHERE trader_id IN (${traderIds.map(() => '?').join(',')})
          AND invested_usd > 0
        ORDER BY created_at DESC
      `)
      const historyRows = historyQuery.all(...traderIds) as any[]

      // 按 trader_id + market 分组，每组取最近50单
      const tempMap = new Map<string, number[]>()
      for (const row of historyRows) {
        const rowMarket = identifyMarket(row.tags)
        const key = `${row.trader_id}|${rowMarket}`
        if (!tempMap.has(key)) tempMap.set(key, [])
        const arr = tempMap.get(key)!
        if (arr.length < 50) arr.push(row.invested_usd)
      }
      tempMap.forEach((v, k) => historyMap.set(k, v))
    }

    // 按比赛分组，并计算 confidence_ratio
    const groupedByEvent = new Map<string, any>()
    for (const pos of positions) {
      const posMarket = identifyMarket(pos.tags)
      const historyKey = `${pos.trader_id}|${posMarket}`
      const history = historyMap.get(historyKey) || []

      // 计算 confidence_ratio
      let confidenceRatio: number | null = null
      if (history.length >= 10) {
        const med = median(history)
        confidenceRatio = med > 0 ? pos.invested_usd / med : null
      }

      const key = pos.event_id
      if (!groupedByEvent.has(key)) {
        groupedByEvent.set(key, {
          event_id: pos.event_id,
          event_title: pos.event_title,
          event_time: utcToBeijing(pos.event_time),  // UTC → 北京时间
          tags: pos.tags,
          positions: []
        })
      }
      groupedByEvent.get(key).positions.push({
        trader_id: pos.trader_id,
        trader_name: pos.trader_name,
        smart_score: pos.smart_score,
        smart_level: pos.smart_level,
        smart_label: pos.smart_label,
        market: pos.market,
        question: pos.question,
        current_value: pos.current_value,
        invested_usd: pos.invested_usd,
        unrealized_gain_usd: pos.unrealized_gain_usd,
        confidence_ratio: confidenceRatio
      })
    }

    const signals = Array.from(groupedByEvent.values())

    return NextResponse.json({
      total: signals.length,
      signals
    })
  } catch (error) {
    console.error('获取信号失败:', error)
    return NextResponse.json(
      { error: '获取失败', details: String(error) },
      { status: 500 }
    )
  }
}
