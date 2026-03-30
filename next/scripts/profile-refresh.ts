/**
 * 用户画像刷新脚本
 * 直接调用，避免 HTTP 请求问题
 */
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'
import { collectAndCalculateSmartScore } from '@/services/user-collector'

export interface RefreshProgress {
  current: number
  total: number
  success: number
  failed: number
  currentUser?: string
}

export interface RefreshResult {
  total: number
  success: number
  failed: number
  duration_ms: number
  errors?: Array<{ trader_id: string; error: string }>
  market?: string
}

/**
 * 执行用户画像刷新
 * @param onProgress 进度回调
 */
export async function runProfileRefresh(
  onProgress?: (progress: RefreshProgress) => void
): Promise<RefreshResult> {
  const startTime = Date.now()
  const ts = new Date().toISOString().slice(11, 19)
  console.log(`[PROFILE-REFRESH] ${ts} ▶ START | minScore>=60`)
  // 1. 获取 SKILLED 及以上的用户（去重）
  console.log(`[PROFILE-REFRESH] querying users...`)
  const profiles = userSportsProfileRepository.getAllSportsProfiles({ minScore: 60 })
  const traderIds = Array.from(new Set(profiles.map(p => p.trader_id)))
  console.log(`[PROFILE-REFRESH] pending | ${traderIds.length} users`)
  if (traderIds.length === 0) {
    return { total: 0, success: 0, failed: 0, duration_ms: Date.now() - startTime }
  }
  // 2. 逐个采集（添加延迟避免 429 限流）
  const DELAY_MS = 500 // 每个用户之间间隔 500ms
  let successCount = 0
  let failCount = 0
  const errors: Array<{ trader_id: string; error: string }> = []
  for (let i = 0; i < traderIds.length; i++) {
    const traderId = traderIds[i]
    const progress = `[${i + 1}/${traderIds.length}]`
    const userStartTime = Date.now()
    // 回调进度
    onProgress?.({
      current: i + 1,
      total: traderIds.length,
      success: successCount,
      failed: failCount,
      currentUser: traderId
    })
    // 请求间隔，避免触发 API 限流
    if (i > 0) {
      await new Promise(resolve => setTimeout(resolve, DELAY_MS))
    }
    try {
      const result = await collectAndCalculateSmartScore(traderId, { skipArbitrageCheck: true })
      const userDuration = Date.now() - userStartTime
      if (result.status === 'success' || result.status === 'skipped') {
        successCount++
        console.log(`${progress} ✓ ${traderId.slice(0, 10)}... ${result.status} (${userDuration}ms)`)
      } else {
        failCount++
        errors.push({ trader_id: traderId, error: result.message || 'failed' })
        console.log(`${progress} ✗ ${traderId.slice(0, 10)}... ${result.message || 'failed'} (${userDuration}ms)`)
      }
    } catch (err: any) {
      const userDuration = Date.now() - userStartTime
      const errMsg = err?.message || String(err)
      console.log(`${progress} ✗ ${traderId.slice(0, 10)}... ERROR: ${errMsg} (${userDuration}ms)`)
      errors.push({ trader_id: traderId, error: errMsg })
      failCount++
    }
  }
  const totalDuration = Date.now() - startTime
  const ts2 = new Date().toISOString().slice(11, 19)
  console.log(`[PROFILE-REFRESH] ${ts2} ▶ DONE | success=${successCount} fail=${failCount} duration=${totalDuration}ms`)
  if (errors.length > 0) console.log(`[PROFILE-REFRESH] errors:`, errors.slice(0, 5))
  return {
    total: traderIds.length,
    success: successCount,
    failed: failCount,
    duration_ms: totalDuration,
    errors: errors.length > 0 ? errors : undefined
  }
}

/**
 * 执行指定市场的用户画像刷新
 * @param market 市场名称（如 'NFL', 'NBA'），不传则刷新所有市场
 * @param onProgress 进度回调
 */
export async function runProfileRefreshByMarket(
  market?: string,
  onProgress?: (progress: RefreshProgress) => void
): Promise<RefreshResult> {
  const startTime = Date.now()
  const ts = new Date().toISOString().slice(11, 19)
  console.log(`[PROFILE-REFRESH] ${ts} ▶ START | market=${market || 'all'}`)
  
  // 1. 获取 SKILLED 及以上的用户（去重）
  const queryOptions: { minScore: number; market?: string } = { minScore: 60 }
  if (market) {
    queryOptions.market = market
    console.log(`[PROFILE-REFRESH] querying market=${market}`)
  } else {
    console.log(`[PROFILE-REFRESH] querying all markets`)
  }
  
  const profiles = userSportsProfileRepository.getAllSportsProfiles(queryOptions)
  const traderIds = Array.from(new Set(profiles.map(p => p.trader_id)))
  console.log(`[PROFILE-REFRESH] pending | ${traderIds.length} users`)
  
  if (traderIds.length === 0) {
    return { 
      total: 0, 
      success: 0, 
      failed: 0, 
      duration_ms: Date.now() - startTime,
      market
    }
  }
  
  // 2. 逐个采集（添加延迟避免 429 限流）
  const DELAY_MS = 500
  let successCount = 0
  let failCount = 0
  const errors: Array<{ trader_id: string; error: string }> = []
  
  for (let i = 0; i < traderIds.length; i++) {
    const traderId = traderIds[i]
    const progress = `[${i + 1}/${traderIds.length}]`
    const userStartTime = Date.now()
    
    // 回调进度
    onProgress?.({
      current: i + 1,
      total: traderIds.length,
      success: successCount,
      failed: failCount,
      currentUser: traderId
    })
    
    // 请求间隔，避免触发 API 限流
    if (i > 0) {
      await new Promise(resolve => setTimeout(resolve, DELAY_MS))
    }
    
    try {
      const result = await collectAndCalculateSmartScore(traderId, { skipArbitrageCheck: true })
      const userDuration = Date.now() - userStartTime
      if (result.status === 'success' || result.status === 'skipped') {
        successCount++
        console.log(`${progress} ✓ ${traderId.slice(0, 10)}... ${result.status} (${userDuration}ms)`)
      } else {
        failCount++
        errors.push({ trader_id: traderId, error: result.message || 'failed' })
        console.log(`${progress} ✗ ${traderId.slice(0, 10)}... ${result.message || 'failed'} (${userDuration}ms)`)
      }
    } catch (err: any) {
      const userDuration = Date.now() - userStartTime
      const errMsg = err?.message || String(err)
      console.log(`${progress} ✗ ${traderId.slice(0, 10)}... ERROR: ${errMsg} (${userDuration}ms)`)
      errors.push({ trader_id: traderId, error: errMsg })
      failCount++
    }
  }

  const totalDuration = Date.now() - startTime
  const ts2 = new Date().toISOString().slice(11, 19)
  console.log(`[PROFILE-REFRESH] ${ts2} ▶ DONE | success=${successCount} fail=${failCount} duration=${totalDuration}ms`)
  if (errors.length > 0) console.log(`[PROFILE-REFRESH] errors:`, errors.slice(0, 5))

  return {
    total: traderIds.length,
    success: successCount,
    failed: failCount,
    duration_ms: totalDuration,
    errors: errors.length > 0 ? errors : undefined,
    market
  }
}

// 如果直接运行脚本
if (require.main === module) {
  runProfileRefresh((p) => {
    if (p.current % 10 === 0) console.log(`[PROFILE-REFRESH] progress | ${p.current}/${p.total}`)
  }).then(result => console.log('[PROFILE-REFRESH] result:', result))
}
