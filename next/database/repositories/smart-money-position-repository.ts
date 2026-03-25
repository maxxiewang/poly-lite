import getDatabase from '../db'

export interface SmartMoneyPosition {
  event_id: string
  trader_id: string
  asset: string
  condition_id?: string
  title?: string           // 具体选项标题，如 "Manchester United to win"
  outcome?: string         // Yes/No
  outcome_index?: number
  size: number
  current_value: number
  initial_value: number
  cash_pnl: number
  smart_score?: number
  market_type?: string
  first_seen_at?: string
  updated_at?: string
  size_history?: string    // 历史size，用分号连接
  value_history?: string    // 历史current_value，用分号连接
}

export interface SmartMoneySummary {
  event_id: string
  smart_count: number
  total_value: number
  total_size: number
  directions: string
}

export class SmartMoneyPositionRepository {
  initTable() {
    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS smart_money_positions (
        event_id TEXT NOT NULL,
        trader_id TEXT NOT NULL,
        asset TEXT NOT NULL,
        condition_id TEXT,
        title TEXT,
        outcome TEXT,
        outcome_index INTEGER,
        size INTEGER DEFAULT 0,
        current_value INTEGER DEFAULT 0,
        initial_value REAL DEFAULT 0,
        cash_pnl REAL DEFAULT 0,
        smart_score REAL,
        market_type TEXT,
        first_seen_at TEXT,
        updated_at TEXT,
        size_history TEXT,
        value_history TEXT,
        PRIMARY KEY (event_id, trader_id, asset)
      )
    `)

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_smart_money_positions_event_id 
      ON smart_money_positions(event_id)
    `)

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_smart_money_positions_trader_id 
      ON smart_money_positions(trader_id)
    `)
  }

  /**
   * 批量插入或更新持仓数据
   */
  batchUpsert(positions: SmartMoneyPosition[]): number {
    if (positions.length === 0) return 0

    const db = getDatabase()
    const now = new Date().toISOString()
    let savedCount = 0

    const upsertAll = db.transaction(() => {
      const stmt = db.prepare(`
        INSERT INTO smart_money_positions 
        (event_id, trader_id, asset, condition_id, title, outcome, outcome_index,
         size, current_value, initial_value, cash_pnl, smart_score, market_type,
         first_seen_at, updated_at, size_history, value_history)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 
          COALESCE((SELECT first_seen_at FROM smart_money_positions 
                    WHERE event_id = ? AND trader_id = ? AND asset = ?), ?),
          ?, ?, ?)
        ON CONFLICT(event_id, trader_id, asset) DO UPDATE SET
          condition_id = excluded.condition_id,
          title = excluded.title,
          outcome = excluded.outcome,
          outcome_index = excluded.outcome_index,
          size = excluded.size,
          current_value = excluded.current_value,
          initial_value = CASE 
            WHEN smart_money_positions.initial_value = 0 
            THEN excluded.initial_value
            ELSE smart_money_positions.initial_value
          END,
          cash_pnl = excluded.cash_pnl,
          smart_score = excluded.smart_score,
          market_type = excluded.market_type,
          updated_at = excluded.updated_at,
          size_history = CASE 
            WHEN smart_money_positions.size != excluded.size 
            THEN COALESCE(smart_money_positions.size_history || ';', '') || CAST(excluded.size AS INTEGER)
            ELSE smart_money_positions.size_history
          END,
          value_history = CASE 
            WHEN smart_money_positions.current_value != excluded.current_value 
            THEN COALESCE(smart_money_positions.value_history || ';', '') || CAST(excluded.current_value AS INTEGER)
            ELSE smart_money_positions.value_history
          END
      `)

      for (const pos of positions) {
        try {
          stmt.run(
            pos.event_id,
            pos.trader_id,
            pos.asset,
            pos.condition_id || null,
            pos.title || null,
            pos.outcome || null,
            pos.outcome_index ?? null,
            Math.floor(pos.size || 0),
            Math.floor(pos.current_value || 0),
            pos.initial_value || 0,
            pos.cash_pnl || 0,
            pos.smart_score || null,
            pos.market_type || null,
            pos.event_id, pos.trader_id, pos.asset, now,
            now,
            Math.floor(pos.size || 0).toString(),
            Math.floor(pos.current_value || 0).toString()
          )
          savedCount++
        } catch (error) {
          console.error(`保存聪明钱持仓失败:`, error)
        }
      }
    })

    upsertAll()
    return savedCount
  }

  /**
   * 获取某个比赛的聪明钱持仓
   */
  getByEventId(eventId: string): SmartMoneyPosition[] {
    const db = getDatabase()
    const stmt = db.prepare(`
      SELECT * FROM smart_money_positions
      WHERE event_id = ? AND (current_value > 0 OR size > 0)
      ORDER BY current_value DESC, size DESC
    `)
    return stmt.all(eventId) as SmartMoneyPosition[]
  }

  /**
   * 获取多个比赛的聪明钱持仓
   */
  getByEventIds(eventIds: string[]): SmartMoneyPosition[] {
    if (eventIds.length === 0) return []
    const db = getDatabase()
    const placeholders = eventIds.map(() => '?').join(',')
    const stmt = db.prepare(`
      SELECT * FROM smart_money_positions
      WHERE event_id IN (${placeholders})
      ORDER BY smart_score DESC, current_value DESC
    `)
    return stmt.all(...eventIds) as SmartMoneyPosition[]
  }

  /**
   * 获取多个比赛的聪明钱汇总
   */
  getSummaryByEventIds(eventIds: string[]): SmartMoneySummary[] {
    if (eventIds.length === 0) return []

    const db = getDatabase()
    const placeholders = eventIds.map(() => '?').join(',')

    const stmt = db.prepare(`
      SELECT 
        event_id,
        COUNT(DISTINCT trader_id) as smart_count,
        SUM(current_value) as total_value,
        SUM(size) as total_size,
        GROUP_CONCAT(DISTINCT outcome) as directions
      FROM smart_money_positions
      WHERE event_id IN (${placeholders}) AND current_value > 0
      GROUP BY event_id
    `)

    return stmt.all(...eventIds) as SmartMoneySummary[]
  }

  /**
   * 获取所有活跃比赛的聪明钱汇总
   */
  getAllActiveSummary(): SmartMoneySummary[] {
    const db = getDatabase()

    const stmt = db.prepare(`
      SELECT 
        event_id,
        COUNT(DISTINCT trader_id) as smart_count,
        SUM(current_value) as total_value,
        SUM(size) as total_size,
        GROUP_CONCAT(DISTINCT outcome) as directions
      FROM smart_money_positions
      WHERE current_value > 0
      GROUP BY event_id
    `)

    return stmt.all() as SmartMoneySummary[]
  }

  /**
   * 删除某个比赛的所有聪明钱持仓
   */
  deleteByEventId(eventId: string): number {
    const db = getDatabase()
    const stmt = db.prepare(`DELETE FROM smart_money_positions WHERE event_id = ?`)
    const result = stmt.run(eventId)
    return result.changes
  }

  /**
   * 清理已结束比赛的持仓数据（current_value = 0 且超过指定天数）
   */
  cleanupOldPositions(daysOld: number = 7): number {
    const db = getDatabase()
    const cutoffDate = new Date(Date.now() - daysOld * 24 * 60 * 60 * 1000).toISOString()

    const stmt = db.prepare(`
      DELETE FROM smart_money_positions 
      WHERE current_value = 0 AND updated_at < ?
    `)
    const result = stmt.run(cutoffDate)
    return result.changes
  }

  /**
   * 获取指定用户在指定比赛中的现有持仓（用于检测平仓）
   */
  getByTraderAndEventIds(traderId: string, eventIds: string[]): SmartMoneyPosition[] {
    if (eventIds.length === 0) return []
    const db = getDatabase()
    const placeholders = eventIds.map(() => '?').join(',')
    const stmt = db.prepare(`
      SELECT * FROM smart_money_positions
      WHERE trader_id = ? AND event_id IN (${placeholders}) AND current_value > 0
    `)
    return stmt.all(traderId, ...eventIds) as SmartMoneyPosition[]
  }

  /**
   * 批量将持仓标记为已清仓（用户已平仓但 API 不再返回的情况）
   */
  markAsClosed(keys: Array<{ event_id: string; trader_id: string; asset: string }>): number {
    if (keys.length === 0) return 0
    const db = getDatabase()
    const now = new Date().toISOString()
    let closedCount = 0

    const closeAll = db.transaction(() => {
      const stmt = db.prepare(`
        UPDATE smart_money_positions 
        SET size = 0, 
            current_value = 0, 
            updated_at = ?,
            size_history = COALESCE(size_history || ';', '') || '0',
            value_history = COALESCE(value_history || ';', '') || '0'
        WHERE event_id = ? AND trader_id = ? AND asset = ? AND current_value > 0
      `)

      for (const key of keys) {
        const result = stmt.run(now, key.event_id, key.trader_id, key.asset)
        closedCount += result.changes
      }
    })

    closeAll()
    return closedCount
  }

  /**
   * 获取统计信息
   */
  getStats(): { total: number; activeEvents: number; activeTraders: number } {
    const db = getDatabase()

    const total = db.prepare(`SELECT COUNT(*) as cnt FROM smart_money_positions`).get() as { cnt: number }
    const activeEvents = db.prepare(`
      SELECT COUNT(DISTINCT event_id) as cnt FROM smart_money_positions WHERE current_value > 0
    `).get() as { cnt: number }
    const activeTraders = db.prepare(`
      SELECT COUNT(DISTINCT trader_id) as cnt FROM smart_money_positions WHERE current_value > 0
    `).get() as { cnt: number }

    return {
      total: total.cnt,
      activeEvents: activeEvents.cnt,
      activeTraders: activeTraders.cnt
    }
  }
}

export const smartMoneyPositionRepository = new SmartMoneyPositionRepository()
