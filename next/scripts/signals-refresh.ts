/**
 * Signals Refresh - 刷新即将开赛市场的高分用户持仓
 * 
 * 逻辑：
 * 1. 获取未来 N 分钟内有比赛的市场列表
 * 2. 查询这些市场中 smart_score >= minScore 的用户
 * 3. 逐个刷新用户持仓
 */
import getDatabase from '@/database/db'
import { identifyMarket } from '@/config/markets'
import { collectAndCalculateSmartScore } from '@/services/user-collector'

export interface SignalsRefreshOptions {
  minutesAhead?: number  // 时间窗口（分钟），默认 47
  minScore?: number      // 最低评分阈值，默认 70
}

export interface SignalsRefreshResult {
  markets: string[]
  traders_total: number
  success: number
  failed: number
  skipped: number
  duration_ms: number
  errors?: Array<{ trader_id: string; error: string }>
}

const DELAY_MS = 500  // 每个用户之间的延迟，避免 API 限流

/**
 * 获取未来 N 分钟内有比赛的市场列表
 */
function getUpcomingMarkets(minutesAhead: number): string[] {
  const db = getDatabase()
  
  // 获取当前北京时间
  const now = new Date()
  const beijing = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
  const beijingNow = new Date(
    beijing.getFullYear(),
    beijing.getMonth(),
    beijing.getDate(),
    beijing.getHours(),
    beijing.getMinutes(),
    beijing.getSeconds()
  )
  const beijingFuture = new Date(beijingNow.getTime() + minutesAhead * 60 * 1000)
  
  // 格式化为 SQL 可比较的字符串
  const formatTime = (d: Date) => 
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ` +
    `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
  
  const nowStr = formatTime(beijingNow)
  const futureStr = formatTime(beijingFuture)
  
  // 查询时间窗口内的比赛
  const stmt = db.prepare(`
    SELECT DISTINCT tags FROM events
    WHERE enddate > ? AND enddate <= ?
      AND is_sports_game = 1
  `)
  const rows = stmt.all(nowStr, futureStr) as { tags: string }[]
  
  // 提取市场并去重
  const markets = new Set<string>()
  for (const row of rows) {
    const market = identifyMarket(row.tags)
    if (market !== 'Other') {
      markets.add(market)
    }
  }
  
  return Array.from(markets)
}

/**
 * 获取指定市场中高分用户的 trader_id 列表
 */
function getHighScoreTraders(markets: string[], minScore: number): string[] {
  if (markets.length === 0) return []
  
  const db = getDatabase()
  
  // 构建 IN 查询
  const placeholders = markets.map(() => '?').join(',')
  const stmt = db.prepare(`
    SELECT DISTINCT trader_id FROM user_sports_profiles
    WHERE market IN (${placeholders})
      AND smart_score >= ?
  `)
  
  const rows = stmt.all(...markets, minScore) as { trader_id: string }[]
  return rows.map(r => r.trader_id)
}

/**
 * 执行 Signals Refresh
 */
export async function runSignalsRefresh(
  options?: SignalsRefreshOptions
): Promise<SignalsRefreshResult> {
  const minutesAhead = options?.minutesAhead ?? 47
  const minScore = options?.minScore ?? 70
  
  const startTime = Date.now()
  console.log(`[SignalsRefresh] ========== 开始执行 ==========`)
  console.log(`[SignalsRefresh] 参数: minutesAhead=${minutesAhead}, minScore=${minScore}`)
  
  // Step 1: 获取未来时间窗口内有比赛的市场
  const markets = getUpcomingMarkets(minutesAhead)
  console.log(`[SignalsRefresh] 未来 ${minutesAhead} 分钟内有比赛的市场: ${markets.length > 0 ? markets.join(', ') : '无'}`)
  
  if (markets.length === 0) {
    return {
      markets: [],
      traders_total: 0,
      success: 0,
      failed: 0,
      skipped: 0,
      duration_ms: Date.now() - startTime
    }
  }
  
  // Step 2: 获取这些市场中的高分用户
  const traderIds = getHighScoreTraders(markets, minScore)
  console.log(`[SignalsRefresh] 待刷新用户数: ${traderIds.length}`)
  
  if (traderIds.length === 0) {
    return {
      markets,
      traders_total: 0,
      success: 0,
      failed: 0,
      skipped: 0,
      duration_ms: Date.now() - startTime
    }
  }
  
  // Step 3: 逐个刷新用户持仓
  let successCount = 0
  let failedCount = 0
  let skippedCount = 0
  const errors: Array<{ trader_id: string; error: string }> = []
  
  for (let i = 0; i < traderIds.length; i++) {
    const traderId = traderIds[i]
    const progress = `[${i + 1}/${traderIds.length}]`
    
    // 延迟，避免 API 限流
    if (i > 0) {
      await new Promise(resolve => setTimeout(resolve, DELAY_MS))
    }
    
    try {
      const result = await collectAndCalculateSmartScore(traderId)
      
      if (result.status === 'success') {
        successCount++
        console.log(`[SignalsRefresh] ${progress} ${traderId.slice(0, 10)}... OK`)
      } else if (result.status === 'skipped') {
        skippedCount++
        console.log(`[SignalsRefresh] ${progress} ${traderId.slice(0, 10)}... SKIP (${result.message})`)
      } else {
        failedCount++
        console.log(`[SignalsRefresh] ${progress} ${traderId.slice(0, 10)}... FAIL (${result.message})`)
        errors.push({ trader_id: traderId, error: result.message || 'Unknown error' })
      }
    } catch (err: any) {
      failedCount++
      const errMsg = err?.message || String(err)
      console.error(`[SignalsRefresh] ${progress} ${traderId.slice(0, 10)}... ERR ${errMsg}`)
      errors.push({ trader_id: traderId, error: errMsg })
    }
  }
  
  const duration = Date.now() - startTime
  console.log(`[SignalsRefresh] ========== 执行完成 ==========`)
  console.log(`[SignalsRefresh] 市场: ${markets.join(', ')}`)
  console.log(`[SignalsRefresh] 用户: ${traderIds.length}, 成功: ${successCount}, 失败: ${failedCount}, 跳过: ${skippedCount}`)
  console.log(`[SignalsRefresh] 耗时: ${(duration / 1000).toFixed(1)}s`)
  
  return {
    markets,
    traders_total: traderIds.length,
    success: successCount,
    failed: failedCount,
    skipped: skippedCount,
    duration_ms: duration,
    errors: errors.length > 0 ? errors : undefined
  }
}
