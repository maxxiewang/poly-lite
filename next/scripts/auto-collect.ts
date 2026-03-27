/**
 * 自动采集脚本
 * 数据流程：
 * 1. 同步比赛列表 (POST /api/events/sync)
 * 2. 获取未来 35 分钟内的比赛（直接从数据库读取）
 * 3. 全量同步每场比赛持仓
 * 4. 采集每场比赛 TOP 持仓者画像
 * 5. 筛选有聪明钱持仓的比赛 (≥2人)
 * 6. LLM判断持仓方向是否一致
 * 7. 方向一致的进行AI分析和推送
 */
import { pushToBark, type ModelResult, type Top3Holder } from '@/agent/notify/bark'
import { shouldAnalyzeEvent } from '@/agent/analyzer'
import { eventRepository } from '@/database/repositories/event-repository'

const API_BASE = 'http://localhost:3000/api'

// ============ 日志系统 ============
type LogLevel = 'OK' | 'FAIL' | 'WARN' | 'SKIP' | 'RETRY' | 'INFO'
type LogPhase = 'INIT' | 'SYNC' | 'FILTER' | 'COLLECT' | 'AI' | 'BARK' | 'END' | 'FETCH'

let _runId = '------'

function log(phase: LogPhase, level: LogLevel, msg: string, extra?: Record<string, any>) {
  const ts = new Date().toISOString().slice(11, 23)
  const levelIcon = { OK: '✓', FAIL: '✗', WARN: '⚠', SKIP: '-', RETRY: '↻', INFO: '·' }[level]
  const extraStr = extra ? ' | ' + Object.entries(extra).map(([k, v]) => `${k}=${v}`).join(' ') : ''
  console.log(`[AUTO-COLLECT:${_runId}] ${ts} ${phase.padEnd(7)} ${levelIcon} ${level.padEnd(4)} | ${msg}${extraStr}`)
}

// ============ 请求配置 ============
const REQUEST_CONFIG = {
  timeout: 30000,
  maxRetries: 2,
  retryDelay: 1000,
  aiTimeout: 120000,
}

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

export type AiSkipReason =
  | 'users_insufficient'
  | 'already_analyzed'
  | 'check_failed'
  | 'analyze_failed'
  | 'collect_failed'
  | 'no_smart_money'
  | 'consensus_check_failed'
  | 'no_consensus'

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

async function syncEvents(): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    const res = await fetchWithRetry(
      `${API_BASE}/events/sync?event_type=endingSoon&min_volume=5000`,
      { method: 'POST' },
      { timeout: 60000, label: 'sync-events' }
    )
    if (!res.ok) return { success: false, error: `HTTP ${res.status}` }
    const data = await res.json()
    return { success: true, data }
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) }
  }
}

/**
 * 获取未来指定分钟内即将开始的比赛
 * @param minutesAhead 时间窗口（分钟），默认调用时传入35分钟
 * @returns 成功返回比赛列表，失败返回错误信息
 * 
 * 时间过滤逻辑：
 * - 直接从数据库读取比赛列表（不走 HTTP API，性能更好）
 * - 筛选 enddate 在 (now, now + minutesAhead] 范围内的比赛
 * - 注意：enddate 实际表示比赛开始时间（Poly Market 的字段命名）
 */
function getUpcomingEvents(minutesAhead: number): { success: boolean; events: any[]; error?: string } {
  try {
    // 1. 直接从数据库获取所有比赛（无需 HTTP 调用）
    const allEvents = eventRepository.getAllSportsEvents()

    // 2. 时间解析函数：处理多种时间格式
    // 支持格式: "2024-03-27 10:00:00" 或 "2024-03-27T10:00:00Z"
    const parseTime = (timeStr: string) => {
      if (!timeStr) return new Date(NaN)
      // 统一转换为 ISO 格式: "2024-03-27T10:00:00Z"
      const normalized = timeStr.replace(' ', 'T').replace(/Z$/, '') + 'Z'
      return new Date(normalized)
    }

    // 3. 计算时间窗口
    const now = new Date()
    const future = new Date(now.getTime() + minutesAhead * 60 * 1000)

    // 4. 筛选未来 minutesAhead 分钟内的比赛
    const upcoming = allEvents.filter((event: any) => {
      if (!event.enddate) return false
      const eventTime = parseTime(event.enddate)
      if (isNaN(eventTime.getTime())) return false
      // 只保留: 当前时间 < 比赛时间 <= 未来时间
      return eventTime > now && eventTime <= future
    })

    return { success: true, events: upcoming }
  } catch (err: any) {
    return { success: false, events: [], error: err?.message || String(err) }
  }
}

