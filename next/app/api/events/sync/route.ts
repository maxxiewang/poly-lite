import { NextRequest, NextResponse } from 'next/server'
import { polymarketAnalytics } from '@/services/polymarket-analytics'
import { polymarketGamma } from '@/services/polymarket-gamma'
import { eventRepository } from '@/database/repositories/event-repository'
import { eventInfoRepository } from '@/database/repositories/event-info-repository'
import { checkpoint } from '@/database/db'

/**
 * POST /api/events/sync
 * 从 Polymarket Analytics 同步事件
 * 
 * 步骤:
 * 1. 调用 home-events API
 * 2. 筛选体育比赛（tags 包含 Sports 和 Games，volume > min_volume）
 * 3. 保存到数据库
 * 4. 修正 Esports 比赛时间（从 Gamma API 获取 startTime）
 */
export async function POST(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const eventType = searchParams.get('event_type') || 'endingSoon'
    const minVolume = parseFloat(searchParams.get('min_volume') || '10000')

    console.log('[Sync] fetching from Polymarket...')

    // 1. 获取事件
    const events = await polymarketAnalytics.getHomeEvents(eventType)

    if (!events || events.length === 0) {
      return NextResponse.json({
        message: '未获取到任何事件',
        fetched: 0,
        filtered: 0,
        saved: 0
      })
    }

    // 2. 筛选体育比赛
    console.log(`[Sync] filter sports, volume > ${minVolume}`)
    const filteredEvents = polymarketAnalytics.filterSportsEvents(events, minVolume)

    if (filteredEvents.length === 0) {
      return NextResponse.json({
        message: `筛选后无符合条件的比赛（volume > ${minVolume}）`,
        fetched: events.length,
        filtered: 0,
        saved: 0
      })
    }

    // 3. 保存到数据库
    console.log(`💾 保存到数据库...`)
    const savedCount = eventRepository.batchCreateEvents(filteredEvents)

    // 4. 修正 Esports 比赛时间（先查缓存，没有再调 API）
    const esportsEvents = filteredEvents.filter(e =>
      e.tags?.toLowerCase().includes('esports')
    )
    let fixedCount = 0
    let cacheHitCount = 0
    if (esportsEvents.length > 0) {
      console.log(`🎮 修正 ${esportsEvents.length} 场 Esports 比赛时间...`)
      const eventIds = esportsEvents.map(e => e.event_id!)
      // 先查缓存
      const cached = eventInfoRepository.batchGetByIds(eventIds)
      const needAPI: string[] = []
      cached.forEach((info, eventId) => {
        if (info.start_time) {
          if (eventRepository.updateEventTime(eventId, info.start_time)) {
            fixedCount++
            cacheHitCount++
          }
        } else {
          needAPI.push(eventId)
        }
      })
      // 没有缓存的加入待调用列表
      eventIds.forEach(id => {
        if (!cached.has(id)) needAPI.push(id)
      })
      console.log(`  [cache] hit=${cacheHitCount}`)
      // 调用 API 获取剩余的
      if (needAPI.length > 0) {
        console.log(`  [api] need=${needAPI.length}`)
        const gammaEvents = await polymarketGamma.batchGetEvents(needAPI, 5)
        // 保存到缓存
        eventInfoRepository.batchSave(Array.from(gammaEvents.values()))
        gammaEvents.forEach((gammaEvent, eventId) => {
          const correctTime = gammaEvent.startTime || gammaEvent.endDate
          if (correctTime && eventRepository.updateEventTime(eventId, correctTime)) {
            fixedCount++
          }
        })
      }
      console.log(`  [fix] fixed=${fixedCount}`)
    }

    // 强制 checkpoint，确保数据立即可读
    checkpoint()
    console.log('[Sync] checkpoint done')

    return NextResponse.json({
      message: `成功同步 ${savedCount} 场比赛`,
      fetched: events.length,
      filtered: filteredEvents.length,
      saved: savedCount,
      esports_fixed: fixedCount
    })
  } catch (error) {
    console.error('同步失败:', error)
    return NextResponse.json(
      { error: '同步失败', details: String(error) },
      { status: 500 }
    )
  }
}
