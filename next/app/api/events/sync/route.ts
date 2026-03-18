import { NextRequest, NextResponse } from 'next/server'
import { polymarketAnalytics } from '@/services/polymarket-analytics'
import { polymarketGamma } from '@/services/polymarket-gamma'
import { eventRepository } from '@/database/repositories/event-repository'
import { eventInfoRepository } from '@/database/repositories/event-info-repository'
import { checkpoint } from '@/database/db'
import { batchCorrectMatchTimes } from '@/services/tennis-time-corrector'

/**
 * POST /api/events/sync
 * 从 Polymarket Analytics 和官方 Gamma API 同步事件
 * 
 * 步骤:
 * 1. 调用 Analytics home-events API，筛选体育比赛
 * 2. 调用 Gamma API 获取各个体育赛事
 *    - Esports(64): 电竞比赛
 *    - Tennis(864): 网球比赛 (使用7天日期范围)
 *    - Games(100639): 主流体育比赛 (NBA、NHL、足球等混合)
 *    - Soccer(100350): 足球比赛 (全面覆盖各大足球联赛)
 *    - Premier League(82): 英超联赛
 *    - Serie A(101962): 意甲联赛
 * 3. 保存到数据库
 * 4. 修正 Tennis 比赛时间 (使用 ESPN 数据)
 */

// 比赛名称关键词 → 需要补充的 tags 映射
type TagsPatchRule = { keywords: string[]; extraTag: string }
const TAGS_PATCH_LIST: TagsPatchRule[] = [
  { keywords: ['Africa Cup of Nations'], extraTag: 'Soccer' },
]

/**
 * 补充缺失的 tags
 */
function patchMissingTags(events: import('@/services/polymarket-analytics').PolymarketEvent[]): import('@/services/polymarket-analytics').PolymarketEvent[] {
  let patchedCount = 0

  const patched = events.map(event => {
    const title = event.title || ''
    const currentTags = event.tags || ''
    const tagsArray = currentTags.split(';').map(t => t.trim()).filter(t => t)

    for (const rule of TAGS_PATCH_LIST) {
      const hasKeywordTag = rule.keywords.some(kw =>
        tagsArray.some(tag => tag.toLowerCase().includes(kw.toLowerCase()))
      )

      if (!hasKeywordTag) {
        continue
      }

      const hasExtraTag = tagsArray.some(tag => tag.toLowerCase() === rule.extraTag.toLowerCase())

      if (!hasExtraTag) {
        tagsArray.push(rule.extraTag)
        const newTags = tagsArray.join('; ')
        patchedCount++
        return { ...event, tags: newTags }
      }
    }

    return event
  })

  if (patchedCount > 0) {
    console.log(`[Tags Patch] 共修补 ${patchedCount} 场比赛的 tags`)
  }
  return patched
}

