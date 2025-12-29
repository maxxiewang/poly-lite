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
  reasoning?: string | null
  parsed_result: string
  recommend: number  // 0/1
  direction: string | null
  market_type: string | null
  confidence: number
  analysis_summary: string
  risk_warning: string | null
  duration_ms: number
  model_name: string
  created_at?: string
}

class LLMLogRepository {
  private schemaEnsured = false

  /**
   * 保存日志
   */
  save(log: Omit<LLMLog, 'id' | 'created_at'>): number {
    const db = getDatabase()
    const stmt = db.prepare(`
      INSERT INTO llm_logs (
        event_id, event_title, system_prompt, user_prompt, response,
        reasoning, parsed_result, recommend, direction, market_type, confidence,
        analysis_summary, risk_warning, duration_ms, model_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '+8 hours'))
    `)
    const result = stmt.run(
      log.event_id,
      log.event_title,
      log.system_prompt,
      log.user_prompt,
      log.response,
      log.reasoning ?? null,
      log.parsed_result,
      log.recommend,
      log.direction,
      log.market_type,
      log.confidence,
      log.analysis_summary,
      log.risk_warning,
      log.duration_ms,
      log.model_name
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
