import getDatabase from '../db'
import { identifyMarket } from '@/config/markets'

export interface EventPosition {
  id?: number
  event_id: string
  trader_id: string
  trader_name?: string
  trader_tags?: string
  question?: string
  current_shares: number
  current_value: number
  invested_usd: number
  unrealized_gain_usd: number
  realized_gain_usd: number
  overall_gain_usd: number
  created_at?: string
  updated_at?: string
  // Smart Score 字段（仅 Soccer 事件有值）
  smart_score?: number
  smart_level?: string
  smart_label?: string
  // 套利标识
  arbitrage_level?: string
  arbitrage_score?: number
  // 套利检测字段
  arbitrage_intensity?: number
  arbitrage_description?: string
  // Leaderboard PNL 字段
  sports_pnl?: number
  overall_pnl?: number
  // 钱包信息字段
  wallet_created_at?: string | null
  closed_positions_count?: number
}

export class PositionRepository {
  /**
   * 获取事件的持仓列表
   */
  getEventPositions(eventId: string, orderBy: string = 'invested_usd', limit: number = 100): EventPosition[] {
    const db = getDatabase()

    // 验证 orderBy 字段（防止 SQL 注入）
    const validOrderFields = ['invested_usd', 'current_value', 'overall_gain_usd', 'unrealized_gain_usd', 'current_shares']
    const orderField = validOrderFields.includes(orderBy) ? orderBy : 'invested_usd'

    // 获取 event 的 tags，识别市场（优先从 events 表读取） 
    let eventTags: string | undefined

    // 先尝试从 events 表获取
    const eventsStmt = db.prepare('SELECT tags FROM events WHERE event_id = ?')
    const eventsInfo = eventsStmt.get(eventId) as { tags?: string } | undefined
    eventTags = eventsInfo?.tags

    // 如果 events 表没有，再从 event_info 表获取
    if (!eventTags) {
      const eventInfoStmt = db.prepare('SELECT tags FROM event_info WHERE event_id = ?')
      const eventInfo = eventInfoStmt.get(eventId) as { tags?: string } | undefined
      eventTags = eventInfo?.tags
    }

    const market = eventTags ? identifyMarket(eventTags) : null
    const validMarket = market && market !== 'Other' ? market : null

    // 如果识别到市场，关联查询该市场的 Smart Score
    const query = validMarket ? `
      SELECT 
        ep.id, ep.event_id, ep.trader_id, ep.trader_name, ep.trader_tags, ep.question,
        ep.current_shares, ep.current_value, ep.invested_usd, 
        ep.unrealized_gain_usd, ep.realized_gain_usd, ep.overall_gain_usd,
        ep.created_at, ep.updated_at,
        ep.arbitrage_intensity, ep.arbitrage_description,
        usp.smart_score, usp.smart_level, usp.smart_label,
        up.arbitrage_level, up.arbitrage_score, up.sports_pnl, up.overall_pnl,
        up.wallet_created_at, up.closed_positions_count
      FROM event_positions ep
      LEFT JOIN user_sports_profiles usp 
        ON ep.trader_id = usp.trader_id AND usp.market = ?
      LEFT JOIN user_profiles up
        ON ep.trader_id = up.trader_id
      WHERE ep.event_id = ?
      ORDER BY ep.${orderField} DESC
      LIMIT ?
    ` : `
      SELECT 
        ep.id, ep.event_id, ep.trader_id, ep.trader_name, ep.trader_tags, ep.question,
        ep.current_shares, ep.current_value, ep.invested_usd, 
        ep.unrealized_gain_usd, ep.realized_gain_usd, ep.overall_gain_usd,
        ep.created_at, ep.updated_at,
        ep.arbitrage_intensity, ep.arbitrage_description,
        NULL as smart_score, NULL as smart_level, NULL as smart_label,
        up.arbitrage_level, up.arbitrage_score, up.sports_pnl, up.overall_pnl,
        up.wallet_created_at, up.closed_positions_count
      FROM event_positions ep
      LEFT JOIN user_profiles up
        ON ep.trader_id = up.trader_id
      WHERE ep.event_id = ?
      ORDER BY ep.${orderField} DESC
      LIMIT ?
    `

    const stmt = db.prepare(query)
    const rows = validMarket
      ? stmt.all(validMarket, eventId, limit) as EventPosition[]
      : stmt.all(eventId, limit) as EventPosition[]

    return rows
  }

