/**
 * 自动采集脚本
 * 数据流程：
 * 1. 同步比赛列表 (POST /api/events/sync)
 * 2. 获取未来 35 分钟内的比赛
 * 3. 筛选有聪明钱持仓的比赛 (≥2人)
 * 4. 对每场比赛采集持仓和用户画像
 * 5. LLM判断持仓方向是否一致
 * 6. 方向一致的进行AI分析和推送
 */
import { pushToBark, type ModelResult, type Top3Holder } from '@/agent/notify/bark'
import { smartMoneyPositionRepository } from '@/database/repositories/smart-money-position-repository'
import { shouldAnalyzeEvent } from '@/agent/analyzer'

const API_BASE = 'http://localhost:3000/api'

// ============ 日志系统 ============
type LogLevel = 'OK' | 'FAIL' | 'WARN' | 'SKIP' | 'RETRY' | 'INFO'
type LogPhase = 'INIT' | 'SYNC' | 'FILTER' | 'COLLECT' | 'AI' | 'BARK' | 'END' | 'FETCH'

let _runId = '------'

function log(phase: LogPhase, level: LogLevel, msg: string, extra?: Record<string, any>) {
  const ts = new Date().toISOString().slice(11, 23) // HH:mm:ss.SSS
  const levelIcon = { OK: '✓', FAIL: '✗', WARN: '⚠', SKIP: '-', RETRY: '↻', INFO: '·' }[level]
  const extraStr = extra ? ' | ' + Object.entries(extra).map(([k, v]) => `${k}=${v}`).join(' ') : ''
  console.log(`[AC:${_runId}] ${ts} ${phase.padEnd(7)} ${levelIcon} ${level.padEnd(4)} | ${msg}${extraStr}`)
}

// ============ 请求配置 ============
const REQUEST_CONFIG = {
  timeout: 30000,      // 默认超时 30 秒
  maxRetries: 2,       // 最大重试次数
  retryDelay: 1000,    // 重试间隔基数（毫秒），实际为 delay * (attempt + 1)
  aiTimeout: 120000,   // AI 分析超时 120 秒（模型推理较慢）
}

/**
 * 带超时和重试的 fetch 封装
 */
async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  config: { timeout?: number; maxRetries?: number; retryDelay?: number; label?: string } = {}
): Promise<Response> {
  const timeout = config.timeout ?? REQUEST_CONFIG.timeout
  const maxRetries = config.maxRetries ?? REQUEST_CONFIG.maxRetries
  const retryDelay = config.retryDelay ?? REQUEST_CONFIG.retryDelay
  const label = config.label || url.split('/').slice(-2).join('/')

  let lastError: Error | null = null

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeout)

    try {
      const res = await fetch(url, { ...options, signal: controller.signal })
      clearTimeout(timeoutId)

      if (res.status >= 500 && attempt < maxRetries) {
        log('FETCH', 'RETRY', label, { http: res.status, attempt: `${attempt + 1}/${maxRetries}` })
        await new Promise(r => setTimeout(r, retryDelay * (attempt + 1)))
        continue
      }
      return res
    } catch (err: any) {
      clearTimeout(timeoutId)
      lastError = err
      const isTimeout = err.name === 'AbortError'
      const isNetworkError = err.message?.includes('fetch') || err.code === 'ECONNREFUSED'

      if ((isTimeout || isNetworkError) && attempt < maxRetries) {
        log('FETCH', 'RETRY', label, { reason: isTimeout ? 'timeout' : 'network', attempt: `${attempt + 1}/${maxRetries}` })
        await new Promise(r => setTimeout(r, retryDelay * (attempt + 1)))
        continue
      }
      throw err
    }
  }
  throw lastError || new Error('fetchWithRetry failed')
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
  | 'no_smart_money'      // 无聪明钱持仓或人数不足
  | 'consensus_check_failed' // 共识检查失败
  | 'no_consensus'        // 持仓方向不一致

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
      no_smart_money: number
      consensus_check_failed: number
      no_consensus: number
    }
  }
}

/**
 * 步骤 1: 同步比赛列表
 * 返回 { success, data?, error? }
 */
async function syncEvents(): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    const res = await fetchWithRetry(
      `${API_BASE}/events/sync?event_type=endingSoon&min_volume=5000`,
      { method: 'POST' },
      { timeout: 60000, label: 'sync-events' }
    )

    if (!res.ok) {
      return { success: false, error: `HTTP ${res.status}` }
    }

    const data = await res.json()
    return { success: true, data }
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) }
  }
}

/**
 * 步骤 2: 获取未来 N 分钟内开始的比赛
 * 返回 { success, events, error? }
 */
