/**
 * 批量刷新 Smart Score 脚本
 * 
 * 功能：
 * - 从数据库读取已有持仓数据，重新计算 smart_score
 * - 不调用外部 API，纯本地计算
 * - 支持并发处理，详细日志输出
 */
import getDatabase from '@/database/db'
import { userSportsProfileRepository } from '@/database/repositories/user-sports-profile-repository'

interface RefreshResult {
  total: number
  success: number
  skipped: number
  failed: number
  duration_ms: number
  errors?: Array<{ trader_id: string; error: string }>
}

/**
 * 刷新单个用户的 Smart Score
 */
function refreshUserSmartScore(traderId: string, traderName: string): { success: boolean; marketsCount: number; error?: string } {
  try {
    // 1. 从数据库获取该用户的 Sports 持仓
    const sportsPositions = userSportsProfileRepository.getSportsPositions(traderId)
    
    if (sportsPositions.length === 0) {
      return { success: true, marketsCount: 0 }
    }
    
    // 2. 重新计算并保存 Sports 画像
    const profiles = userSportsProfileRepository.analyzeAndSaveSportsProfiles(
      traderId,
      traderName,
      sportsPositions
    )
    
    return { success: true, marketsCount: profiles.length }
  } catch (error: any) {
    return { success: false, marketsCount: 0, error: error?.message || String(error) }
  }
}

/**
 * 执行批量刷新
 * 
 * @param concurrency 并发数，默认 50（纯本地计算，可以更高）
 * @param onProgress 进度回调
 */
export async function runSmartScoreRefresh(
  concurrency: number = 50,
  onProgress?: (progress: { current: number; total: number; success: number; skipped: number; failed: number }) => void
): Promise<RefreshResult> {
  const startTime = Date.now()
  const ts = new Date().toISOString().slice(11, 19)
  console.log(`[SMART-SCORE-REFRESH] ${ts} ▶ START`)
  console.log(`[Smart Score Refresh] 纯本地计算模式，并发数: ${concurrency}`)

  const db = getDatabase()

  // 获取所有用户（排除高套利账号）
  const users = db.prepare(`
    SELECT DISTINCT trader_id, trader_name, arbitrage_level 
    FROM user_profiles 
    WHERE arbitrage_level NOT IN ('EXTREME', 'HIGH') OR arbitrage_level IS NULL
  `).all() as { trader_id: string; trader_name: string; arbitrage_level: string | null }[]
  
  const skippedArbitrage = db.prepare(`
    SELECT COUNT(*) as count FROM user_profiles 
    WHERE arbitrage_level IN ('EXTREME', 'HIGH')
  `).get() as { count: number }
  
  console.log(`[Smart Score Refresh] 总用户数: ${users.length}，跳过高套利账号: ${skippedArbitrage.count}`)

  if (users.length === 0) {
    return { total: 0, success: 0, skipped: skippedArbitrage.count, failed: 0, duration_ms: 0 }
  }

  let successCount = 0
  let failCount = 0
  let totalMarkets = 0
  const errors: Array<{ trader_id: string; error: string }> = []

  const processUser = async (user: { trader_id: string; trader_name: string }, index: number): Promise<void> => {
    const { trader_id, trader_name } = user
    const shortId = trader_id.slice(0, 10)
    const progress = `[${index + 1}/${users.length}]`

    const result = refreshUserSmartScore(trader_id, trader_name || '')

    if (result.success) {
      successCount++
      totalMarkets += result.marketsCount
      if (result.marketsCount > 0) {
        console.log(`${progress} ✓ ${shortId}... ${result.marketsCount} 个市场`)
      }
    } else {
      failCount++
      errors.push({ trader_id, error: result.error || 'unknown error' })
      console.log(`${progress} ✗ ${shortId}... ERROR: ${result.error}`)
    }

    onProgress?.({
      current: index + 1,
      total: users.length,
      success: successCount,
      skipped: skippedArbitrage.count,
      failed: failCount
    })
  }

  // 批量处理
  const batchSize = concurrency
  for (let i = 0; i < users.length; i += batchSize) {
    const batch = users.slice(i, i + batchSize)
    await Promise.all(
      batch.map((user, j) => processUser(user, i + j))
    )
  }

  const totalDuration = Date.now() - startTime
  const ts2 = new Date().toISOString().slice(11, 19)
  console.log(`[SMART-SCORE-REFRESH] ${ts2} ▶ DONE`)
  console.log(`[Smart Score Refresh] 成功: ${successCount}, 失败: ${failCount}, 跳过套利: ${skippedArbitrage.count}`)
  console.log(`[Smart Score Refresh] 更新市场画像: ${totalMarkets} 个, 总耗时: ${totalDuration}ms`)
  
  if (errors.length > 0) {
    console.log(`[Smart Score Refresh] 失败详情:`, errors.slice(0, 10))
  }

  return {
    total: users.length,
    success: successCount,
    skipped: skippedArbitrage.count,
    failed: failCount,
    duration_ms: totalDuration,
    errors: errors.length > 0 ? errors : undefined
  }
}

// 直接运行
if (require.main === module) {
  const concurrency = parseInt(process.argv[2] || '50')
  console.log(`[Smart Score Refresh] 启动，并发数: ${concurrency}`)

  runSmartScoreRefresh(concurrency, (p) => {
    if (p.current % 100 === 0 || p.current === p.total) {
      console.log(`[Smart Score Refresh] 进度: ${p.current}/${p.total} | 成功: ${p.success} | 失败: ${p.failed}`)
    }
  }).then(result => {
    console.log(`\n[SMART-SCORE-REFRESH] SUMMARY`)
    console.log(JSON.stringify(result, null, 2))
  }).catch(error => {
    console.error(`[Smart Score Refresh] 脚本执行失败:`, error)
    process.exit(1)
  })
}
