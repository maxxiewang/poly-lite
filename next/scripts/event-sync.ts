/**
 * 比赛列表同步任务
 * 高频同步 Polymarket 比赛数据，确保不遗漏高交易量比赛
 * 
 * 执行频率：每 2 分钟
 * 筛选条件：endingSoon + min_volume=5000
 */

const API_BASE = 'http://localhost:3000/api'

// ============ 日志系统 ============
type LogLevel = 'OK' | 'FAIL' | 'WARN' | 'INFO'
type LogPhase = 'START' | 'SYNC' | 'CHECK' | 'END'

function log(phase: LogPhase, level: LogLevel, msg: string, extra?: Record<string, any>) {
  const ts = new Date().toISOString().slice(11, 23)
  const levelIcon = { OK: '✓', FAIL: '✗', WARN: '⚠', INFO: '·' }[level]
  const extraStr = extra ? ' | ' + Object.entries(extra).map(([k, v]) => `${k}=${v}`).join(' ') : ''
  console.log(`[EVENT-SYNC] ${ts} ${phase.padEnd(6)} ${levelIcon} ${level.padEnd(4)} | ${msg}${extraStr}`)
}

// ============ 请求配置 ============
const REQUEST_CONFIG = {
  timeout: 60000,
  maxRetries: 3,
  retryDelay: 1000,
}

async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  config: { timeout?: number; maxRetries?: number; retryDelay?: number; label?: string } = {}
): Promise<Response> {
  const timeout = config.timeout ?? REQUEST_CONFIG.timeout
  const maxRetries = config.maxRetries ?? REQUEST_CONFIG.maxRetries
  const retryDelay = config.retryDelay ?? REQUEST_CONFIG.retryDelay
  const label = config.label || url

  let lastError: Error | null = null

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), timeout)

    try {
      const res = await fetch(url, { ...options, signal: controller.signal })
      clearTimeout(timeoutId)

      if (res.status >= 500 && attempt < maxRetries) {
        log('SYNC', 'WARN', `${label} retry ${attempt + 1}/${maxRetries}`, { http: res.status })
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
        log('SYNC', 'WARN', `${label} retry ${attempt + 1}/${maxRetries}`, { reason: isTimeout ? 'timeout' : 'network' })
        await new Promise(r => setTimeout(r, retryDelay * (attempt + 1)))
        continue
      }
      throw err
    }
  }
  throw lastError || new Error('fetchWithRetry failed')
}

// ============ 同步结果接口 ============
export interface SyncResult {
  runId: string
  success: boolean
  saved: number
  updated: number
  newEvents: Array<{
    event_id: string
    title: string
    volume: number
  }>
  durationMs: number
  error?: string
}

/**
 * 同步比赛列表
 * 返回 { success, saved, newEvents, error? }
 */
async function syncEvents(): Promise<{ success: boolean; saved: number; updated: number; events?: any[]; error?: string }> {
  try {
    const res = await fetchWithRetry(
      `${API_BASE}/events/sync?event_type=endingSoon&min_volume=5000`,
      { method: 'POST' },
      { timeout: 60000, label: 'sync-events' }
    )

    if (!res.ok) {
      return { success: false, saved: 0, updated: 0, error: `HTTP ${res.status}` }
    }

    const data = await res.json()
    return {
      success: true,
      saved: data.total_saved || 0,
      updated: data.total_updated || 0,
      events: data.events || [],
    }
  } catch (err: any) {
    return { success: false, saved: 0, updated: 0, error: err?.message || String(err) }
  }
}

/**
 * 主任务：同步比赛列表
 */
export async function runEventSync(): Promise<SyncResult> {
  const startTime = Date.now()
  const runId = Date.now().toString().slice(-6)

  const cst = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  console.log(`[EVENT-SYNC] ========== 开始同步 | ${cst} ==========`)
  log('START', 'INFO', `BEGIN`)

  const result: SyncResult = {
    runId,
    success: false,
    saved: 0,
    updated: 0,
    newEvents: [],
    durationMs: 0,
  }

  // 执行同步
  const syncResult = await syncEvents()
  result.durationMs = Date.now() - startTime

  if (!syncResult.success) {
    result.error = syncResult.error
    log('SYNC', 'FAIL', 'sync failed', { err: syncResult.error })
    console.log(`[EVENT-SYNC] ========== 同步失败 ==========`)
    return result
  }

  result.success = true
  result.saved = syncResult.saved
  result.updated = syncResult.updated
  result.newEvents = (syncResult.events || [])
    .filter((e: any) => e.is_new || e.was_created)  // 只保留新增的比赛
    .map((e: any) => ({
      event_id: e.event_id,
      title: e.title,
      volume: e.volume,
    }))

  const newCount = result.newEvents.length

  if (newCount > 0) {
    log('SYNC', 'OK', `saved=${result.saved} updated=${result.updated} NEW=${newCount}`, {
      new: newCount,
      events: result.newEvents.map(e => e.title.substring(0, 20)).join('; ')
    })
  } else {
    log('SYNC', 'OK', `saved=${result.saved} updated=${result.updated}`, { new: 0 })
  }

  log('END', 'OK', `completed in ${result.durationMs}ms`)
  console.log(`[EVENT-SYNC] ========== 同步完成 ==========`)

  return result
}

// 如果直接运行脚本
if (require.main === module) {
  runEventSync().then(result => {
    console.log(`\n=== RESULT ===`)
    console.log(JSON.stringify(result, null, 2))
    process.exit(result.success ? 0 : 1)
  })
}
