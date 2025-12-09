import { NextRequest, NextResponse } from 'next/server'
import Database from 'better-sqlite3'
import path from 'path'

// market -> tags 映射（某些市场需要匹配多个 tag）
const MARKET_TAG_MAP: Record<string, string[]> = {
  MMA: ['MMA', 'UFC'],
  Soccer: ['Soccer', 'Football'],
}

// 获取用户历史 PnL 数据
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const traderId = params.id
  const { searchParams } = new URL(request.url)
  const market = searchParams.get('market') // 可选：按市场筛选

  try {
    const dbPath = path.join(process.cwd(), '..', 'poly_data.db')
    const db = new Database(dbPath, { readonly: true })

    // 构建查询条件
    let whereClause = 'WHERE trader_id = ?'
    const queryParams: any[] = [traderId]

    if (market && market !== 'all') {
      const tags = MARKET_TAG_MAP[market] || [market]
      const tagConditions = tags.map(() => 'tags LIKE ?').join(' OR ')
      whereClause += ` AND (${tagConditions})`
      tags.forEach(tag => queryParams.push(`%${tag}%`))
    }

    // 查询已结算持仓，按事件时间排序
    const positions = db.prepare(`
      SELECT 
        event_id,
        event_time,
        overall_gain_usd,
        invested_usd,
        tags,
        created_at
      FROM user_positions
      ${whereClause}
      AND (current_value IS NULL OR current_value <= 2)
      ORDER BY event_time ASC
    `).all(...queryParams) as any[]

    db.close()

    if (!positions.length) {
      return NextResponse.json({ data: [], summary: { totalPnl: 0, totalInvested: 0 } })
    }

    // 按日期聚合并计算累计盈亏
    const dailyPnL: Record<string, { pnl: number, invested: number }> = {}

    for (const pos of positions) {
      // 使用 event_time 或 created_at 作为日期
      const dateStr = (pos.event_time || pos.created_at || '').split('T')[0]
      if (!dateStr) continue

      if (!dailyPnL[dateStr]) {
        dailyPnL[dateStr] = { pnl: 0, invested: 0 }
      }
      dailyPnL[dateStr].pnl += pos.overall_gain_usd || 0
      dailyPnL[dateStr].invested += pos.invested_usd || 0
    }

    // 转换为数组并计算累计值
    const sortedDates = Object.keys(dailyPnL).sort()
    let cumulativePnl = 0
    const data = sortedDates.map(date => {
      cumulativePnl += dailyPnL[date].pnl
      return {
        date,
        pnl: Math.round(dailyPnL[date].pnl * 100) / 100,
        cumulativePnl: Math.round(cumulativePnl * 100) / 100
      }
    })

    // 计算汇总
    const totalPnl = positions.reduce((sum, p) => sum + (p.overall_gain_usd || 0), 0)
    const totalInvested = positions.reduce((sum, p) => sum + (p.invested_usd || 0), 0)

    return NextResponse.json({
      data,
      summary: {
        totalPnl: Math.round(totalPnl * 100) / 100,
        totalInvested: Math.round(totalInvested * 100) / 100,
        roi: totalInvested > 0 ? Math.round((totalPnl / totalInvested) * 10000) / 100 : 0,
        positionsCount: positions.length
      }
    })

  } catch (error) {
    console.error('获取 PnL 历史失败:', error)
    return NextResponse.json({ error: '获取数据失败' }, { status: 500 })
  }
}
