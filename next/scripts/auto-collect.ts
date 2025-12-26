/**
 * 自动采集脚本
 * 数据流程：
 * 1. 同步比赛列表 (POST /api/events/sync)
 * 2. 获取未来 60 分钟内的比赛
 * 3. 对每场比赛采集持仓和用户画像
 */
import { pushToBark } from '@/agent/notify/bark'

const API_BASE = 'http://localhost:3000/api'

// 执行结果（用于返回给调度器记录）
export interface CollectResult {
  syncEvents: { saved: number; error?: string }
  upcomingCount: number
  events: Array<{
    eventId: string
    title: string
    success: boolean
    positions?: number
    users?: { success: number; fail: number }
    aiAnalysis?: { success: boolean; recommend?: boolean; direction?: string; error?: string; cached?: boolean }
    error?: string
  }>
  summary: { total: number; success: number; fail: number; aiSuccess: number; aiRecommend: number }
}

/**
 * 步骤 1: 同步比赛列表
 */
async function syncEvents() {
  console.log('[Sync] fetching events...')
  const res = await fetch(`${API_BASE}/events/sync?event_type=endingSoon&min_volume=10000`, {
    method: 'POST'
  })

  if (!res.ok) {
    throw new Error(`同步失败: ${res.status}`)
  }

  const data = await res.json()
  console.log(`[Sync] saved=${data.total_saved}`)
  return data
}

/**
 * 步骤 2: 获取未来 N 分钟内开始的比赛
 */
async function getUpcomingEvents(minutesAhead: number) {
  const res = await fetch(`${API_BASE}/events`)
  const data = await res.json()
  // 接口返回的 enddate 已经是北京时间，直接解析
  const parseTime = (timeStr: string) => new Date(timeStr.replace(' ', 'T'))
  // 获取当前北京时间
  const now = new Date()
  const beijing = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
  const beijingNow = new Date(beijing.getFullYear(), beijing.getMonth(), beijing.getDate(), beijing.getHours(), beijing.getMinutes(), beijing.getSeconds())
  const beijingFuture = new Date(beijingNow.getTime() + minutesAhead * 60 * 1000)
  const upcoming = data.events.filter((event: any) => {
    if (!event.enddate) return false
    const eventTime = parseTime(event.enddate)
    if (isNaN(eventTime.getTime())) return false
    return eventTime > beijingNow && eventTime <= beijingFuture
  })
  console.log(`[Upcoming] ${upcoming.length} events in ${minutesAhead}min (Beijing time)`)
  return upcoming
}

/**
 * 步骤 3: 采集单场比赛数据
 */
async function collectEvent(eventId: string, title: string) {
  console.log(`[Event] ${title}`)

  try {
    // 3.1 同步持仓
    console.log('  sync positions...')
    const syncRes = await fetch(`${API_BASE}/events/${eventId}/sync-positions`, {
      method: 'POST'
    })

    if (!syncRes.ok) {
      console.error(`  [ERR] sync failed: ${syncRes.status}`)
      return { success: false, step: 'sync-positions' }
    }

    const syncData = await syncRes.json()
    console.log(`  positions: ${syncData.saved}`)

    // 3.2 采集用户画像
    console.log('  collect profiles...')
    const collectRes = await fetch(`${API_BASE}/events/${eventId}/collect-top-holders?limit=30`, {
      method: 'POST'
    })

    if (!collectRes.ok) {
      console.error(`  [ERR] collect failed: ${collectRes.status}`)
      return { success: false, step: 'collect-holders' }
    }

    const collectData = await collectRes.json()
    console.log(`  users: ${collectData.success_count}/${collectData.success_count + collectData.fail_count}`)

    return { success: true, syncData, collectData, usersSuccess: collectData.success_count }
  } catch (error) {
    console.error(`  [ERR] exception:`, error)
    return { success: false, error: String(error) }
  }
}

/**
 * 主任务
 * 返回详细的执行结果，用于记录到数据库
 */