async function syncEventPositions(eventId: string, title: string, index: string) {
  const shortTitle = title.length > 30 ? title.slice(0, 30) + '...' : title
  const label = `[${index}] ${shortTitle}`
  try {
    const syncRes = await fetchWithRetry(
      `${API_BASE}/events/${eventId}/sync-positions`,
      { method: 'POST' },
      { timeout: 45000, label: `${eventId}/sync-positions` }
    )
    if (!syncRes.ok) {
      log('SYNC', 'FAIL', label, { step: 'sync-positions', http: syncRes.status })
      return { success: false, step: 'sync-positions' }
    }
    const syncData = await syncRes.json()
    log('SYNC', 'OK', label, { saved: syncData.saved })
    return { success: true, syncData }
  } catch (error: any) {
    log('SYNC', 'FAIL', label, { err: error?.message || String(error) })
    return { success: false, error: String(error) }
  }
}

async function collectEventHolders(eventId: string, title: string, index: string) {
  const shortTitle = title.length > 30 ? title.slice(0, 30) + '...' : title
  const label = `[${index}] ${shortTitle}`
  try {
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
    log('COLLECT', 'OK', label, { users: `${collectData.success_count}/${collectData.success_count + collectData.fail_count}` })
    return { success: true, collectData, usersSuccess: collectData.success_count }
  } catch (error: any) {
    log('COLLECT', 'FAIL', label, { err: error?.message || String(error) })
    return { success: false, error: String(error) }
  }
}

