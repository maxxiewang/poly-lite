import getDatabase from '@/database/db'
import { analyzeWeatherTrader } from '@/utils/weather-trader-analyzer'

const ANALYTICS_API_BASE = 'https://polymarketanalytics.com/api'

interface AnalyticsPosition {
  trader: string
  event_id: string
  event_title: string
  question: string
  tags: string
  invested_usd: number
  realized_gain_usd: number
  unrealized_gain_usd: number
  overall_gain_usd: number
  current_shares: number
  current_value: number
}

interface WeatherProfile {
  trader_id: string
  trader_name?: string
  smart_score: number
  smart_level: string
  smart_label: string
  total_roi: number
  total_win_rate: number
  big_trade_roi: number
  big_trade_win_rate: number
  big_trade_threshold: number
  total_trades: number
  big_trades_count: number
  total_invested: number
  total_realized_gain: number
  last_updated_at: string
}

/**
 * 获取用户的所有 Weather 持仓
 */
export async function fetchWeatherPositions(traderId: string): Promise<AnalyticsPosition[]> {
  const url = `${ANALYTICS_API_BASE}/traders-positions?trader_id=${traderId}`

  try {
    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      signal: AbortSignal.timeout(30000),
    })

    if (!response.ok) {
      console.error(`[WEATHER-COLLECTOR] 获取持仓失败 ${traderId}: HTTP ${response.status}`)
      return []
    }

    const data = await response.json()
    console.log(`[WEATHER-COLLECTOR] ${traderId.slice(-8)}: API返回类型: ${typeof data}, 是否为数组: ${Array.isArray(data)}, 是否有data字段: ${data && typeof data === 'object' && Array.isArray(data.data)}`)

    // API 返回结构: {"data": [...]}
    let positions: AnalyticsPosition[] = []
    if (data && typeof data === 'object' && Array.isArray(data.data)) {
      positions = data.data
    } else if (Array.isArray(data)) {
      positions = data
    } else if (data && typeof data === 'object' && Array.isArray(data.positions)) {
      positions = data.positions
    }

    console.log(`[WEATHER-COLLECTOR] ${traderId.slice(-8)}: 解析后 ${positions.length} 条持仓`)

    if (positions.length > 0) {
      // 打印第一条数据的结构用于调试
      const first = positions[0]
      console.log(`[WEATHER-COLLECTOR] ${traderId.slice(-8)}: 第一条数据字段:`, Object.keys(first).join(', '))
      console.log(`[WEATHER-COLLECTOR] ${traderId.slice(-8)}: 第一条数据示例:`, JSON.stringify({
        event_title: first.event_title,
        tags: first.tags,
        invested: first.invested_usd,
        realized: first.realized_gain_usd,
        current_value: first.current_value,
        current_shares: first.current_shares,
      }))
    }

    // 过滤 Weather 相关的持仓
    const weatherPositions = positions.filter((p: AnalyticsPosition) => {
      const tags = (p.tags || '').toLowerCase()
      const isWeather = tags.includes('weather') || tags.includes('temperature') || tags.includes('rain') || tags.includes('paris') || tags.includes('ankara')
      return isWeather
    })

    console.log(`[WEATHER-COLLECTOR] ${traderId.slice(-8)}: Weather相关 ${weatherPositions.length} 条`)

    return weatherPositions
  } catch (error) {
    console.error(`[WEATHER-COLLECTOR] 获取持仓异常 ${traderId}:`, error)
    return []
  }
}

/**
 * 计算并保存 Weather 画像
 */
