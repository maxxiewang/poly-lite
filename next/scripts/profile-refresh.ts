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
  console.log(`[ProfileRefresh] ========== 开始执行 ==========`)
  // 1. 获取 SKILLED 及以上的用户（去重）
  console.log(`[ProfileRefresh] 查询 minScore>=60 的用户...`)
  const profiles = userSportsProfileRepository.getAllSportsProfiles({ minScore: 60 })
  const traderIds = Array.from(new Set(profiles.map(p => p.trader_id)))
  console.log(`[ProfileRefresh] 待刷新用户数: ${traderIds.length}`)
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
      const result = await collectAndCalculateSmartScore(traderId)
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
  console.log(`[ProfileRefresh] ========== 完成 ==========`)
  console.log(`[ProfileRefresh] 成功: ${successCount}, 失败: ${failCount}, 总耗时: ${totalDuration}ms`)
  if (errors.length > 0) {
    console.log(`[ProfileRefresh] 失败详情:`, errors.slice(0, 5))
  }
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
  console.log(`[ProfileRefreshByMarket] ========== 开始执行 ==========`)
  
  // 1. 获取 SKILLED 及以上的用户（去重）
  const queryOptions: { minScore: number; market?: string } = { minScore: 60 }
  if (market) {
    queryOptions.market = market
    console.log(`[ProfileRefreshByMarket] 查询市场: ${market}, minScore>=60`)
  } else {
    console.log(`[ProfileRefreshByMarket] 查询所有市场, minScore>=60`)
  }
  
  const profiles = userSportsProfileRepository.getAllSportsProfiles(queryOptions)
  const traderIds = Array.from(new Set(profiles.map(p => p.trader_id)))
  console.log(`[ProfileRefreshByMarket] 待刷新用户数: ${traderIds.length}`)
  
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
      const result = await collectAndCalculateSmartScore(traderId)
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
  console.log(`[ProfileRefreshByMarket] ========== 完成 ==========`)
  console.log(`[ProfileRefreshByMarket] 成功: ${successCount}, 失败: ${failCount}, 总耗时: ${totalDuration}ms`)
  if (errors.length > 0) {
    console.log(`[ProfileRefreshByMarket] 失败详情:`, errors.slice(0, 5))
  }
  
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
    if (p.current % 10 === 0) {
      console.log(`进度: ${p.current}/${p.total}`)
    }
  }).then(result => {
    console.log('结果:', result)
  })
}