async function getUpcomingEvents(minutesAhead: number): Promise<{ success: boolean; events: any[]; error?: string }> {
  try {
    const res = await fetchWithRetry(
      `${API_BASE}/events`,
      {},
      { label: 'get-events' }
    )
    if (!res.ok) {
      return { success: false, events: [], error: `HTTP ${res.status}` }
    }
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
    return { success: true, events: upcoming }
  } catch (err: any) {
    return { success: false, events: [], error: err?.message || String(err) }
  }
}

/**
 * 步骤 2.5: 筛选有聪明钱持仓的比赛
 * 返回有持仓的比赛列表，并记录无持仓的比赛
 */
function filterEventsWithSmartMoney(
  events: any[],
  minCount: number = 2
): { filtered: any[]; skipped: Array<{ eventId: string; title: string; count: number }> } {
  const filtered: any[] = []
  const skipped: Array<{ eventId: string; title: string; count: number }> = []

  for (const event of events) {
    const positions = smartMoneyPositionRepository.getByEventId(event.event_id)
    
    if (positions.length >= minCount) {
      filtered.push(event)
    } else {
      skipped.push({
        eventId: event.event_id,
        title: event.title || 'Unknown',
        count: positions.length
      })
    }
  }

  return { filtered, skipped }
}

/**
 * 步骤 3: 采集单场比赛数据
 */
async function collectEvent(eventId: string, title: string, index: string) {
  const shortTitle = title.length > 30 ? title.slice(0, 30) + '...' : title
  const label = `[${index}] ${shortTitle}`

  try {
    // 3.1 同步持仓
    const syncRes = await fetchWithRetry(
      `${API_BASE}/events/${eventId}/sync-positions`,
      { method: 'POST' },
      { timeout: 45000, label: `${eventId}/sync-positions` }
    )

    if (!syncRes.ok) {
      log('COLLECT', 'FAIL', label, { step: 'sync-positions', http: syncRes.status })
      return { success: false, step: 'sync-positions' }
    }

    const syncData = await syncRes.json()

    // 3.2 采集用户画像
    const collectRes = await fetchWithRetry(
      `${API_BASE}/events/${eventId}/collect-top-holders?limit=30`,
      { method: 'POST' },
      { timeout: 60000, label: `${eventId}/collect-holders` }
    )

    if (!collectRes.ok) {
      log('COLLECT', 'FAIL', label, { step: 'collect-holders', http: collectRes.status })
      return { success: false, step: 'collect-holders' }
    }

    const collectData = await collectRes.json()
    log('COLLECT', 'OK', label, { pos: syncData.saved, users: `${collectData.success_count}/${collectData.success_count + collectData.fail_count}` })

    return { success: true, syncData, collectData, usersSuccess: collectData.success_count }
  } catch (error: any) {
    log('COLLECT', 'FAIL', label, { err: error?.message || String(error) })
    return { success: false, error: String(error) }
  }
}

/**
 * 主任务
 * 返回详细的执行结果，用于记录到数据库
 */
