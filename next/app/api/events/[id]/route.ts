import { NextRequest, NextResponse } from 'next/server'
import { eventRepository } from '@/database/repositories/event-repository'
import { eventInfoRepository } from '@/database/repositories/event-info-repository'
import { utcToBeijing } from '@/utils/formatters'

/**
 * GET /api/events/[id]
 * 获取比赛详情
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const eventId = params.id
    const event = eventRepository.getEventById(eventId)

    if (!event) {
      return NextResponse.json(
        { error: '比赛未找到' },
        { status: 404 }
      )
    }

    // 从 event_info 获取 slug
    const eventInfo = eventInfoRepository.getById(eventId)

    return NextResponse.json({
      event_id: event.event_id,
      title: event.title,
      enddate: event.enddate,  // 原始 UTC 时间
      enddate_display: utcToBeijing(event.enddate),  // 北京时间展示
      icon: event.icon,
      tags: event.tags,
      volume: event.volume,
      sport_type: event.sport_type,
      last_sync_at: event.last_sync_at,  // 原始 UTC 时间
      last_sync_at_display: utcToBeijing(event.last_sync_at),  // 北京时间展示
      sync_count: event.sync_count,
      slug: eventInfo?.slug || null
    })
  } catch (error) {
    console.error('获取比赛详情失败:', error)
    return NextResponse.json(
      { error: '获取比赛详情失败', details: String(error) },
      { status: 500 }
    )
  }
}
