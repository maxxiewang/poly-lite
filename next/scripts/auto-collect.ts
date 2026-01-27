/**
 * 自动采集脚本
 * 数据流程：
 * 1. 同步比赛列表 (POST /api/events/sync)
 * 2. 获取未来 60 分钟内的比赛
 * 3. 对每场比赛采集持仓和用户画像
 */
import { pushToBark, type ModelResult, type Top3Holder } from '@/agent/notify/bark'

const API_BASE = 'http://localhost:3000/api'

// 统一日志格式: [AC:eventId] TAG message
function createLogger(eventId: string) {
  const prefix = `[AC:${eventId}]`
  return {
    info: (tag: string, msg: string) => console.log(`${prefix} ${tag} ${msg}`),
    warn: (tag: string, msg: string) => console.log(`${prefix} ${tag} ⚠️ ${msg}`),
    error: (tag: string, msg: string) => console.log(`${prefix} ${tag} ❌ ${msg}`),
    success: (tag: string, msg: string) => console.log(`${prefix} ${tag} ✓ ${msg}`),
  }
}

/**
 * 将 POST /api/events/[id]/analyze 返回的 ProviderResult 转换为 pushToBark 需要的 ModelResult
 * POST 返回: { modelName, result: { recommend, direction, ... }, durationMs }
 * pushToBark 期望: { model_name, recommend, direction, ... }
 */
function convertToModelResult(apiResult: any): ModelResult {
  return {
    model_name: apiResult.modelName || apiResult.model_name || 'unknown',
    recommend: apiResult.result?.recommend ?? apiResult.recommend ?? false,
    direction: apiResult.result?.direction ?? apiResult.direction ?? '',
    confidence: apiResult.result?.confidence ?? apiResult.confidence ?? 0,
    market_type: apiResult.result?.market_type ?? apiResult.market_type ?? '',
    analysis_summary: apiResult.result?.analysis_summary ?? apiResult.analysis_summary ?? '',
    risk_warning: apiResult.result?.risk_warning ?? apiResult.risk_warning ?? '',
    created_at: apiResult.created_at || new Date().toISOString(),
    duration_ms: apiResult.durationMs ?? apiResult.duration_ms ?? 0,
  }
}

// AI 跳过原因枚举
export type AiSkipReason =
  | 'users_insufficient'  // 用户画像数量不足
  | 'already_analyzed'    // 已有历史分析
  | 'check_failed'        // 检查历史失败
  | 'analyze_failed'      // 分析请求失败
  | 'collect_failed'      // 采集失败，未进入AI流程

// 执行结果（用于返回给调度器记录）
export interface CollectResult {
  runId: string
  syncEvents: { saved: number; error?: string }
  upcomingCount: number
  events: Array<{
    eventId: string
    title: string
    success: boolean
    positions?: number
    users?: { success: number; fail: number }
    aiAnalysis?: {
      success: boolean
      recommend?: boolean
      direction?: string
      error?: string
      cached?: boolean
      skipReason?: AiSkipReason
    }
    error?: string
  }>
  summary: {
    total: number
    success: number
    fail: number
    aiSuccess: number
    aiRecommend: number
    aiSkipped: {
      users_insufficient: number
      already_analyzed: number
      check_failed: number
      analyze_failed: number
      collect_failed: number
    }
  }
}

/**
 * 步骤 1: 同步比赛列表
 */
async function syncEvents() {
  const res = await fetch(`${API_BASE}/events/sync?event_type=endingSoon&min_volume=10000`, {
    method: 'POST'
  })

  if (!res.ok) {
    throw new Error(`sync failed: HTTP ${res.status}`)
  }

  return await res.json()
}

/**
 * 步骤 2: 获取未来 N 分钟内开始的比赛
 */
async function getUpcomingEvents(minutesAhead: number) {
  const res = await fetch(`${API_BASE}/events`)
  const data = await res.json()
  // API 返回原始 UTC 时间，直接用 UTC 比较，无需时区转换
  const parseTime = (timeStr: string) => {
    if (!timeStr) return new Date(NaN)
    // 统一格式：确保有 Z 后缀表示 UTC
    const normalized = timeStr.replace(' ', 'T').replace(/Z$/, '') + 'Z'
    return new Date(normalized)
  }
  // 直接用 UTC 时间比较
  const now = new Date()
  const future = new Date(now.getTime() + minutesAhead * 60 * 1000)
  const upcoming = data.events.filter((event: any) => {
    if (!event.enddate) return false
    const eventTime = parseTime(event.enddate)
    if (isNaN(eventTime.getTime())) return false
    return eventTime > now && eventTime <= future
  })
  return upcoming
}

/**
 * 步骤 3: 采集单场比赛数据
 */
