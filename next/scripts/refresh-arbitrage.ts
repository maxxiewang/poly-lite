/**
 * 批量刷新用户套利检测数据脚本
 * 
 * 功能：
 * - 遍历所有用户，调用旧接口 polymarketanalytics 获取 Dashboard 数据
 * - 使用 detectOldArbitrage 计算套利分数
 * - 更新 active_positions, total_positions, event_ct, arbitrage_level, arbitrage_score, arbitrage_reason
 */
import getDatabase from '@/database/db'
import { detectOldArbitrage } from '@/utils/arbitrage-detector'

interface DashboardData {
  active_positions: number
  total_positions: number
  event_ct: number
  total_pnl?: number
  win_rate?: number
}

/**
 * 获取用户 Dashboard 数据（旧接口）
 */
async function getTraderDashboard(traderId: string): Promise<DashboardData | null> {
  const url = 'https://polymarketanalytics.com/api/traders-dashboard'
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      'Accept': 'application/json',
    },
    body: JSON.stringify({ trader_id: traderId }),
    signal: AbortSignal.timeout(30000),
  })

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }

  const result = await response.json()
  if (result?.data?.[0]) {
    const d = result.data[0]
    return {
      active_positions: d.active_positions || 0,
      total_positions: d.total_positions || 0,
      event_ct: d.event_ct || 1,
      total_pnl: d.total_pnl || 0,
      win_rate: d.win_rate || 0,
    }
  }
  return null
}

/**
 * 批量刷新所有用户的套利检测
 */
export async function runArbitrageRefresh(concurrency: number = 20): Promise<void> {
  const startTime = Date.now()
  const ts = new Date().toISOString().slice(11, 19)
  console.log(`[ARBITRAGE-REFRESH] ${ts} ▶ START`)
  console.log(`[Arbitrage Refresh] 并发数: ${concurrency}`)

  const db = getDatabase()
  const users = db.prepare('SELECT trader_id FROM user_profiles').all() as { trader_id: string }[]
  console.log(`[Arbitrage Refresh] 总用户数: ${users.length}`)

  let successCount = 0
  let failCount = 0
  let arbitrageCount = { EXTREME: 0, HIGH: 0, MEDIUM: 0, LOW: 0, NORMAL: 0 }

  const updateStmt = db.prepare(`
    UPDATE user_profiles
    SET active_positions = ?, total_positions = ?, event_ct = ?,
        overall_gain = ?, win_rate = ?,
        arbitrage_level = ?, arbitrage_score = ?, arbitrage_reason = ?,
        last_updated_at = ?
    WHERE trader_id = ?
  `)

  const processUser = async (user: { trader_id: string }, index: number): Promise<void> => {
    const { trader_id } = user
    const shortId = trader_id.slice(0, 10)
    const progress = `[${index + 1}/${users.length}]`

    try {
      const dashboard = await getTraderDashboard(trader_id)
      if (!dashboard) {
        failCount++
        console.log(`${progress} ✗ ${shortId}... Dashboard 为空`)
        return
      }

      const result = detectOldArbitrage({
        active_positions: dashboard.active_positions,
        total_positions: dashboard.total_positions,
        event_ct: dashboard.event_ct,
      })

      updateStmt.run(
        dashboard.active_positions,
        dashboard.total_positions,
        dashboard.event_ct,
        dashboard.total_pnl || 0,
        dashboard.win_rate || 0,
        result.arbitrage_level,
        result.arbitrage_score,
        result.arbitrage_reason,
        new Date().toISOString(),
        trader_id
      )
      successCount++
      arbitrageCount[result.arbitrage_level as keyof typeof arbitrageCount]++

      if (result.arbitrage_level !== 'NORMAL') {
        console.log(`${progress} ✓ ${shortId}... ${result.arbitrage_level} (score=${result.arbitrage_score}, active=${dashboard.active_positions}, ratio=${(dashboard.total_positions / dashboard.event_ct).toFixed(2)})`)
      }
    } catch (error: any) {
      failCount++
      console.log(`${progress} ✗ ${shortId}... ERROR: ${error?.message}`)
    }
  }

  // 批量处理
  let batchStartTime = Date.now()
  for (let i = 0; i < users.length; i += concurrency) {
    const batch = users.slice(i, i + concurrency)
    await Promise.all(batch.map((user, j) => processUser(user, i + j)))
    
    const processed = Math.min(i + concurrency, users.length)
    const elapsed = (Date.now() - startTime) / 1000
    const speed = processed / elapsed
    const remaining = (users.length - processed) / speed
    
    // 每 100 个输出进度
    if (processed % 100 < concurrency || processed === users.length) {
      console.log(`[Arbitrage Refresh] 进度: ${processed}/${users.length} (${(processed / users.length * 100).toFixed(1)}%) | 成功: ${successCount} | 失败: ${failCount} | 速度: ${speed.toFixed(1)}/s | 预计剩余: ${(remaining / 60).toFixed(1)}min`)
    }
    
    if (i + concurrency < users.length) {
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }

  const duration = Date.now() - startTime
  const ts2 = new Date().toISOString().slice(11, 19)
  console.log(`[ARBITRAGE-REFRESH] ${ts2} ▶ DONE`)
  console.log(`[Arbitrage Refresh] 成功: ${successCount}, 失败: ${failCount}, 耗时: ${(duration / 1000 / 60).toFixed(1)}min`)
  console.log(`[Arbitrage Refresh] 套利分布: EXTREME=${arbitrageCount.EXTREME}, HIGH=${arbitrageCount.HIGH}, MEDIUM=${arbitrageCount.MEDIUM}, LOW=${arbitrageCount.LOW}, NORMAL=${arbitrageCount.NORMAL}`)
}

if (require.main === module) {
  const concurrency = parseInt(process.argv[2] || '20')
  runArbitrageRefresh(concurrency).catch(err => {
    console.error(`[Arbitrage Refresh] 脚本执行失败:`, err)
    process.exit(1)
  })
}