export async function runAutoCollect(): Promise<CollectResult> {
  const runId = Date.now().toString().slice(-6)
  _runId = runId

  const cst = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  log('INIT', 'INFO', `START | 北京 ${cst}`)

  const result: CollectResult = {
    runId,
    syncEvents: { saved: 0 },
    upcomingCount: 0,
    events: [],
    summary: {
      total: 0, success: 0, fail: 0, aiSuccess: 0, aiRecommend: 0,
      aiSkipped: { users_insufficient: 0, already_analyzed: 0, check_failed: 0, analyze_failed: 0, collect_failed: 0, no_smart_money: 0, consensus_check_failed: 0, no_consensus: 0 }
    }
  }

  const syncResult = await syncEvents()
  if (syncResult.success) {
    result.syncEvents = { saved: syncResult.data?.total_saved || 0 }
    log('SYNC', 'OK', 'events synced', { saved: syncResult.data?.total_saved })
  } else {
    result.syncEvents = { saved: 0, error: syncResult.error }
    log('SYNC', 'WARN', 'sync failed, using existing data', { err: syncResult.error })
  }

  const upcomingResult = getUpcomingEvents(35)
  if (!upcomingResult.success) {
    log('FILTER', 'FAIL', 'get upcoming failed', { err: upcomingResult.error })
    result.syncEvents.error = (result.syncEvents.error ? result.syncEvents.error + '; ' : '') + `getUpcoming: ${upcomingResult.error}`
    return result
  }

  const upcomingEvents = upcomingResult.events
  result.upcomingCount = upcomingEvents.length
  log('FILTER', 'OK', '即将开始的比赛', { found: upcomingEvents.length, total: syncResult.data?.total_saved || '?' })

  if (upcomingEvents.length === 0) {
    log('END', 'INFO', 'no 即将开始的比赛')
    return result
  }

  log('FILTER', 'OK', '即将开始的比赛 to collect', { count: upcomingEvents.length })
  result.summary.total = upcomingEvents.length

  // 步骤 3: 串行同步所有比赛持仓
  log('SYNC', 'INFO', 'starting positions sync for all events')
  const syncResults = new Map<string, { success: boolean; saved?: number; error?: string }>()

  for (let i = 0; i < upcomingEvents.length; i++) {
    const event = upcomingEvents[i]
    const index = `${i + 1}/${upcomingEvents.length}`
    try {
      const res = await syncEventPositions(event.event_id, event.title || '', index)
      syncResults.set(event.event_id, { success: res.success, saved: res.syncData?.saved, error: res.error })
    } catch (err: any) {
      syncResults.set(event.event_id, { success: false, error: err?.message })
    }
    if (i < upcomingEvents.length - 1) await new Promise(r => setTimeout(r, 1000))
  }

  const syncSuccessCount = Array.from(syncResults.values()).filter(r => r.success).length
  log('SYNC', 'INFO', 'positions sync completed', { success: `${syncSuccessCount}/${upcomingEvents.length}` })

  // 步骤 4: 串行采集所有比赛 TOP 持仓者画像
  log('COLLECT', 'INFO', 'starting holders collection for all events')
  const collectResults = new Map<string, { success: boolean; usersSuccess?: number; error?: string }>()

  for (let i = 0; i < upcomingEvents.length; i++) {
    const event = upcomingEvents[i]
    const index = `${i + 1}/${upcomingEvents.length}`
    const syncRes = syncResults.get(event.event_id)
    if (!syncRes?.success) {
      log('COLLECT', 'SKIP', `[${index}]`, { reason: 'sync_failed', event: event.event_id })
      collectResults.set(event.event_id, { success: false, error: 'sync_failed' })
      continue
    }
    try {
      const res = await collectEventHolders(event.event_id, event.title || '', index)
      collectResults.set(event.event_id, { success: res.success, usersSuccess: res.usersSuccess, error: res.error })
      if (res.success) result.summary.success++
    } catch (err: any) {
      collectResults.set(event.event_id, { success: false, error: err?.message })
    }
    if (i < upcomingEvents.length - 1) await new Promise(r => setTimeout(r, 2000))
  }

  // 步骤 5: AI 分析和推送
  log('AI', 'INFO', 'starting AI analysis for all events')

  for (let i = 0; i < upcomingEvents.length; i++) {
    const event = upcomingEvents[i]
    const index = `${i + 1}/${upcomingEvents.length}`
    const shortTitle = event.title?.length > 25 ? event.title.slice(0, 25) + '...' : (event.title || 'Unknown')
    const syncRes = syncResults.get(event.event_id)
    const collectRes = collectResults.get(event.event_id)

    const eventResult: CollectResult['events'][0] = {
      eventId: event.event_id,
      title: event.title,
      success: collectRes?.success ?? false,
      positions: syncRes?.saved,
      users: collectRes?.usersSuccess !== undefined ? { success: collectRes.usersSuccess, fail: 0 } : undefined,
      error: collectRes?.error || syncRes?.error
    }

    const label = `[${index}] ${shortTitle}`

    if (!collectRes?.success) {
      result.summary.fail++
      result.summary.aiSkipped.collect_failed++
      eventResult.aiAnalysis = { skipReason: 'collect_failed', success: false }
      result.events.push(eventResult)
      continue
    }

    const usersSuccess = collectRes.usersSuccess || 0
    if (usersSuccess >= 0) {
      try {
        const analyzerResult = await shouldAnalyzeEvent(event.event_id, event.title || '')
        if (!analyzerResult.shouldAnalyze) {
          log('AI', 'SKIP', label, { reason: analyzerResult.reason, smartMoneyCount: analyzerResult.smartMoneyCount })
          if (analyzerResult.reason.includes('持仓人数不足')) {
            eventResult.aiAnalysis = { success: false, skipReason: 'no_smart_money' }
            result.summary.aiSkipped.no_smart_money++
          } else if (analyzerResult.reason.includes('共识检查失败')) {
            eventResult.aiAnalysis = { success: false, skipReason: 'consensus_check_failed' }
            result.summary.aiSkipped.consensus_check_failed++
          } else {
            eventResult.aiAnalysis = { success: false, skipReason: 'no_consensus' }
            result.summary.aiSkipped.no_consensus++
          }
          result.events.push(eventResult)
          continue
        }
        log('AI', 'INFO', label, { status: 'consensus_passed', direction: analyzerResult.consensusDirection, smartMoneyCount: analyzerResult.smartMoneyCount })
      } catch (analyzerError: any) {
        log('AI', 'WARN', label, { step: 'consensus_check', err: analyzerError?.message })
      }

      try {
        const existingRes = await fetchWithRetry(`${API_BASE}/events/${event.event_id}/analyze`, {}, { timeout: 15000, label: `${event.event_id}/analyze-check` })
        if (!existingRes.ok) {
          log('AI', 'WARN', label, { skip: 'check_failed', http: existingRes.status })
          eventResult.aiAnalysis = { success: false, error: `check failed: HTTP ${existingRes.status}`, skipReason: 'check_failed' }
          result.summary.aiSkipped.check_failed++
        } else {
          const existingData = await existingRes.json()
          if (existingData.exists === true) {
            log('AI', 'SKIP', label, { reason: 'already_analyzed', cached: existingData.result?.recommend ? 'BET' : 'SKIP' })
            eventResult.aiAnalysis = { success: true, recommend: existingData.result?.recommend, direction: existingData.result?.direction, cached: true, skipReason: 'already_analyzed' }
            result.summary.aiSkipped.already_analyzed++
          } else if (existingData.exists === false) {
            log('AI', 'INFO', label, { status: 'analyzing' })
            const aiRes = await fetchWithRetry(`${API_BASE}/events/${event.event_id}/analyze`, { method: 'POST' }, { timeout: REQUEST_CONFIG.aiTimeout, label: `${event.event_id}/analyze-post` })
            if (aiRes.ok) {
              const aiData = await aiRes.json()
              const analyze = aiData.result
              const modelResults = analyze?.results || []
              const R1Main = modelResults.find((r: any) => String(r?.modelName || '').toLowerCase().includes('minimax'))
              const decision = R1Main?.result || analyze?.primary
              eventResult.aiAnalysis = { success: true, recommend: decision?.recommend, direction: decision?.direction }
              result.summary.aiSuccess++

              if (decision?.recommend) {
                result.summary.aiRecommend++
                const top3Holders: Top3Holder[] = (analyze?.top3 || []).map((p: any) => ({
                  trader_name: p.trader_name || 'Unknown',
                  direction: p.direction,
                  current_value: p.current_value,
                  smart_score: p.smart_score ?? null
                }))
                let priceInfo = undefined
                try {
                  const priceRes = await fetchWithRetry(`${API_BASE}/events/${event.event_id}/prices`, {}, { timeout: 15000, maxRetries: 1, label: `${event.event_id}/prices` })
                  if (priceRes.ok) {
                    const priceData = await priceRes.json()
                    if (priceData.market) {
                      priceInfo = { question: priceData.market.question, outcomes: priceData.market.outcomes, prices: priceData.market.prices?.map((p: string) => parseFloat(p)) || [] }
                    }
                  }
                } catch (priceErr: any) {
                  log('AI', 'WARN', label, { step: 'get_price', err: priceErr?.message })
                }
                const convertedResults = modelResults.map(convertToModelResult)
                let pushed = false
                try {
                  pushed = await pushToBark({
                    event_id: event.event_id, event_title: event.title, volume: event.volume,
                    direction: decision.direction || '', market_type: decision.market_type || '',
                    confidence: decision.confidence || 0, analysis_summary: decision.analysis_summary || '',
                    risk_warning: decision.risk_warning || null, price_info: priceInfo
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
    result.events.push(eventResult)
  }

  const { summary } = result
  const skipReasons = summary.aiSkipped
  log('END', 'OK', 'completed', {
    upcoming: result.upcomingCount, withSmartMoney: summary.total, collect: `${summary.success}/${summary.total}`,
    ai: summary.aiSuccess, recommend: summary.aiRecommend,
    skip_no_smart: skipReasons.no_smart_money || undefined,
    skip_no_consensus: skipReasons.no_consensus || undefined,
    skip_consensus_fail: skipReasons.consensus_check_failed || undefined,
    skip_users: skipReasons.users_insufficient || undefined,
    skip_cached: skipReasons.already_analyzed || undefined,
    skip_fail: (skipReasons.check_failed + skipReasons.analyze_failed + skipReasons.collect_failed) || undefined
  })

  log('END', 'INFO', `DONE | runId=${runId}`)

  return result
}

if (require.main === module) {
  runAutoCollect().then(result => {
    console.log(`\n[AUTO-COLLECT:${result.runId}] SUMMARY`)
    console.log(JSON.stringify(result.summary, null, 2))
  })
}