async function collectEvent(eventId: string, title: string, index: string) {
  const log = createLogger(eventId)
  const shortTitle = title.length > 30 ? title.slice(0, 30) + '...' : title
  const tag = `[${index}]`

  try {
    // 3.1 同步持仓
    const syncRes = await fetch(`${API_BASE}/events/${eventId}/sync-positions`, {
      method: 'POST'
    })

    if (!syncRes.ok) {
      log.error(tag, `${shortTitle} | sync-positions failed: HTTP ${syncRes.status}`)
      return { success: false, step: 'sync-positions' }
    }

    const syncData = await syncRes.json()

    // 3.2 采集用户画像
    const collectRes = await fetch(`${API_BASE}/events/${eventId}/collect-top-holders?limit=30`, {
      method: 'POST'
    })

    if (!collectRes.ok) {
      log.error(tag, `${shortTitle} | collect-holders failed: HTTP ${collectRes.status}`)
      return { success: false, step: 'collect-holders' }
    }

    const collectData = await collectRes.json()
    log.success(tag, `${shortTitle} | pos=${syncData.saved} users=${collectData.success_count}/${collectData.success_count + collectData.fail_count}`)

    return { success: true, syncData, collectData, usersSuccess: collectData.success_count }
  } catch (error) {
    log.error(tag, `${shortTitle} | exception: ${error}`)
    return { success: false, error: String(error) }
  }
}

/**
 * 主任务
 * 返回详细的执行结果，用于记录到数据库
 */
