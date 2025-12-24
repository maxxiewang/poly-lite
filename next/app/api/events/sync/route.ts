import { NextRequest, NextResponse } from 'next/server'
import { polymarketAnalytics } from '@/services/polymarket-analytics'
import { polymarketGamma } from '@/services/polymarket-gamma'
import { eventRepository } from '@/database/repositories/event-repository'
import { eventInfoRepository } from '@/database/repositories/event-info-repository'
import { checkpoint } from '@/database/db'

/**
 * POST /api/events/sync
 * 从 Polymarket Analytics 和官方 Gamma API 同步事件
 * 
 * 步骤:
 * 1. 调用 Analytics home-events API，筛选体育比赛
 * 2. 调用 Gamma API 获取 Esports 比赛（今天+明天）
 * 3. 保存到数据库
 * 4. 修正 Esports 比赛时间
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
  console.log(`[Tags Patch] 开始修补缺失的 tags，共 ${events.length} 场比赛`)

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
        console.log(`  [Tags Patch] "${title}" → add "${rule.extraTag}"`)
        console.log(`    原 tags: "${currentTags}"`)
        console.log(`    新 tags: "${newTags}"`)
        patchedCount++
        return { ...event, tags: newTags }
      }
    }

    return event
  })

  if (patchedCount > 0) {
    console.log(`[Tags Patch] 共修补 ${patchedCount} 场比赛的 tags`)
  } else {
    console.log(`[Tags Patch] 无需修补`)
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
    const minVolume = parseFloat(searchParams.get('min_volume') || '10000')

    console.log(`[Sync] fetching from Analytics API (type=${eventType})...`)

    // 1. 获取事件
    const events = await polymarketAnalytics.getHomeEvents(eventType)
    console.log(`[Analytics API] 获取到 ${events?.length || 0} 个事件`)

    if (!events || events.length === 0) {
      return NextResponse.json({
        message: '未获取到任何事件',
        fetched: 0,
        filtered: 0,
        saved: 0
      })
    }

    // 2. 筛选体育比赛
    const filteredEvents = polymarketAnalytics.filterSportsEvents(events, minVolume)
    console.log(`[Analytics] 筛选后 ${filteredEvents.length} 场体育比赛 (volume > ${minVolume})`)

    // 2.1 修补缺失的 tags
    const eventsWithPatchedTags = patchMissingTags(filteredEvents)

    if (eventsWithPatchedTags.length === 0) {
      return NextResponse.json({
        message: `筛选后无符合条件的比赛（volume > ${minVolume}）`,
        fetched: events.length,
        filtered: 0,
        saved: 0
      })
    }

    // 3. 保存到数据库
    console.log(`💾 保存到数据库...`)
    const savedCount = eventRepository.batchCreateEvents(eventsWithPatchedTags)

    // 3.1 修正 NFL 比赛时间：从 Analytics 列表里筛出 NFL，优先 event_info 缓存，不足则调用 Gamma
    const nflEvents = eventsWithPatchedTags.filter(e => {
      const tags = String(e.tags || '').toLowerCase()
      const title = String(e.title || '').toLowerCase()
      return tags.includes('nfl') || tags.includes('football') || title.includes('nfl')
    })
    if (nflEvents.length > 0) {
      const nflEventIds = Array.from(new Set(nflEvents.map(e => e.event_id)))
      console.log(`[Sync] 🏈 NFL 补时: ${nflEventIds.length} 场`)
      const cached = eventInfoRepository.batchGetByIds(nflEventIds)
      const needGamma: string[] = []
      for (const eventId of nflEventIds) {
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
        console.log(`[Sync] 🏈 NFL Gamma 补时: ${eventsMap.size}/${needGamma.length}`)
      }
    }

    // 4. 调用 Gamma API 获取 Esports + Tennis 比赛（昨天~后天）
    console.log('[Sync] 🎮 从 Gamma API 获取比赛...')
    const today = new Date()
    const yesterday = new Date(today)
    yesterday.setUTCDate(yesterday.getUTCDate() - 1)
    const dayAfterTomorrow = new Date(today)
    dayAfterTomorrow.setUTCDate(dayAfterTomorrow.getUTCDate() + 2)
    const endDateMin = yesterday.toISOString().split('T')[0] + 'T00:00:00Z'
    const endDateMax = dayAfterTomorrow.toISOString().split('T')[0] + 'T00:00:00Z'
    console.log(`  [Gamma] 时间范围: ${endDateMin} ~ ${endDateMax}`)
    // 并行拉取 Esports(64) 和 Tennis(864)
    const [esportsEvents, tennisEvents] = await Promise.all([
      polymarketGamma.getEventsByTag(64, endDateMin, endDateMax, minVolume),
      polymarketGamma.getEventsByTag(864, endDateMin, endDateMax, minVolume),
    ])
    const gammaEvents = [...esportsEvents, ...tennisEvents]
    let gammaSavedCount = 0
    if (gammaEvents.length > 0) {
      const convertedEvents = gammaEvents.map(convertGammaToEvent)
      // Gamma API 的时间更准确，强制更新 enddate
      gammaSavedCount = eventRepository.batchCreateEvents(convertedEvents, true)
      console.log(`  [Gamma] 保存 ${gammaSavedCount} 场比赛 (Esports=${esportsEvents.length}, Tennis=${tennisEvents.length})`)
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
