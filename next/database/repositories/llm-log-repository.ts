/**
 * LLM 调用日志 Repository
 */
import { getDatabase, checkpoint } from '../db'

export interface LLMLog {
  id?: number
  event_id: string
  event_title: string
  system_prompt: string
  user_prompt: string
  response: string
  parsed_result: string
  recommend: number  // 0/1
  direction: string | null
  market_type: string | null
  confidence: number
  analysis_summary: string
  risk_warning: string | null
  duration_ms: number
  created_at?: string
}

class LLMLogRepository {
  /**
   * 初始化表结构
   */
  initTable() {
    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS llm_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL,
        event_title TEXT NOT NULL,
        system_prompt TEXT NOT NULL,
        user_prompt TEXT NOT NULL,
        response TEXT NOT NULL,
        parsed_result TEXT NOT NULL,
        recommend INTEGER NOT NULL DEFAULT 0,
        direction TEXT,
        market_type TEXT,
        confidence INTEGER NOT NULL DEFAULT 0,
        analysis_summary TEXT,
        risk_warning TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now'))
      )
    `)
    // 创建索引
    db.exec(`CREATE INDEX IF NOT EXISTS idx_llm_logs_event ON llm_logs(event_id)`)
    db.exec(`CREATE INDEX IF NOT EXISTS idx_llm_logs_created ON llm_logs(created_at)`)
    db.exec(`CREATE INDEX IF NOT EXISTS idx_llm_logs_recommend ON llm_logs(recommend)`)
  }

  /**
   * 保存日志
   */
  save(log: Omit<LLMLog, 'id' | 'created_at'>): number {
    const db = getDatabase()
    const stmt = db.prepare(`
      INSERT INTO llm_logs (
        event_id, event_title, system_prompt, user_prompt, response,
        parsed_result, recommend, direction, market_type, confidence,
        analysis_summary, risk_warning, duration_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const result = stmt.run(
      log.event_id,
      log.event_title,
      log.system_prompt,
      log.user_prompt,
      log.response,
      log.parsed_result,
      log.recommend,
      log.direction,
      log.market_type,
      log.confidence,
      log.analysis_summary,
      log.risk_warning,
      log.duration_ms
    )
    checkpoint()
    return result.lastInsertRowid as number
  }

  /**
   * 获取日志列表
   */
  getList(limit = 50, offset = 0): LLMLog[] {
    const db = getDatabase()
    const stmt = db.prepare(`
      SELECT * FROM llm_logs
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `)
    return stmt.all(limit, offset) as LLMLog[]
  }

  /**
   * 按事件ID获取日志
   */
  getByEventId(eventId: string): LLMLog[] {
    const db = getDatabase()
    const stmt = db.prepare(`
      SELECT * FROM llm_logs
      WHERE event_id = ?
      ORDER BY created_at DESC
    `)
    return stmt.all(eventId) as LLMLog[]
  }

  /**
   * 获取单条日志详情
   */
  getById(id: number): LLMLog | null {
    const db = getDatabase()
    const stmt = db.prepare(`SELECT * FROM llm_logs WHERE id = ?`)
    return stmt.get(id) as LLMLog | null
  }

  /**
   * 获取统计信息
   */
  getStats(): { total: number; recommended: number; skipped: number } {
    const db = getDatabase()
    const total = (db.prepare(`SELECT COUNT(*) as count FROM llm_logs`).get() as any).count
    const recommended = (db.prepare(`SELECT COUNT(*) as count FROM llm_logs WHERE recommend = 1`).get() as any).count
    return {
      total,
      recommended,
      skipped: total - recommended,
    }
  }

  /**
   * 删除旧日志（保留最近N天）
   */
  cleanOldLogs(days = 30): number {
    const db = getDatabase()
    const stmt = db.prepare(`
      DELETE FROM llm_logs
      WHERE created_at < datetime('now', '-' || ? || ' days')
    `)
    const result = stmt.run(days)
    checkpoint()
    return result.changes
  }
}

export const llmLogRepository = new LLMLogRepository()
