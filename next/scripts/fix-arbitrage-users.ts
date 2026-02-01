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
import { detectArbitrage } from '@/utils/arbitrage-detector'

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
      const result = await detectArbitrage(traderId)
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
        console.log(`[Fix:${shortId}] ${attempt + 1}/${maxRetries} 重试中... 等待 ${delaySeconds}s (${error?.message || 'error'})`)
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
 * @param concurrency 并发数，默认 5（比 PNL 刷新少，因为这个 API 更重）
 * @param dryRun 是否只检测不修改，默认 false
 * @param onProgress 进度回调
 */
export async function runArbitrageFix(
  concurrency: number = 5,
  dryRun: boolean = false,
  onProgress?: (progress: { current: number; total: number; fixed: number; failed: number }) => void
): Promise<FixResult> {
  const startTime = Date.now()
  console.log(`[Arbitrage Fix] ========== 开始执行 ==========`)
  console.log(`[Arbitrage Fix] 模式: ${dryRun ? '检测模式（不修改）' : '修复模式'}, 并发数: ${concurrency}`)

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

  console.log(`[Arbitrage Fix] 疑似被误判的用户数: ${suspiciousUsers.length}`)

  if (suspiciousUsers.length === 0) {
    console.log(`[Arbitrage Fix] 没有需要修复的用户`)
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
  console.log(`[Arbitrage Fix] ========== 完成 ==========`)
  console.log(`[Arbitrage Fix] 检查: ${suspiciousUsers.length}, 修复: ${fixedCount}, 仍为NORMAL: ${stillNormalCount}, 失败: ${failCount}`)
  console.log(`[Arbitrage Fix] 总耗时: ${totalDuration}ms`)

  if (fixedUsers.length > 0) {
    console.log(`[Arbitrage Fix] 修复的用户:`)
    fixedUsers.forEach(u => {
      console.log(`  - ${u.trader_id.slice(0, 10)}... ${u.old_level} → ${u.new_level} (score=${u.new_score})`)
    })
  }

  if (errors.length > 0) {
    console.log(`[Arbitrage Fix] 失败详情:`, errors.slice(0, 10))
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

  console.log(`[Arbitrage Fix] 参数: concurrency=${concurrency}, dryRun=${dryRun}`)
  console.log(`[Arbitrage Fix] 用法: npx tsx scripts/fix-arbitrage-users.ts [--dry-run] [--concurrency=N]`)

  runArbitrageFix(concurrency, dryRun, (p) => {
    if (p.current % 50 === 0 || p.current === p.total) {
      console.log(`[Arbitrage Fix] 进度: ${p.current}/${p.total} | 修复: ${p.fixed} | 失败: ${p.failed}`)
    }
  }).then(result => {
    console.log(`\n[Arbitrage Fix] ========== 最终结果 ==========`)
    console.log(JSON.stringify(result, null, 2))
    process.exit(0)
  }).catch(error => {
    console.error(`[Arbitrage Fix] 脚本执行失败:`, error)
    process.exit(1)
  })
}
