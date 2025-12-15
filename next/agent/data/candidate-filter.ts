/**
 * 候选比赛过滤器
 * 纯代码过滤，不调用 LLM
 */
import getDatabase from '@/database/db'
import { agentConfig } from '../config'
import type { CandidateEvent } from '../schemas'

interface SignalPosition {
  event_id: string
  event_title: string
  event_time: string
  tags: string
  trader_id: string
  smart_score: number
  smart_level: string
}

/**
 * 获取候选比赛列表
 * 条件：
 * 1. 有高分用户持仓（score >= minScore）
 * 2. 比赛在 N 小时内开始
 * 3. 是体育比赛
 */
export async function getCandidateEvents(): Promise<CandidateEvent[]> {
  const db = getDatabase()
  const { minScore, hoursBeforeStart, minInvested } = agentConfig.filter
  // 计算时间范围（北京时间）
  const now = new Date()
  const beijing = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
  const today = `${beijing.getFullYear()}-${String(beijing.getMonth() + 1).padStart(2, '0')}-${String(beijing.getDate()).padStart(2, '0')}`
  const futureLimit = new Date(beijing.getTime() + hoursBeforeStart * 60 * 60 * 1000)
  const futureLimitStr = futureLimit.toISOString().replace('T', ' ').substring(0, 19)
  // 查询有高分信号的比赛
  const query = `
    SELECT DISTINCT
      e.event_id,
      e.title,
      e.enddate,
      e.tags,
      e.volume,
      e.sport_type
    FROM events e
    INNER JOIN event_positions ep ON e.event_id = ep.event_id
    LEFT JOIN user_sports_profiles usp ON ep.trader_id = usp.trader_id
    WHERE e.is_sports_game = 1
      AND e.enddate >= ?
      AND e.enddate <= ?
      AND ep.invested_usd >= ?
      AND usp.smart_score >= ?
    ORDER BY e.enddate ASC
  `
  const stmt = db.prepare(query)
  const rows = stmt.all(today, futureLimitStr, minInvested, minScore) as CandidateEvent[]
  console.log(`[Agent] 候选比赛: ${rows.length} 场`)
  return rows
}

/**
 * 获取比赛的高分信号
 */
export function getEventSignals(eventId: string): SignalPosition[] {
  const db = getDatabase()
  const { minScore } = agentConfig.filter
  const query = `
    SELECT 
      ep.event_id,
      e.title as event_title,
      e.enddate as event_time,
      e.tags,
      ep.trader_id,
      usp.smart_score,
      usp.smart_level
    FROM event_positions ep
    INNER JOIN events e ON ep.event_id = e.event_id
    LEFT JOIN user_sports_profiles usp ON ep.trader_id = usp.trader_id
    WHERE ep.event_id = ?
      AND usp.smart_score >= ?
    ORDER BY usp.smart_score DESC
  `
  const stmt = db.prepare(query)
  return stmt.all(eventId, minScore) as SignalPosition[]
}