// Gamma API 数据转换为 events 表格式
function convertGammaToEvent(gamma: import('@/services/polymarket-gamma').GammaEvent) {
  const tagsStr = gamma.tags?.map(t => t.label).join(';') || ''
  const enddate = gamma.startTime || gamma.endDate || null
  return {
    event_id: gamma.id,
    title: gamma.title,
    enddate,
    icon: gamma.icon || null,
    tags: tagsStr,
    volume: gamma.volume || 0,
  }
}
export async function POST(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const eventType = searchParams.get('event_type') || 'endingSoon'
    const minVolume = parseFloat(searchParams.get('min_volume') || '5000')

    console.log(`[Sync] fetching from Analytics API (type=${eventType})...`)

    // 1. 获取事件
    const events = await polymarketAnalytics.getHomeEvents(eventType)
    console.log(`[Analytics API] 获取到 ${events?.length || 0} 个事件`)

    let savedCount = 0
    let filteredEvents: import('@/services/polymarket-analytics').PolymarketEvent[] = []
    if (events && events.length > 0) {
      // 2. 筛选体育比赛
      filteredEvents = polymarketAnalytics.filterSportsEvents(events, minVolume)
      console.log(`[Analytics] 筛选后 ${filteredEvents.length} 场体育比赛 (volume > ${minVolume})`)

      // 2.1 修补缺失的 tags
      const eventsWithPatchedTags = patchMissingTags(filteredEvents)

      // 3. 保存到数据库
      console.log(`💾 保存到数据库...`)
      savedCount = eventRepository.batchCreateEvents(eventsWithPatchedTags)

      // 3.1 全量修正比赛时间：从 event_info 缓存优先，不足则调用 Gamma API
      const allEventIds = Array.from(new Set(eventsWithPatchedTags.map(e => e.event_id)))
      const cached = eventInfoRepository.batchGetByIds(allEventIds)
      const needGamma: string[] = []
      for (const eventId of allEventIds) {
        const info = cached.get(eventId)
        const time = info?.start_time || info?.end_date
        if (time) {
          eventRepository.updateEventTime(eventId, time)
        } else {
          needGamma.push(eventId)
        }
      }
      if (needGamma.length > 0) {
        const eventsMap = await polymarketGamma.batchGetEvents(needGamma, 5)
        if (eventsMap.size > 0) {
          eventInfoRepository.batchSave(Array.from(eventsMap.values()))
        }
        eventsMap.forEach((event, eventId) => {
          const time = event.startTime || event.endDate
          if (time) {
            eventRepository.updateEventTime(eventId, time)
          }
        })
      }
    } else {
      console.log('[Analytics] 未获取到事件，跳过 Analytics 数据处理，直接使用 Gamma API')
    }

    // 4. 调用 Gamma API 获取各个体育赛事
    // 并行拉取以下标签:
    // - Esports(64): 电竞比赛
    // - Tennis(864): 网球比赛 (使用7天日期范围，因为网球比赛可能在一周后)
    // - Games(100639): 主流体育比赛 (NBA、NHL、足球等混合)
    // - Soccer(100350): 足球比赛 (全面覆盖各大足球联赛)
    // - Premier League(82): 英超联赛
    // - Serie A(101962): 意甲联赛
    const now = new Date()
    const DAYS_7 = 7 * 24 * 60 * 60 * 1000
    const tennisEndDateMax = new Date(now.getTime() + DAYS_7).toISOString()

    const [esportsEvents, tennisEvents, gamesEvents, soccerEvents, premierLeagueEvents, serieAEvents] = await Promise.all([
      polymarketGamma.getEventsByTag(64, { volumeMin: 10000 }),
      polymarketGamma.getEventsByTag(864, { volumeMin: 10000, end_date_max: tennisEndDateMax }),
      polymarketGamma.getEventsByTag(100639, { volumeMin: 10000 }),
      polymarketGamma.getEventsByTag(100350, { volumeMin: 10000 }),
      polymarketGamma.getEventsByTag(82, { volumeMin: 10000 }),
      polymarketGamma.getEventsByTag(101962, { volumeMin: 10000 }),
    ])
    const gammaEvents = [...esportsEvents, ...tennisEvents, ...gamesEvents, ...soccerEvents, ...premierLeagueEvents, ...serieAEvents]
    console.log(`[Gamma API] 获取到 ${gammaEvents.length} 场比赛 (Esports:${esportsEvents.length}, Tennis:${tennisEvents.length}, Games:${gamesEvents.length}, Soccer:${soccerEvents.length}, Premier League:${premierLeagueEvents.length}, Serie A:${serieAEvents.length})`)

    let gammaSavedCount = 0
    let tennisEspnCorrected = 0
    if (gammaEvents.length > 0) {
      const convertedEvents = gammaEvents.map(convertGammaToEvent)
      gammaSavedCount = eventRepository.batchCreateEvents(convertedEvents, true)
    }

    // 4.1 Tennis 比赛使用 ESPN 时间校正
    if (tennisEvents.length > 0) {
      const tennisMatches = tennisEvents.map(e => ({
        eventId: e.id,
        title: e.title,
        polymarketTime: e.startTime || e.endDate || null,
        eventDate: e.startTime || e.endDate || new Date().toISOString(),
      }))
      const correctionResults = await batchCorrectMatchTimes(tennisMatches)
      for (const result of correctionResults) {
        if (result.matched && result.espnTime) {
          eventRepository.updateEventTime(result.eventId, result.espnTime)
          tennisEspnCorrected++
        }
      }
      console.log(`[ESPN] Tennis 时间校正: ${tennisEspnCorrected}/${tennisEvents.length} 场`)
    }

    // 强制 checkpoint，确保数据立即可读
    checkpoint()
    console.log('[Sync] checkpoint done')

    return NextResponse.json({
      message: `成功同步 ${savedCount + gammaSavedCount} 场比赛`,
      analytics: {
        fetched: events.length,
        filtered: filteredEvents.length,
        saved: savedCount,
      },
      gamma: {
        fetched: gammaEvents.length,
        esports: esportsEvents.length,
        tennis: tennisEvents.length,
        games: gamesEvents.length,
        soccer: soccerEvents.length,
        premierLeague: premierLeagueEvents.length,
        serieA: serieAEvents.length,
        tennisEspnCorrected,
        saved: gammaSavedCount,
      },
      total_saved: savedCount + gammaSavedCount,
    })
  } catch (error) {
    console.error('同步失败:', error)
    return NextResponse.json(
      { error: '同步失败', details: String(error) },
      { status: 500 }
    )
  }
}