  /**
   * 批量创建或更新持仓
   */
  batchCreateOrUpdatePositions(positions: Partial<EventPosition>[]): number {
    const db = getDatabase()
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19)

    const stmt = db.prepare(`
      INSERT OR REPLACE INTO event_positions
      (event_id, trader_id, trader_name, trader_tags, question,
       current_shares, current_value, invested_usd, 
       unrealized_gain_usd, realized_gain_usd, overall_gain_usd,
       arbitrage_intensity, arbitrage_description, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    let savedCount = 0

    // 使用事务批量插入
    const insertMany = db.transaction((positions: Partial<EventPosition>[]) => {
      for (const pos of positions) {
        try {
          stmt.run(
            pos.event_id,
            pos.trader_id,
            pos.trader_name || '',
            pos.trader_tags || '',
            pos.question || '',
            pos.current_shares || 0,
            pos.current_value || 0,
            pos.invested_usd || 0,
            pos.unrealized_gain_usd || 0,
            pos.realized_gain_usd || 0,
            pos.overall_gain_usd || 0,
            pos.arbitrage_intensity || 0,
            pos.arbitrage_description || '',
            now
          )
          savedCount++
        } catch (error) {
          console.error('保存持仓失败:', error)
        }
      }
    })

    insertMany(positions)

    return savedCount
  }

  /**
   * 删除事件的所有持仓（用于重新同步）
   */
  deleteEventPositions(eventId: string): void {
    const db = getDatabase()
    const stmt = db.prepare('DELETE FROM event_positions WHERE event_id = ?')
    stmt.run(eventId)
  }

  /**
   * 获取事件的持仓统计
   */
  getEventPositionsStats(eventId: string) {
    const db = getDatabase()

    // 基础统计
    const statsStmt = db.prepare(`
      SELECT 
        COUNT(*) as total_positions,
        SUM(invested_usd) as total_invested,
        SUM(current_value) as total_current_value,
        SUM(overall_gain_usd) as total_pnl,
        AVG(CASE WHEN invested_usd > 0 THEN (overall_gain_usd / invested_usd * 100) ELSE 0 END) as avg_roi
      FROM event_positions
      WHERE event_id = ?
    `)

    const stats = statsStmt.get(eventId) as any

    // 单独查询唯一交易员数量
    const tradersStmt = db.prepare(`
      SELECT COUNT(DISTINCT trader_id) as unique_traders
      FROM event_positions
      WHERE event_id = ?
    `)

    const traders = tradersStmt.get(eventId) as any

    return {
      ...stats,
      unique_traders: traders.unique_traders
    }
  }

  /**
   * 获取 TOP 持仓者列表（用于采集用户画像）
   */
  getTopTraders(eventId: string, limit: number = 20): string[] {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT DISTINCT trader_id
      FROM event_positions
      WHERE event_id = ?
      ORDER BY current_value DESC
      LIMIT ?
    `)

