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
    const positions = Array.isArray(data) ? data : []

    // 过滤 Weather 相关的持仓
    const weatherPositions = positions.filter((p: AnalyticsPosition) => {
      const tags = (p.tags || '').toLowerCase()
      return tags.includes('weather') || tags.includes('temperature') || tags.includes('rain')
    })

    console.log(`[WEATHER-COLLECTOR] ${traderId.slice(-8)}: 共 ${positions.length} 条持仓，Weather 相关 ${weatherPositions.length} 条`)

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

  // 只取已结算的仓位（current_value 接近 0 或 overall_gain 已确定）
  const settledPositions = positions.filter(p => {
    // 已平仓或已结算（current_shares 为 0 或 current_value 很小）
    return p.current_shares === 0 || p.current_value < 1
  })

  if (settledPositions.length < 10) {
    console.log(`[WEATHER-COLLECTOR] ${traderId.slice(-8)}: 样本不足 (${settledPositions.length} < 10)`)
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

  // 从 official_leaderboard 获取 Weather 排行榜用户
  const traders = db.prepare(`
    SELECT proxy_wallet, user_name, rank, pnl
    FROM official_leaderboard
    WHERE time_period = ? AND category = 'weather'
    ORDER BY rank ASC
  `).all(timePeriod) as {
    proxy_wallet: string
    user_name: string
    rank: number
    pnl: number
  }[]

  if (traders.length === 0) {
    throw new Error(`Weather ${timePeriod} 暂无排行榜数据，请先执行采集`)
  }

  console.log(`[WEATHER-SCAN] 开始扫描 Weather ${timePeriod}，共 ${traders.length} 个用户`)

  let successCount = 0
  let skipCount = 0
  let errorCount = 0

  for (const trader of traders) {
    try {
      console.log(`[WEATHER-SCAN] ${trader.rank}. ${trader.user_name || trader.proxy_wallet.slice(0, 8)}`)

      const result = await scanWeatherTrader(trader.proxy_wallet, trader.user_name)

      if (result.status === 'success') {
        successCount++
      } else if (result.status === 'skipped') {
        skipCount++
      } else {
        errorCount++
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
