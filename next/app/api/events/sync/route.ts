import { NextRequest, NextResponse } from 'next/server'
import { polymarketGamma } from '@/services/polymarket-gamma'
import { eventRepository } from '@/database/repositories/event-repository'
import { eventInfoRepository } from '@/database/repositories/event-info-repository'
import { checkpoint } from '@/database/db'
import { batchCorrectMatchTimes } from '@/services/tennis-time-corrector'

/**
 * POST /api/events/sync
 * 从官方 Gamma API 同步体育赛事
 * 
 * 步骤:
 * 1. 调用 Gamma API 获取各个体育赛事
 *    - Esports(64): 电竞比赛
 *    - Tennis(864): 网球比赛 (使用7天日期范围)
 *    - Games(100639): 主流体育比赛 (NBA、NHL、足球等混合)
 *    - Soccer(100350): 足球比赛 (全面覆盖各大足球联赛)
 *    - Premier League(82): 英超联赛
 *    - Serie A(101962): 意甲联赛
 * 2. 保存到数据库 (events 和 event_info)
 * 3. 修正 Tennis 比赛时间 (使用 ESPN 数据)
 */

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
    slug: gamma.slug || null,
  }
}
export async function POST(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const minVolume = parseFloat(searchParams.get('min_volume') || '5000')

    // 1. 调用 Gamma API 获取各个体育赛事
    // 并行拉取以下标签:
    // - Esports(64): 电竞比赛
    // - Tennis(864): 网球比赛 (使用7天日期范围，因为网球比赛可能在一周后)
    // - Games(100639): 主流体育比赛 (NBA、NHL、足球等混合)
    // - Soccer(100350): 足球比赛 (全面覆盖各大足球联赛)
    // - Premier League(82): 英超联赛
    // - Serie A(101962): 意甲联赛
    // - MLB(100381): 美国职业棒球大联盟
    const now = new Date()
    const DAYS_7 = 7 * 24 * 60 * 60 * 1000
    const DAYS_30 = 30 * 24 * 60 * 60 * 1000
    const tennisEndDateMax = new Date(now.getTime() + DAYS_7).toISOString()
    const mlbEndDateMax = new Date(now.getTime() + DAYS_30).toISOString()

    const [esportsEvents, tennisEvents, gamesEvents, soccerEvents, premierLeagueEvents, serieAEvents, mlbEvents] = await Promise.all([
      polymarketGamma.getEventsByTag(64, { volumeMin: 10000 }),
      polymarketGamma.getEventsByTag(864, { volumeMin: 10000, end_date_max: tennisEndDateMax }),
      polymarketGamma.getEventsByTag(100639, { volumeMin: 10000 }),
      polymarketGamma.getEventsByTag(100350, { volumeMin: 10000 }),
      polymarketGamma.getEventsByTag(82, { volumeMin: 10000 }),
      polymarketGamma.getEventsByTag(101962, { volumeMin: 10000 }),
      polymarketGamma.getEventsByTag(100381, { volumeMin: 5000, end_date_max: mlbEndDateMax }),
    ])
    const gammaEvents = [...esportsEvents, ...tennisEvents, ...gamesEvents, ...soccerEvents, ...premierLeagueEvents, ...serieAEvents, ...mlbEvents]
    console.log(`[Gamma API] 获取到 ${gammaEvents.length} 场比赛 (Esports:${esportsEvents.length}, Tennis:${tennisEvents.length}, Games:${gamesEvents.length}, Soccer:${soccerEvents.length}, Premier League:${premierLeagueEvents.length}, Serie A:${serieAEvents.length}, MLB:${mlbEvents.length})`)

    // 2. 保存到数据库 (events 和 event_info)
    let gammaSavedCount = 0
    let gammaInfoSavedCount = 0
    let tennisEspnCorrected = 0
    if (gammaEvents.length > 0) {
      const convertedEvents = gammaEvents.map(convertGammaToEvent)
      gammaSavedCount = eventRepository.batchCreateEvents(convertedEvents, true)
      gammaInfoSavedCount = eventInfoRepository.batchSave(gammaEvents)
    }

    // 3. Tennis 比赛使用 ESPN 时间校正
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
    }

    // 强制 checkpoint，确保数据立即可读
    checkpoint()

    return NextResponse.json({
      message: `成功同步 ${gammaSavedCount} 场比赛`,
      gamma: {
        fetched: gammaEvents.length,
        esports: esportsEvents.length,
        tennis: tennisEvents.length,
        games: gamesEvents.length,
        soccer: soccerEvents.length,
        premierLeague: premierLeagueEvents.length,
        serieA: serieAEvents.length,
        mlb: mlbEvents.length,
        tennisEspnCorrected,
        saved: gammaSavedCount,
        info_saved: gammaInfoSavedCount,
      },
      total_saved: gammaSavedCount,
    })
  } catch (error) {
    console.error('同步失败:', error)
    return NextResponse.json(
      { error: '同步失败', details: String(error) },
      { status: 500 }
    )
  }
}
