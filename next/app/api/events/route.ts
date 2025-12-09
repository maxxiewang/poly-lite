import { NextResponse } from 'next/server'
import { eventRepository } from '@/database/repositories/event-repository'

/**
 * GET /api/events
 * 获取全部体育比赛（前端做筛选）
 */
export async function GET() {
  try {
    // 从数据库查询全部体育比赛，前端做筛选
    const events = eventRepository.getAllSportsEvents()

    console.log(`📊 从数据库查询到 ${events.length} 条记录`)
    if (events.length > 0) {
      console.log(`📝 第一条数据:`, {
        event_id: events[0].event_id,
        title: events[0].title,
        volume: events[0].volume,
        enddate: events[0].enddate
      })
    }

    // 计算 hours_since_sync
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
        enddate: event.enddate,
        icon: event.icon,
        tags: event.tags,
        volume: event.volume,
        sport_type: event.sport_type,
        last_sync_at: event.last_sync_at,
        sync_count: event.sync_count,
        hours_since_sync: hoursSinceSync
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
