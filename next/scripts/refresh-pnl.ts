/**
 * 批量刷新用户 Leaderboard PNL 数据脚本
 * 
 * 功能：
 * - 获取所有用户的 sports_pnl 和 overall_pnl
 * - 防止 API 限流：请求间隔 + 指数退避重试
 * - 详细的日志输出
 */
import getDatabase from '@/database/db'
import { userProfileRepository } from '@/database/repositories/user-profile-repository'

interface RefreshPnlResult {
  total: number
  success: number
  failed: number
  duration_ms: number
  errors?: Array<{ trader_id: string; error: string }>
}

interface RetryConfig {
  maxRetries: number
  baseDelay: number
  maxDelay: number
}

/**
 * 获取用户的 Leaderboard PNL 数据
 * 带重试机制
 */
async function getLeaderboardPnlWithRetry(
  traderId: string,
  retryConfig: RetryConfig = { maxRetries: 3, baseDelay: 1000, maxDelay: 10000 }
): Promise<{ sports_pnl: number; overall_pnl: number; success: boolean; error?: string }> {
  const shortId = traderId.slice(0, 10)
  const { maxRetries, baseDelay, maxDelay } = retryConfig

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 10000)

      const sportsUrl = `https://data-api.polymarket.com/v1/leaderboard?category=SPORTS&timePeriod=ALL&orderBy=PNL&limit=25&user=${traderId}`
      const overallUrl = `https://data-api.polymarket.com/v1/leaderboard?category=OVERALL&timePeriod=ALL&orderBy=PNL&limit=25&user=${traderId}`

      const [sportsResponse, overallResponse] = await Promise.all([
        fetch(sportsUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            'Accept': 'application/json',
          },
          signal: controller.signal,
        }),
        fetch(overallUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            'Accept': 'application/json',
          },
          signal: controller.signal,
        }),
      ])

      clearTimeout(timeoutId)

      let sportsPnl = 0
      let overallPnl = 0

      if (sportsResponse.ok) {
        const sportsData = await sportsResponse.json()
        if (Array.isArray(sportsData) && sportsData.length > 0) {
          sportsPnl = Math.floor(sportsData[0].pnl || 0)
        }
      }

      if (overallResponse.ok) {
        const overallData = await overallResponse.json()
        if (Array.isArray(overallData) && overallData.length > 0) {
          overallPnl = Math.floor(overallData[0].pnl || 0)
        }
      }

      return { sports_pnl: sportsPnl, overall_pnl: overallPnl, success: true }
    } catch (error: any) {
      const isRateLimit = error?.message?.includes('429') || error?.message?.includes('rate limit')
      const isTimeout = error?.name === 'AbortError'
      const isNetworkError = error?.message?.includes('fetch') || error?.code === 'ECONNREFUSED'

      if (attempt < maxRetries && (isRateLimit || isTimeout || isNetworkError)) {
        const delay = Math.min(baseDelay * Math.pow(2, attempt), maxDelay)
        const delaySeconds = (delay / 1000).toFixed(1)
        console.log(`[PNL:${shortId}] ${attempt + 1}/${maxRetries} 重试中... 等待 ${delaySeconds}s (${error?.message || 'error'})`)
        await new Promise(resolve => setTimeout(resolve, delay))
        continue
      }

      return { sports_pnl: 0, overall_pnl: 0, success: false, error: error?.message || String(error) }
    }
  }

  return { sports_pnl: 0, overall_pnl: 0, success: false, error: 'Max retries exceeded' }
}

/**
 * 执行批量刷新（全量更新，支持并发）
 * 
 * @param concurrency 并发数，默认 10
 * @param onProgress 进度回调
 */
export async function runPnlRefresh(
  concurrency: number = 10,
  onProgress?: (progress: { current: number; total: number; success: number; failed: number; currentUser?: string }) => void
): Promise<RefreshPnlResult> {
  const startTime = Date.now()
  const ts = new Date().toISOString().slice(11, 19)
  console.log(`[PNL-REFRESH] ${ts} ▶ START | concurrency=${concurrency}`)
  console.log(`[PNL-REFRESH] 全量更新所有用户，并发数: ${concurrency}`)

  const db = getDatabase()

  const users = db.prepare('SELECT DISTINCT trader_id FROM user_profiles').all() as { trader_id: string }[]
  console.log(`[PNL-REFRESH] 总用户数: ${users.length}`)

  if (users.length === 0) {
    return { total: 0, success: 0, failed: 0, duration_ms: 0 }
  }

  let successCount = 0
  let failCount = 0
  const errors: Array<{ trader_id: string; error: string }> = []

  const RETRY_CONFIG = { maxRetries: 3, baseDelay: 2000, maxDelay: 15000 }

  const processUser = async (user: { trader_id: string }, index: number): Promise<void> => {
    const { trader_id } = user
    const shortId = trader_id.slice(0, 10)
    const progress = `[${index + 1}/${users.length}]`
    const userStartTime = Date.now()

    const result = await getLeaderboardPnlWithRetry(trader_id, RETRY_CONFIG)
    const userDuration = Date.now() - userStartTime

    if (result.success) {
      userProfileRepository.saveUserProfile({
        trader_id,
        sports_pnl: result.sports_pnl,
        overall_pnl: result.overall_pnl
      })
      successCount++
      console.log(`${progress} ✓ ${shortId}... sports=${result.sports_pnl}, overall=${result.overall_pnl} (${userDuration}ms)`)
    } else {
      failCount++
      errors.push({ trader_id: trader_id, error: result.error || 'unknown error' })
      console.log(`${progress} ✗ ${shortId}... ERROR: ${result.error} (${userDuration}ms)`)
    }

    onProgress?.({
      current: index + 1,
      total: users.length,
      success: successCount,
      failed: failCount,
      currentUser: trader_id
    })
  }

  const processBatch = async (batch: { trader_id: string }[], startIndex: number): Promise<void> => {
    await Promise.all(
      batch.map((user, i) => processUser(user, startIndex + i))
    )
  }

  const batchSize = concurrency
  for (let i = 0; i < users.length; i += batchSize) {
    const batch = users.slice(i, i + batchSize)
    await processBatch(batch, i)
    
    if (i + batchSize < users.length) {
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }

  const totalDuration = Date.now() - startTime
  const ts2 = new Date().toISOString().slice(11, 19)
  console.log(`[PNL-REFRESH] ${ts2} ▶ DONE`)
  console.log(`[PNL-REFRESH] 成功: ${successCount}, 失败: ${failCount}, 总耗时: ${totalDuration}ms`)
  if (errors.length > 0) {
    console.log(`[PNL-REFRESH] 失败详情:`, errors.slice(0, 10))
  }

  return {
    total: users.length,
    success: successCount,
    failed: failCount,
    duration_ms: totalDuration,
    errors: errors.length > 0 ? errors : undefined
  }
}

if (require.main === module) {
  const concurrency = parseInt(process.argv[2] || '10')
  console.log(`[PNL-REFRESH] 全量更新模式，并发数: ${concurrency}`)

  runPnlRefresh(concurrency, (p) => {
    if (p.current % 100 === 0 || p.current === p.total) {
      console.log(`[PNL-REFRESH] 进度: ${p.current}/${p.total} | 成功: ${p.success} | 失败: ${p.failed}`)
    }
  }).then(result => {
    console.log(`\n[PNL-REFRESH] SUMMARY`)
    console.log(JSON.stringify(result, null, 2))
  }).catch(error => {
    console.error(`[PNL-REFRESH] 脚本执行失败:`, error)
    process.exit(1)
  })
}