export async function runAutoCollect(): Promise<CollectResult> {
  const runId = Date.now().toString().slice(-6)
  _runId = runId

  const cst = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  console.log(`=`.repeat(50))
  console.log(`========== 开始执行 AutoCollect [${runId}] | 北京时间: ${cst} ==========`)

  log('INIT', 'INFO', `START`)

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
        no_smart_money: 0,
        consensus_check_failed: 0,
        no_consensus: 0,
      }
    }
  }

  // 步骤 1: 同步比赛列表（失败不中断，继续尝试获取已有数据）
  const syncResult = await syncEvents()
  if (syncResult.success) {
    result.syncEvents = { saved: syncResult.data?.total_saved || 0 }
    log('SYNC', 'OK', 'events synced', { saved: syncResult.data?.total_saved })
  } else {
    result.syncEvents = { saved: 0, error: syncResult.error }
    log('SYNC', 'WARN', 'sync failed, using existing data', { err: syncResult.error })
  }

  // 步骤 2: 获取未来 35 分钟内的比赛
  const upcomingResult = await getUpcomingEvents(35)
  if (!upcomingResult.success) {
    log('FILTER', 'FAIL', 'get upcoming failed', { err: upcomingResult.error })
    result.syncEvents.error = (result.syncEvents.error ? result.syncEvents.error + '; ' : '') + `getUpcoming: ${upcomingResult.error}`
    return result
  }

  const upcomingEvents = upcomingResult.events
  result.upcomingCount = upcomingEvents.length
  log('FILTER', 'OK', 'upcoming events', { found: upcomingEvents.length, total: syncResult.data?.total_saved || '?' })

  if (upcomingEvents.length === 0) {
    log('END', 'INFO', 'no upcoming events')
    return result
  }

  // 步骤 2.5: 筛选有聪明钱持仓的比赛（≥2人）
  const { filtered: eventsWithSmartMoney, skipped: noSmartMoneyEvents } = filterEventsWithSmartMoney(upcomingEvents, 2)
  
  if (noSmartMoneyEvents.length > 0) {
    log('FILTER', 'SKIP', `${noSmartMoneyEvents.length} events without smart money`, { 
      events: noSmartMoneyEvents.map(e => e.title.substring(0, 20)) 
    })
    // 记录到结果中
    for (const skipped of noSmartMoneyEvents) {
      result.events.push({
        eventId: skipped.eventId,
        title: skipped.title,
        success: true,
        aiAnalysis: { success: false, skipReason: 'no_smart_money' }
      })
      result.summary.aiSkipped.no_smart_money++
    }
  }

  if (eventsWithSmartMoney.length === 0) {
    log('END', 'INFO', 'no events with smart money')
    return result
  }

  log('FILTER', 'OK', `${eventsWithSmartMoney.length} events with smart money`, { 
    total: upcomingEvents.length, 
    withSmartMoney: eventsWithSmartMoney.length 
  })

  // 步骤 3: 串行采集有聪明钱持仓的比赛
  result.summary.total = eventsWithSmartMoney.length

  for (let i = 0; i < eventsWithSmartMoney.length; i++) {
    const event = eventsWithSmartMoney[i]
    const index = `${i + 1}/${eventsWithSmartMoney.length}`
    const shortTitle = event.title?.length > 25 ? event.title.slice(0, 25) + '...' : (event.title || 'Unknown')

    // 为每个事件的处理添加外层 try-catch，确保单个事件异常不会中断整个循环
    try {
      const collectResult = await collectEvent(event.event_id, event.title || '', index)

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

      const label = `[${index}] ${shortTitle}`

      if (collectResult.success) {
        result.summary.success++
        const usersSuccess = collectResult.usersSuccess || 0
        if (usersSuccess >= 0) {
          // 步骤 3.5: 共识检查 - LLM判断持仓方向是否一致
          try {
            const analyzerResult = await shouldAnalyzeEvent(event.event_id, event.title || '')
            
            if (!analyzerResult.shouldAnalyze) {
              log('AI', 'SKIP', label, { 
                reason: analyzerResult.reason,
                smartMoneyCount: analyzerResult.smartMoneyCount
              })
              
              // 判断跳过原因类型
              if (analyzerResult.reason.includes('持仓人数不足')) {
                eventResult.aiAnalysis = { success: false, skipReason: 'no_smart_money' }
                result.summary.aiSkipped.no_smart_money++
              } else if (analyzerResult.reason.includes('共识检查失败')) {
                eventResult.aiAnalysis = { success: false, skipReason: 'consensus_check_failed' }
                result.summary.aiSkipped.consensus_check_failed++
              } else {
                eventResult.aiAnalysis = { 
                  success: false, 
                  skipReason: 'no_consensus',
                }
                result.summary.aiSkipped.no_consensus++
              }
              
              result.events.push(eventResult)
              continue  // 跳过后续 AI 分析，处理下一场比赛
            }
            
            log('AI', 'INFO', label, { 
              status: 'consensus_passed',
              direction: analyzerResult.consensusDirection,
              smartMoneyCount: analyzerResult.smartMoneyCount
            })
          } catch (analyzerError: any) {
            log('AI', 'WARN', label, { 
              step: 'consensus_check', 
              err: analyzerError?.message 
            })
            // 共识检查异常时，保守处理：继续进行AI分析
          }
          
          // 步骤 4: AI 分析（条件：采集成功且通过共识检查）
          // 先检查是否已有历史分析，避免重复推送
          try {
            const existingRes = await fetchWithRetry(
              `${API_BASE}/events/${event.event_id}/analyze`,
              {},
              { timeout: 15000, label: `${event.event_id}/analyze-check` }
            )
            if (!existingRes.ok) {
              log('AI', 'WARN', label, { skip: 'check_failed', http: existingRes.status })
              eventResult.aiAnalysis = { success: false, error: `check failed: HTTP ${existingRes.status}`, skipReason: 'check_failed' }
              result.summary.aiSkipped.check_failed++
            } else {
              const existingData = await existingRes.json()
              if (existingData.exists === true) {
                log('AI', 'SKIP', label, { reason: 'already_analyzed', cached: existingData.result?.recommend ? 'BET' : 'SKIP' })
                eventResult.aiAnalysis = {
                  success: true,
                  recommend: existingData.result?.recommend,
                  direction: existingData.result?.direction,
                  cached: true,
                  skipReason: 'already_analyzed'
                }
                result.summary.aiSkipped.already_analyzed++
              } else if (existingData.exists === false) {
                log('AI', 'INFO', label, { status: 'analyzing' })
                const aiRes = await fetchWithRetry(
                  `${API_BASE}/events/${event.event_id}/analyze`,
                  { method: 'POST' },
                  { timeout: REQUEST_CONFIG.aiTimeout, label: `${event.event_id}/analyze-post` }
                )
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
                      const priceRes = await fetchWithRetry(
                        `${API_BASE}/events/${event.event_id}/prices`,
                        {},
                        { timeout: 15000, maxRetries: 1, label: `${event.event_id}/prices` }
                      )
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
                    } catch (priceErr: any) {
                      log('AI', 'WARN', label, { step: 'get_price', err: priceErr?.message })
                    }
                    // 转换 POST 返回的 ProviderResult 为 pushToBark 需要的 ModelResult 格式
                    const convertedResults = modelResults.map(convertToModelResult)
                    // pushToBark 也需要 try-catch，避免推送失败影响后续事件
                    let pushed = false
                    try {
                      pushed = await pushToBark({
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
                    } catch (barkErr: any) {
                      log('BARK', 'WARN', label, { err: barkErr?.message })
                    }
                    log('AI', 'OK', label, { decision: 'BET', dir: decision.direction, conf: decision.confidence, bark: pushed ? 'sent' : 'skip' })
                  } else {
                    log('AI', 'OK', label, { decision: 'SKIP', reason: 'not_recommended' })
                  }
                } else {
                  const errData = await aiRes.json().catch(() => ({}))
                  const errMsg = errData.error || `HTTP ${aiRes.status}`
                  log('AI', 'FAIL', label, { skip: 'analyze_failed', err: errMsg })
                  eventResult.aiAnalysis = { success: false, error: errMsg, skipReason: 'analyze_failed' }
                  result.summary.aiSkipped.analyze_failed++
                }
              }
            }
          } catch (aiErr: any) {
            log('AI', 'FAIL', label, { skip: 'exception', err: aiErr?.message })
            eventResult.aiAnalysis = { success: false, error: aiErr?.message, skipReason: 'analyze_failed' }
            result.summary.aiSkipped.analyze_failed++
          }
        } else {
          log('AI', 'SKIP', label, { reason: 'users_insufficient', users: usersSuccess })
          eventResult.aiAnalysis = { skipReason: 'users_insufficient', success: false }
          result.summary.aiSkipped.users_insufficient++
        }
      } else {
        result.summary.fail++
        result.summary.aiSkipped.collect_failed++
        eventResult.aiAnalysis = { skipReason: 'collect_failed', success: false }
      }
      result.events.push(eventResult)
    } catch (eventErr: any) {
      // 单个事件处理异常，记录并继续下一个
      log('COLLECT', 'FAIL', `[${index}] ${shortTitle}`, { err: eventErr?.message, type: 'exception' })
      result.events.push({
        eventId: event.event_id,
        title: event.title || 'Unknown',
        success: false,
        error: `exception: ${eventErr?.message}`,
        aiAnalysis: { skipReason: 'collect_failed', success: false }
      })
      result.summary.fail++
      result.summary.aiSkipped.collect_failed++
    }

    // 避免请求过快
    if (i < eventsWithSmartMoney.length - 1) {
      await new Promise(resolve => setTimeout(resolve, 2000))
    }
  }

  // 输出汇总
  const { summary } = result
  const skipReasons = summary.aiSkipped
  log('END', 'OK', 'completed', {
    upcoming: result.upcomingCount,
    withSmartMoney: summary.total,
    collect: `${summary.success}/${summary.total}`,
    ai: summary.aiSuccess,
    recommend: summary.aiRecommend,
    skip_no_smart: skipReasons.no_smart_money || undefined,
    skip_no_consensus: skipReasons.no_consensus || undefined,
    skip_consensus_fail: skipReasons.consensus_check_failed || undefined,
    skip_users: skipReasons.users_insufficient || undefined,
    skip_cached: skipReasons.already_analyzed || undefined,
    skip_fail: (skipReasons.check_failed + skipReasons.analyze_failed + skipReasons.collect_failed) || undefined
  })

  // 打印结束标识
  const endCst = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  console.log(`=`.repeat(50))
  console.log(`========== 执行完毕 AutoCollect [${runId}] | 北京时间: ${endCst} ==========`)

  return result
}

// 如果直接运行脚本
if (require.main === module) {
  runAutoCollect().then(result => {
    console.log(`\n=== SUMMARY runId=${result.runId} ===`)
    console.log(JSON.stringify(result.summary, null, 2))
  })
}