export function calculateAndSaveWeatherProfile(
  traderId: string,
  traderName: string,
  positions: AnalyticsPosition[]
): WeatherProfile | null {
  const db = getDatabase()

  // 只取已结算的仓位
  // 已结算 = current_value 为 0 或很小，或有 realized_gain_usd（说明已平仓）
  const settledPositions = positions.filter(p => {
    // current_value 很小说明已平仓
    const isClosed = p.current_value < 1
    // 有 realized_gain 说明已经结算过
    const hasRealizedGain = Math.abs(p.realized_gain_usd) > 0.01
    return isClosed || hasRealizedGain
  })

  console.log(`[WEATHER-COLLECTOR] ${traderId.slice(-8)}: 总持仓 ${positions.length}, 已结算 ${settledPositions.length}`)

  if (settledPositions.length < 10) {
    console.log(`[WEATHER-COLLECTOR] ${traderId.slice(-8)}: 样本不足 (${settledPositions.length} < 10)，跳过`)
    return null
  }

  // 转换为分析格式
  const trades = settledPositions.map(p => ({
    invested_usd: p.invested_usd,
    realized_gain_usd: p.realized_gain_usd,
  }))

  // 计算画像
  const analysis = analyzeWeatherTrader(trades)

  const now = new Date().toISOString()

  // 保存到数据库
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO user_weather_profiles
    (trader_id, trader_name, smart_score, smart_level, smart_label,
     total_roi, total_win_rate, big_trade_roi, big_trade_win_rate, big_trade_threshold,
     total_trades, big_trades_count, total_invested, total_realized_gain, last_updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  stmt.run(
    traderId,
    traderName || '',
    analysis.score,
    analysis.level,
    analysis.label,
    analysis.totalRoi,
    analysis.winRate,
    analysis.bigRoi,
    analysis.bigWinRate,
    analysis.bigTradeThreshold,
    analysis.totalTrades,
    analysis.bigTradesCount,
    analysis.totalInvested,
    analysis.totalRealizedGain,
    now
  )

  console.log(`[WEATHER-COLLECTOR] ${traderId.slice(-8)}: 画像已保存，得分 ${analysis.score}, 等级 ${analysis.level}`)

  return {
    trader_id: traderId,
    trader_name: traderName,
    smart_score: analysis.score,
    smart_level: analysis.level,
    smart_label: analysis.label,
    total_roi: analysis.totalRoi,
    total_win_rate: analysis.winRate,
    big_trade_roi: analysis.bigRoi,
    big_trade_win_rate: analysis.bigWinRate,
    big_trade_threshold: analysis.bigTradeThreshold,
    total_trades: analysis.totalTrades,
    big_trades_count: analysis.bigTradesCount,
    total_invested: analysis.totalInvested,
    total_realized_gain: analysis.totalRealizedGain,
    last_updated_at: now,
  }
}

/**
 * 扫描单个用户
 */
export async function scanWeatherTrader(
  traderId: string,
  traderName?: string
): Promise<{
  status: 'success' | 'skipped' | 'error'
  message: string
  smart_score?: number
  smart_level?: string
}> {
  try {
    // 获取持仓
    const positions = await fetchWeatherPositions(traderId)

    if (positions.length === 0) {
      return {
        status: 'skipped',
        message: '无 Weather 持仓',
      }
    }

    // 计算并保存画像
    const profile = calculateAndSaveWeatherProfile(traderId, traderName || '', positions)

    if (!profile) {
      return {
        status: 'skipped',
        message: '样本不足（<10笔）',
      }
    }

    return {
      status: 'success',
      message: `画像已生成，得分 ${profile.smart_score}`,
      smart_score: profile.smart_score,
      smart_level: profile.smart_level,
    }
  } catch (error) {
    return {
      status: 'error',
      message: error instanceof Error ? error.message : '未知错误',
    }
  }
}

/**
 * 全量扫描 Weather 排行榜用户
 */
export async function scanWeatherLeaderboard(timePeriod: string): Promise<{
  success: number
  skipped: number
  error: number
  total: number
}> {
  const db = getDatabase()

  // 检查表结构
  const tableInfo = db.prepare(`PRAGMA table_info(official_leaderboard)`).all() as { name: string }[]
  console.log(`[WEATHER-SCAN] official_leaderboard 字段:`, tableInfo.map(c => c.name).join(', '))

  // 检查 weather 数据条数
  const countResult = db.prepare(`SELECT COUNT(*) as count FROM official_leaderboard WHERE category = 'weather'`).get() as { count: number }
  console.log(`[WEATHER-SCAN] weather 分类数据条数:`, countResult.count)

  // 从 official_leaderboard 获取 Weather 排行榜用户
  const traders = db.prepare(`
    SELECT proxy_wallet, user_name, rank, pnl
    FROM official_leaderboard
    WHERE time_period = ? AND category = 'weather'
    ORDER BY rank ASC
  `).all(timePeriod) as Array<{
    proxy_wallet: string
    user_name: string
    rank: number
    pnl: number
  }>

  if (traders.length === 0) {
    throw new Error(`Weather ${timePeriod} 暂无排行榜数据，请先执行采集`)
  }

  console.log(`[WEATHER-SCAN] 开始扫描 Weather ${timePeriod}，共 ${traders.length} 个用户`)
  console.log(`[WEATHER-SCAN] 前3个用户:`, traders.slice(0, 3).map(t => ({ name: t.user_name, wallet: t.proxy_wallet.slice(0, 8) })))

  let successCount = 0
  let skipCount = 0
  let errorCount = 0

  for (const trader of traders) {
    try {
      console.log(`[WEATHER-SCAN] ${trader.rank}. ${trader.user_name || trader.proxy_wallet.slice(0, 8)}`)

      const result = await scanWeatherTrader(trader.proxy_wallet, trader.user_name)

      if (result.status === 'success') {
        successCount++
        console.log(`[WEATHER-SCAN] ${trader.rank}. ${trader.user_name || trader.proxy_wallet.slice(0, 8)}: 成功 - ${result.message}`)
      } else if (result.status === 'skipped') {
        skipCount++
        console.log(`[WEATHER-SCAN] ${trader.rank}. ${trader.user_name || trader.proxy_wallet.slice(0, 8)}: 跳过 - ${result.message}`)
      } else {
        errorCount++
        console.log(`[WEATHER-SCAN] ${trader.rank}. ${trader.user_name || trader.proxy_wallet.slice(0, 8)}: 失败 - ${result.message}`)
      }
    } catch (error) {
      console.error(`[WEATHER-SCAN] 采集 ${trader.proxy_wallet} 失败:`, error)
      errorCount++
    }

    // 控制请求频率
    await new Promise(resolve => setTimeout(resolve, 500))
  }

  console.log(`[WEATHER-SCAN] 完成: 成功 ${successCount}, 跳过 ${skipCount}, 失败 ${errorCount}`)

  return {
    success: successCount,
    skipped: skipCount,
    error: errorCount,
    total: traders.length,
  }
}

/**
 * 检查画像缓存是否有效（48小时内）
 */
export function isWeatherProfileCacheValid(traderId: string): {
  valid: boolean
  lastUpdated?: string
} {
  const db = getDatabase()

  const row = db.prepare(`
    SELECT last_updated_at
    FROM user_weather_profiles
    WHERE trader_id = ?
  `).get(traderId) as { last_updated_at: string } | undefined

  if (!row) {
    return { valid: false }
  }

  const lastUpdated = new Date(row.last_updated_at)
  const now = new Date()
  const hoursDiff = (now.getTime() - lastUpdated.getTime()) / (1000 * 60 * 60)

  return {
    valid: hoursDiff < 48,
    lastUpdated: row.last_updated_at,
  }
}
