/**
 * 修复套利用户数据脚本
 * 
 * 背景：
 * - 由于 BUG，部分套利用户的 arbitrage_level 被误判为 NORMAL
 * - 同时 active_positions, total_positions, event_ct 被覆盖为 0
 * 
 * 修复逻辑：
 * 1. 找出所有 arbitrage_level = 'NORMAL' 但 active_positions/total_positions/event_ct = 0 的用户
 * 2. 调用新的 detectArbitrage API 重新检测
 * 3. 如果检测结果不是 NORMAL，更新数据库
 */
import getDatabase from '@/database/db'
import { userProfileRepository } from '@/database/repositories/user-profile-repository'

/**
 * 轻量版套利检测 - 只请求第一页，快速判断
 * 如果第一页活跃持仓 > 80，直接判定为 HIGH
 */
async function detectArbitrageFast(traderId: string): Promise<{
  arbitrage_level: 'EXTREME' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NORMAL'
  arbitrage_score: number
  arbitrage_reason: string
}> {
  const url = 'https://data-api.polymarket.com/positions'
  const params = {
    user: traderId,
    limit: '500',
    offset: '0',
  }

  const queryString = new URLSearchParams(params).toString()
  const fullUrl = `${url}?${queryString}`
  const response = await fetch(fullUrl, { signal: AbortSignal.timeout(10000) })
  const data = await response.json()

  let positions: any[] = []
  if (Array.isArray(data)) {
    positions = data
  } else if (typeof data === 'object' && data !== null) {
    positions = data.positions || []
  }

  // 统计活跃持仓（currentValue !== 0）
  const activePositions = positions.filter((p: any) => p.currentValue !== 0).length

  let arbitrageLevel: 'EXTREME' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NORMAL'
  let arbitrageScore: number

  // 第一页就有超过 80 个活跃持仓，判定为 HIGH
  // 如果第一页满 500 条且活跃 > 40，也判定为 HIGH（因为后面还有更多）
  if (activePositions > 80) {
    arbitrageLevel = 'HIGH'
    arbitrageScore = 60
  } else if (positions.length === 500 && activePositions > 40) {
    arbitrageLevel = 'HIGH'
    arbitrageScore = 60
  } else if (activePositions > 40) {
    arbitrageLevel = 'LOW'
    arbitrageScore = 20
  } else {
    arbitrageLevel = 'NORMAL'
    arbitrageScore = 0
  }

  return {
    arbitrage_level: arbitrageLevel,
    arbitrage_score: arbitrageScore,
    arbitrage_reason: `活跃持仓${activePositions}(首页${positions.length}条)`
  }
}

interface FixResult {
  total_checked: number
  fixed: number
  still_normal: number
  failed: number
  duration_ms: number
  fixed_users: Array<{
    trader_id: string
    old_level: string
    new_level: string
    new_score: number
    new_reason: string
  }>
  errors?: Array<{ trader_id: string; error: string }>
}

interface RetryConfig {
  maxRetries: number
  baseDelay: number
  maxDelay: number
}

/**
 * 带重试的套利检测
 */
async function detectArbitrageWithRetry(
  traderId: string,
  retryConfig: RetryConfig = { maxRetries: 3, baseDelay: 2000, maxDelay: 15000 }
): Promise<{ success: boolean; level?: string; score?: number; reason?: string; error?: string }> {
  const shortId = traderId.slice(0, 10)
  const { maxRetries, baseDelay, maxDelay } = retryConfig

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await detectArbitrageFast(traderId)
      return {
        success: true,
        level: result.arbitrage_level,
        score: result.arbitrage_score,
        reason: result.arbitrage_reason
      }
    } catch (error: any) {
      const isRateLimit = error?.message?.includes('429') || error?.message?.includes('rate limit')
      const isTimeout = error?.name === 'AbortError'
      const isNetworkError = error?.message?.includes('fetch') || error?.code === 'ECONNREFUSED'

      if (attempt < maxRetries && (isRateLimit || isTimeout || isNetworkError)) {
        const delay = Math.min(baseDelay * Math.pow(2, attempt), maxDelay)
        const delaySeconds = (delay / 1000).toFixed(1)
        console.log(`[ARBITRAGE-FIX:${shortId}] ${attempt + 1}/${maxRetries} 重试中... 等待 ${delaySeconds}s (${error?.message || 'error'})`)
        await new Promise(resolve => setTimeout(resolve, delay))
        continue
      }

      return { success: false, error: error?.message || String(error) }
    }
  }

  return { success: false, error: 'Max retries exceeded' }
}

/**
 * 执行修复
 * 
 * @param concurrency 并发数，默认 20（轻量版只请求一次 API）
 * @param dryRun 是否只检测不修改，默认 false
 * @param onProgress 进度回调
 */
