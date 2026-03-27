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
 * 
 * ============================================================
 * 【接口局限性说明】
 * ============================================================
 * 
 * 1. 时间范围限制：
 *    - 只返回 enddate 在 [-1天, +2天] 范围内的比赛
 *    - 超出此范围的比赛不会被返回
 *    - 详见: eventRepository.getAllSportsEvents() 的 SQL 查询
 * 
 * 2. 数据来源：
 *    - 数据来自本地 SQLite 数据库，非实时 API
 *    - 需要先调用 POST /api/events/sync 同步数据
 *    - 同步频率由 scheduler.ts 控制（每2分钟）
 * 
 * 3. AI 推荐标记：
 *    - ai_recommended 字段仅标记最近24小时内 MINIMAX 模型推荐的比赛
 *    - 其他模型的推荐不会被标记
 *    - 超过24小时的推荐记录会被忽略
 * 
 * 4. 适用场景：
 *    - ✅ 前端页面展示（EventsList, MobileEventsList）
 *    - ❌ 后台脚本采集（请直接调用 eventRepository，不走 HTTP）
 * 
 * 5. 性能注意：
 *    - 每次请求都会额外查询 llm_logs 表获取 AI 推荐
 *    - 如不需要 ai_recommended 字段，可考虑优化
 * 
 * ============================================================
 */
export async function GET() {
  try {
    const events = eventRepository.getAllSportsEvents()
    // 获取最近 24 小时内 MINIMAX 模型推荐的事件 ID
    const db = getDatabase()
    //! 这个SQL有明显的问题，注意调用时的限制，不是调用即将开始的比赛
    const recommendedEventIds = db.prepare(`
      SELECT event_id FROM llm_logs 
      WHERE recommend = 1 
      AND model_name = 'MINIMAX'
      AND created_at >= datetime('now', '-24 hours')
    `).all() as { event_id: string }[]
    const recommendedSet = new Set(recommendedEventIds.map(r => r.event_id))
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
        ai_recommended: recommendedSet.has(event.event_id)  // 是否被 AI 推荐（最近24小时）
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
