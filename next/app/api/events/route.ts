import { NextResponse } from 'next/server'
import { eventRepository } from '@/database/repositories/event-repository'
import { getDatabase } from '@/database/db'
import { utcToBeijing } from '@/utils/formatters'

// 禁用 Next.js 路由缓存，确保每次请求都读取最新数据
export const dynamic = 'force-dynamic'

/**
 * GET /api/events
 * 获取全部体育比赛（前端做筛选）
 * 时间字段已转换为北京时间
 */
export async function GET() {
  try {
    const events = eventRepository.getAllSportsEvents()
    // 获取最近 24 小时内 GLM 模型推荐的事件 ID
    const db = getDatabase()
    const recommendedEventIds = db.prepare(`
      SELECT event_id FROM llm_logs 
      WHERE recommend = 1 
      AND model_name = 'GLM'
      AND created_at >= datetime('now', '-24 hours')
    `).all() as { event_id: string }[]
    const recommendedSet = new Set(recommendedEventIds.map(r => r.event_id))
    // 获取有持仓雷达的事件 ID（smart_score >= 70 且 current_value > 50）
    const signalEventIds = db.prepare(`
      SELECT DISTINCT up.event_id FROM user_positions up
      INNER JOIN user_sports_profiles usp ON up.trader_id = usp.trader_id
      WHERE usp.smart_score >= 70
        AND up.current_value > 50
    `).all() as { event_id: string }[]
    const signalSet = new Set(signalEventIds.map(r => r.event_id))
    // 转换时间字段为北京时间
    const eventsWithHours = events.map(event => {
      let hoursSinceSync = null
      if (event.last_sync_at) {
        const syncTime = new Date(event.last_sync_at).getTime()
        const now = Date.now()
        hoursSinceSync = Math.floor((now - syncTime) / (1000 * 60 * 60))
      }
      return {
        event_id: event.event_id,
        title: event.title,
        enddate: event.enddate,  // 保留原始 UTC 时间供后端使用
        enddate_display: utcToBeijing(event.enddate),  // 北京时间供前端展示
        icon: event.icon,
        tags: event.tags,
        volume: event.volume,
        sport_type: event.sport_type,
        last_sync_at: event.last_sync_at,  // 保留原始 UTC
        last_sync_at_display: utcToBeijing(event.last_sync_at),  // 北京时间供展示
        sync_count: event.sync_count,
        hours_since_sync: hoursSinceSync,
        slug: event.slug || null,
        ai_recommended: recommendedSet.has(event.event_id),  // 是否被 AI 推荐（最近24小时）
        has_signals: signalSet.has(event.event_id)  // 是否有持仓雷达
      }
    })

    return NextResponse.json({
      events: eventsWithHours,
      total: eventsWithHours.length,
      filtered_count: eventsWithHours.length
    })
  } catch (error) {
    console.error('获取事件列表失败:', error)
    return NextResponse.json(
      { error: '获取事件列表失败', details: String(error) },
      { status: 500 }
    )
  }
}