export async function runAutoCollect(): Promise<CollectResult> {
  const runId = Date.now().toString().slice(-6)
  console.log(`[AutoCollect:${runId}] START pid=${process.pid}`)

  const result: CollectResult = {
    runId,
    syncEvents: { saved: 0 },
    upcomingCount: 0,
    events: [],
    summary: {
      total: 0,
      success: 0,
      fail: 0,
      aiSuccess: 0,
      aiRecommend: 0,
      aiSkipped: {
        users_insufficient: 0,
        already_analyzed: 0,
        check_failed: 0,
        analyze_failed: 0,
        collect_failed: 0,
      }
    }
  }

  try {
    // 步骤 1: 同步比赛列表
    console.log(`[AutoCollect:${runId}] SYNC fetching events...`)
    const syncData = await syncEvents()
    result.syncEvents = { saved: syncData.total_saved || 0 }
    console.log(`[AutoCollect:${runId}] SYNC ✓ saved=${syncData.total_saved}`)

    // 步骤 2: 获取未来 35 分钟内的比赛
    console.log(`[AutoCollect:${runId}] FILTER fetching upcoming events...`)
    const upcomingEvents = await getUpcomingEvents(35)
    result.upcomingCount = upcomingEvents.length
    console.log(`[AutoCollect:${runId}] FILTER ${upcomingEvents.length}/${syncData.total_saved || 0} events in next 35min`)

    if (upcomingEvents.length === 0) {
      console.log(`[AutoCollect:${runId}] END no upcoming events`)
      return result
    }

    // 步骤 3: 串行采集每场比赛
    result.summary.total = upcomingEvents.length

    for (let i = 0; i < upcomingEvents.length; i++) {
      const event = upcomingEvents[i]
      const index = `${i + 1}/${upcomingEvents.length}`
      const shortTitle = event.title.length > 25 ? event.title.slice(0, 25) + '...' : event.title
      const collectResult = await collectEvent(event.event_id, event.title, index)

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
          const log = createLogger(event.event_id)
          // 先检查是否已有历史分析，避免重复推送
          try {
            const existingRes = await fetch(`${API_BASE}/events/${event.event_id}/analyze`)
            if (!existingRes.ok) {
              log.warn(`[${index}]`, `${shortTitle} | AI skip: check_failed (HTTP ${existingRes.status})`)
              eventResult.aiAnalysis = { success: false, error: `check failed: HTTP ${existingRes.status}`, skipReason: 'check_failed' }
              result.summary.aiSkipped.check_failed++
            } else {
              const existingData = await existingRes.json()
              if (existingData.exists === true) {
                log.info(`[${index}]`, `${shortTitle} | AI skip: already_analyzed (${existingData.result?.recommend ? 'BET' : 'SKIP'})`)
                eventResult.aiAnalysis = {
                  success: true,
                  recommend: existingData.result?.recommend,
                  direction: existingData.result?.direction,
                  cached: true,
                  skipReason: 'already_analyzed'
                }
                result.summary.aiSkipped.already_analyzed++
              } else if (existingData.exists === false) {
                log.info(`[${index}]`, `${shortTitle} | AI analyzing...`)
                const aiRes = await fetch(`${API_BASE}/events/${event.event_id}/analyze`, { method: 'POST' })
                if (aiRes.ok) {
                  const aiData = await aiRes.json()
                  const analyze = aiData.result
                  const modelResults = analyze?.results || []
                  // Bark是否推送的判断逻辑，注意这后面是转为小写了
                  const R1Main = modelResults.find((r: any) => String(r?.modelName || '').toLowerCase().includes('minimax'))
                  const decision = R1Main?.result || analyze?.primary
                  eventResult.aiAnalysis = {
                    success: true,
                    recommend: decision?.recommend,
                    direction: decision?.direction
                  }
                  result.summary.aiSuccess++

                  if (decision?.recommend) {
                    result.summary.aiRecommend++
                    // 从AI分析结果中获取TOP3持仓数据
                    const top3Holders: Top3Holder[] = (analyze?.top3 || []).map((p: any) => ({
                      trader_name: p.trader_name || 'Unknown',
                      direction: p.direction,
                      current_value: p.current_value,
                      smart_score: p.smart_score ?? null
                    }))
                    // 获取价格信息
                    let priceInfo = undefined
                    try {
                      const priceRes = await fetch(`${API_BASE}/events/${event.event_id}/prices`)
                      if (priceRes.ok) {
                        const priceData = await priceRes.json()
                        if (priceData.market) {
                          priceInfo = {
                            question: priceData.market.question,
                            outcomes: priceData.market.outcomes,
                            prices: priceData.market.prices?.map((p: string) => parseFloat(p)) || []
                          }
                        }
                      }
                    } catch (priceErr) {
                      console.warn(`[${index}]`, `${shortTitle} | 获取价格失败:`, priceErr)
                    }
                    // 转换 POST 返回的 ProviderResult 为 pushToBark 需要的 ModelResult 格式
                    const convertedResults = modelResults.map(convertToModelResult)
                    const pushed = await pushToBark({
                      event_id: event.event_id,
                      event_title: event.title,
                      volume: event.volume,
                      direction: decision.direction || '',
                      market_type: decision.market_type || '',
                      confidence: decision.confidence || 0,
                      analysis_summary: decision.analysis_summary || '',
                      risk_warning: decision.risk_warning || null,
                      price_info: priceInfo
                    }, convertedResults, top3Holders)
                    log.success(`[${index}]`, `${shortTitle} | AI: BET ${decision.direction} conf=${decision.confidence} bark=${pushed ? 'sent' : 'skip'}`)
                  } else {
                    log.info(`[${index}]`, `${shortTitle} | AI: SKIP (not recommended)`)
                  }
                } else {
                  const errData = await aiRes.json().catch(() => ({}))
                  const errMsg = errData.error || `HTTP ${aiRes.status}`
                  log.error(`[${index}]`, `${shortTitle} | AI skip: analyze_failed (${errMsg})`)
                  eventResult.aiAnalysis = { success: false, error: errMsg, skipReason: 'analyze_failed' }
                  result.summary.aiSkipped.analyze_failed++
                }
              }
            }
          } catch (aiErr: any) {
            const errMsg = aiErr?.message || String(aiErr)
            log.error(`[${index}]`, `${shortTitle} | AI skip: exception (${errMsg})`)
            eventResult.aiAnalysis = { success: false, error: errMsg, skipReason: 'analyze_failed' }
            result.summary.aiSkipped.analyze_failed++
          }
        } else {
          const log = createLogger(event.event_id)
          log.info(`[${index}]`, `${shortTitle} | AI skip: users_insufficient (${usersSuccess}<10)`)
          eventResult.aiAnalysis = { skipReason: 'users_insufficient', success: false }
          result.summary.aiSkipped.users_insufficient++
        }
      } else {
        result.summary.fail++
        result.summary.aiSkipped.collect_failed++
        eventResult.aiAnalysis = { skipReason: 'collect_failed', success: false }
      }
      result.events.push(eventResult)

      // 避免请求过快
      if (i < upcomingEvents.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 2000))
      }
    }

    // 输出汇总
    const { summary } = result
    const skipSummary = Object.entries(summary.aiSkipped)
      .filter(([, v]) => v > 0)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ')

    console.log(`[AutoCollect:${runId}] END collect=${summary.success}/${summary.total} ai=${summary.aiSuccess} recommend=${summary.aiRecommend} | skip: ${skipSummary || 'none'}`)

    return result

  } catch (error) {
    console.log(`[AutoCollect:${runId}] FATAL ${error}`)
    result.syncEvents.error = String(error)
    return result
  }
}

// 如果直接运行脚本
if (require.main === module) {
  runAutoCollect().then(result => {
    console.log(`\n[Summary] runId=${result.runId}`)
    console.log(JSON.stringify(result.summary, null, 2))
  })
}