export async function runAutoCollect(): Promise<CollectResult> {
  console.log(`\n[AutoCollect] started at ${new Date().toISOString()}`)

  const result: CollectResult = {
    syncEvents: { saved: 0 },
    upcomingCount: 0,
    events: [],
    summary: { total: 0, success: 0, fail: 0, aiSuccess: 0, aiRecommend: 0 }
  }

  try {
    // 步骤 1: 同步比赛列表
    const syncData = await syncEvents()
    result.syncEvents = { saved: syncData.total_saved || 0 }

    // 步骤 2: 获取未来 35 分钟内的比赛
    const upcomingEvents = await getUpcomingEvents(35)
    result.upcomingCount = upcomingEvents.length

    if (upcomingEvents.length === 0) {
      console.log('[AutoCollect] no upcoming events')
      return result
    }

    // 步骤 3: 串行采集每场比赛
    result.summary.total = upcomingEvents.length

    for (let i = 0; i < upcomingEvents.length; i++) {
      const event = upcomingEvents[i]
      console.log(`\n[${i + 1}/${upcomingEvents.length}] ${event.title}`)
      console.log(`   开始时间: ${event.enddate}`)

      const collectResult = await collectEvent(event.event_id, event.title)

      // 记录每场比赛的结果
      const eventResult: CollectResult['events'][0] = {
        eventId: event.event_id,
        title: event.title,
        success: collectResult.success,
        positions: collectResult.syncData?.saved,
        users: collectResult.collectData ? {
          success: collectResult.collectData.success_count,
          fail: collectResult.collectData.fail_count
        } : undefined,
        error: collectResult.error
      }

      if (collectResult.success) {
        result.summary.success++
        // 步骤 4: AI 分析（条件：采集成功且用户画像 >= 10）
        const usersSuccess = collectResult.usersSuccess || 0
        if (usersSuccess >= 10) {
          // 先检查是否已有历史分析，避免重复推送
          try {
            const existingRes = await fetch(`${API_BASE}/events/${event.event_id}/analyze`)
            if (!existingRes.ok) {
              console.log(`  AI: skipped (检查历史失败: HTTP ${existingRes.status})`)
              eventResult.aiAnalysis = { success: false, error: `检查历史失败: HTTP ${existingRes.status}` }
            } else {
              const existingData = await existingRes.json()
              if (existingData.exists === true) {
                console.log(`  AI: skipped (已有分析: ${existingData.result?.recommend ? 'BET' : 'SKIP'})`)
                eventResult.aiAnalysis = {
                  success: true,
                  recommend: existingData.result?.recommend,
                  direction: existingData.result?.direction,
                  cached: true
                }
                // 不增加 aiSuccess 计数，因为是历史数据
              } else if (existingData.exists === false) {
                console.log('  AI analyzing...')
                const aiRes = await fetch(`${API_BASE}/events/${event.event_id}/analyze`, { method: 'POST' })
                if (aiRes.ok) {
                  const aiData = await aiRes.json()
                  const analyze = aiData.result
                  const modelResults = analyze?.results || []
                  const claude = modelResults.find((r: any) => String(r?.modelName || '').toLowerCase().includes('claude'))
                  const decision = claude?.result || analyze?.primary
                  eventResult.aiAnalysis = {
                    success: true,
                    recommend: decision?.recommend,
                    direction: decision?.direction
                  }
                  result.summary.aiSuccess++
                  if (decision?.recommend) {
                    result.summary.aiRecommend++
                    await pushToBark({
                      event_id: event.event_id,
                      event_title: event.title,
                      direction: decision.direction || '',
                      market_type: decision.market_type || '',
                      confidence: decision.confidence || 0,
                      analysis_summary: decision.analysis_summary || '',
                      risk_warning: decision.risk_warning || null
                    })
                  }
                  console.log(`  AI: recommend=${decision?.recommend}, direction=${decision?.direction}`)
                } else {
                  const errData = await aiRes.json().catch(() => ({}))
                  eventResult.aiAnalysis = { success: false, error: errData.error || `HTTP ${aiRes.status}` }
                  console.log(`  AI: failed - ${errData.error || aiRes.status}`)
                }
              }
            }
          } catch (aiErr: any) {
            eventResult.aiAnalysis = { success: false, error: aiErr?.message || String(aiErr) }
            console.log(`  AI: exception - ${aiErr?.message}`)
          }
        } else {
          console.log(`  AI: skipped (users=${usersSuccess}<10)`)
        }
      } else {
        result.summary.fail++
      }

      result.events.push(eventResult)

      // 避免请求过快
      if (i < upcomingEvents.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
    }

    console.log(`[AutoCollect] done: ${result.summary.success}/${result.summary.total} success`)

    return result

  } catch (error) {
    console.error('[AutoCollect] FAILED:', error)
    result.syncEvents.error = String(error)
    return result
  }
}

// 如果直接运行脚本
if (require.main === module) {
  runAutoCollect()
}