    const rows = stmt.all(eventId, limit) as { trader_id: string }[]
    return rows.map(row => row.trader_id)
  }

  /**
   * 为聪明钱持仓计算 confidence_ratio
   * confidence_ratio = 初始投入 / 历史投入中位数
   * @param positions 聪明钱持仓列表，需要包含 trader_id 和 initial_value
   * @param market 市场类型（如 Soccer, NBA 等）
   */
  calculateSmartMoneyConfidenceRatios(
    positions: { trader_id: string; initial_value: number }[],
    market: string
  ): Map<string, number | null> {
    const ratioMap = new Map<string, number | null>()
    if (!market || market === 'Other' || positions.length === 0) return ratioMap

    const db = getDatabase()
    const traderIds = Array.from(new Set(positions.map(p => p.trader_id)))
    if (traderIds.length === 0) return ratioMap

    // 批量查询用户在该市场的历史持仓
    const historyQuery = db.prepare(`
      SELECT trader_id, invested_usd
      FROM user_positions
      WHERE trader_id IN (${traderIds.map(() => '?').join(',')})
        AND tags LIKE ?
        AND invested_usd > 0
      ORDER BY created_at DESC
    `)
    const historyRows = historyQuery.all(...traderIds, `%${market}%`) as any[]

    // 按用户分组，每人取最近50单
    const historyMap = new Map<string, number[]>()
    for (const row of historyRows) {
      if (!historyMap.has(row.trader_id)) historyMap.set(row.trader_id, [])
      const arr = historyMap.get(row.trader_id)!
      if (arr.length < 50) arr.push(row.invested_usd)
    }

    // 计算每个用户的 confidence_ratio
    for (const pos of positions) {
      const history = historyMap.get(pos.trader_id) || []
      if (history.length >= 10) {
        const sorted = [...history].sort((a, b) => a - b)
        const mid = Math.floor(sorted.length / 2)
        const med = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
        // 通过 size_history 判断仓位变化
        // 10%以内用 initial_value；超过10%但 current_value>=10 用 current_value；否则用 initial_value 保底
        let effectiveValue = pos.initial_value || 0
        const sizeHistory = (pos as any).size_history
        if (sizeHistory && sizeHistory.includes(';')) {
          const sizes = sizeHistory.split(';').map(Number).filter((s: number) => !isNaN(s))
          if (sizes.length >= 2) {
            const initialSize = sizes[0]
            const currentSize = sizes[sizes.length - 1]
            if (initialSize > 0) {
              const changeRatio = Math.abs(currentSize - initialSize) / initialSize
              // 仓位变化超过 10% 且未归零，用 current_value；否则用 initial_value 保底
              if (changeRatio > 0.1 && ((pos as any).current_value || 0) >= 10) {
                effectiveValue = (pos as any).current_value || 0
              }
            }
          }
        }
        ratioMap.set(pos.trader_id, med > 0 && effectiveValue > 0 ? effectiveValue / med : null)
      } else {
        ratioMap.set(pos.trader_id, null)
      }
    }

    return ratioMap
  }

  /**
   * 为持仓列表计算 confidence_ratio
   * confidence_ratio = 当前价值 / 历史中位数
   * 需要做一个判断，如果是雷达信号的计算，采用invested_usd，那个是老analytics 的数据格式
   * 如果是持仓列表，入参则是current_value，invested_usd 被写死为0
   */
  calculateConfidenceRatios(positions: EventPosition[], eventTags?: string): Map<string, number | null> {
    const ratioMap = new Map<string, number | null>()
    if (!eventTags || positions.length === 0) return ratioMap
    const market = identifyMarket(eventTags)
    if (!market || market === 'Other') return ratioMap
    const db = getDatabase()
    const traderIds = Array.from(new Set(positions.map(p => p.trader_id)))
    if (traderIds.length === 0) return ratioMap
    // 批量查询用户在该市场的历史持仓
    const historyQuery = db.prepare(`
      SELECT trader_id, invested_usd
      FROM user_positions
      WHERE trader_id IN (${traderIds.map(() => '?').join(',')})
        AND tags LIKE ?
        AND invested_usd > 0
      ORDER BY created_at DESC
    `)
    const historyRows = historyQuery.all(...traderIds, `%${market}%`) as any[]
    // 按用户分组，每人取最近50单
    const historyMap = new Map<string, number[]>()
    for (const row of historyRows) {
      if (!historyMap.has(row.trader_id)) historyMap.set(row.trader_id, [])
      const arr = historyMap.get(row.trader_id)!
      if (arr.length < 50) arr.push(row.invested_usd)
    }
    // 计算每个用户的 confidence_ratio
    for (const pos of positions) {
      const history = historyMap.get(pos.trader_id) || []
      if (history.length >= 10) {
        const sorted = [...history].sort((a, b) => a - b)
        const mid = Math.floor(sorted.length / 2)
        const med = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
        ratioMap.set(pos.trader_id, med > 0 ? pos.current_value / med : null)
      } else {
        ratioMap.set(pos.trader_id, null)
      }
    }
    return ratioMap
  }
}

// 导出单例
export const positionRepository = new PositionRepository()