export async function runArbitrageFix(
  concurrency: number = 20,
  dryRun: boolean = false,
  onProgress?: (progress: { current: number; total: number; fixed: number; failed: number }) => void
): Promise<FixResult> {
  const startTime = Date.now()
  const ts = new Date().toISOString().slice(11, 19)
  console.log(`[ARBITRAGE-FIX] ${ts} ▶ START`)
  console.log(`[ARBITRAGE-FIX] 模式: ${dryRun ? '检测模式（不修改）' : '修复模式'}, 并发数: ${concurrency}`)

  const db = getDatabase()

  // 找出疑似被误判的用户：
  // 1. arbitrage_level = 'NORMAL'
  // 2. active_positions = 0 AND total_positions = 0 AND event_ct = 0
  // 这些用户很可能是因为 Dashboard API 失败导致数据被覆盖
  const suspiciousUsers = db.prepare(`
    SELECT trader_id, arbitrage_level, arbitrage_score, arbitrage_reason,
           active_positions, total_positions, event_ct
    FROM user_profiles
    WHERE arbitrage_level = 'NORMAL'
      AND active_positions = 0
      AND total_positions = 0
      AND event_ct = 0
  `).all() as Array<{
    trader_id: string
    arbitrage_level: string
    arbitrage_score: number
    arbitrage_reason: string
    active_positions: number
    total_positions: number
    event_ct: number
  }>

  console.log(`[ARBITRAGE-FIX] 疑似被误判的用户数: ${suspiciousUsers.length}`)

  if (suspiciousUsers.length === 0) {
    console.log(`[ARBITRAGE-FIX] 没有需要修复的用户`)
    return {
      total_checked: 0,
      fixed: 0,
      still_normal: 0,
      failed: 0,
      duration_ms: Date.now() - startTime,
      fixed_users: []
    }
  }

  let fixedCount = 0
  let stillNormalCount = 0
  let failCount = 0
  const fixedUsers: FixResult['fixed_users'] = []
  const errors: Array<{ trader_id: string; error: string }> = []

  const RETRY_CONFIG = { maxRetries: 3, baseDelay: 2000, maxDelay: 15000 }

  const processUser = async (user: typeof suspiciousUsers[0], index: number): Promise<void> => {
    const { trader_id } = user
    const shortId = trader_id.slice(0, 10)
    const progress = `[${index + 1}/${suspiciousUsers.length}]`

    const result = await detectArbitrageWithRetry(trader_id, RETRY_CONFIG)

    if (!result.success) {
      failCount++
      errors.push({ trader_id, error: result.error || 'unknown error' })
      console.log(`${progress} ✗ ${shortId}... ERROR: ${result.error}`)
      return
    }

    if (result.level === 'NORMAL') {
      stillNormalCount++
      console.log(`${progress} - ${shortId}... 仍为 NORMAL (活跃持仓可能确实很少)`)
      return
    }

    // 检测到套利用户，需要修复
    fixedCount++
    fixedUsers.push({
      trader_id,
      old_level: user.arbitrage_level,
      new_level: result.level!,
      new_score: result.score!,
      new_reason: result.reason!
    })

    if (!dryRun) {
      // 更新数据库
      const updateStmt = db.prepare(`
        UPDATE user_profiles
        SET arbitrage_level = ?,
            arbitrage_score = ?,
            arbitrage_reason = ?,
            last_updated_at = ?
        WHERE trader_id = ?
      `)
      updateStmt.run(
        result.level,
        result.score,
        result.reason,
        new Date().toISOString(),
        trader_id
      )
    }

    console.log(`${progress} ✓ ${shortId}... ${user.arbitrage_level} → ${result.level} (score=${result.score})`)

    onProgress?.({
      current: index + 1,
      total: suspiciousUsers.length,
      fixed: fixedCount,
      failed: failCount
    })
  }

  // 批量处理
  const batchSize = concurrency
  for (let i = 0; i < suspiciousUsers.length; i += batchSize) {
    const batch = suspiciousUsers.slice(i, i + batchSize)
    await Promise.all(
      batch.map((user, j) => processUser(user, i + j))
    )

    // 批次间隔，防止限流
    if (i + batchSize < suspiciousUsers.length) {
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }

  const totalDuration = Date.now() - startTime
  const ts2 = new Date().toISOString().slice(11, 19)
  console.log(`[ARBITRAGE-FIX] ${ts2} ▶ DONE`)
  console.log(`[ARBITRAGE-FIX] 检查: ${suspiciousUsers.length}, 修复: ${fixedCount}, 仍为NORMAL: ${stillNormalCount}, 失败: ${failCount}`)
  console.log(`[ARBITRAGE-FIX] 总耗时: ${totalDuration}ms`)

  if (fixedUsers.length > 0) {
    console.log(`[ARBITRAGE-FIX] 修复的用户:`)
    fixedUsers.forEach(u => {
      console.log(`  - ${u.trader_id.slice(0, 10)}... ${u.old_level} → ${u.new_level} (score=${u.new_score})`)
    })
  }

  if (errors.length > 0) {
    console.log(`[ARBITRAGE-FIX] 失败详情:`, errors.slice(0, 10))
  }

  return {
    total_checked: suspiciousUsers.length,
    fixed: fixedCount,
    still_normal: stillNormalCount,
    failed: failCount,
    duration_ms: totalDuration,
    fixed_users: fixedUsers,
    errors: errors.length > 0 ? errors : undefined
  }
}

// 命令行入口
if (require.main === module) {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const concurrencyArg = args.find(a => a.startsWith('--concurrency='))
  const concurrency = concurrencyArg ? parseInt(concurrencyArg.split('=')[1]) : 5

  console.log(`[ARBITRAGE-FIX] 参数: concurrency=${concurrency}, dryRun=${dryRun}`)
  console.log(`[ARBITRAGE-FIX] 用法: npx tsx scripts/fix-arbitrage-users.ts [--dry-run] [--concurrency=N]`)

  runArbitrageFix(concurrency, dryRun, (p) => {
    if (p.current % 50 === 0 || p.current === p.total) {
      console.log(`[ARBITRAGE-FIX] 进度: ${p.current}/${p.total} | 修复: ${p.fixed} | 失败: ${p.failed}`)
    }
  }).then(result => {
    console.log(`\n[ARBITRAGE-FIX] SUMMARY`)
    console.log(JSON.stringify(result, null, 2))
    process.exit(0)
  }).catch(error => {
    console.error(`[ARBITRAGE-FIX] 脚本执行失败:`, error)
    process.exit(1)
  })
}
