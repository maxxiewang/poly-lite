import getDatabase from '@/database/db'
import { identifyMarket } from '@/config/markets'
import { collectAndCalculateSmartScore } from '@/services/user-collector'

export interface SignalsRefreshOptions {
  minutesAhead?: number
  minScore?: number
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

const DELAY_MS = 500

async function getUpcomingMarkets(minutesAhead: number): Promise<string[]> {
  const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:3000/api'
  const res = await fetch(`${API_BASE}/events`)
  const data = await res.json()

  const parseTime = (timeStr: string) => {
    if (!timeStr) return new Date(NaN)
    const normalized = timeStr.replace(' ', 'T').replace(/Z$/, '') + 'Z'
    return new Date(normalized)
  }

  const now = new Date()
  const future = new Date(now.getTime() + minutesAhead * 60 * 1000)
  console.log(`[SignalsRefresh] 时间窗口 (UTC): ${now.toISOString()} ~ ${future.toISOString()}`)

  const upcoming = data.events.filter((event: any) => {
    if (!event.enddate) return false
    const eventTime = parseTime(event.enddate)
    if (isNaN(eventTime.getTime())) return false
    return eventTime > now && eventTime <= future
  })

  console.log(`[SignalsRefresh] 筛选: ${upcoming.length}/${data.events.length} 场比赛`)

  const markets = new Set<string>()
  for (const event of upcoming) {
    const market = identifyMarket(event.tags)
    if (market !== 'Other') {
      markets.add(market)
    }
  }

  return Array.from(markets)
}

function getHighScoreTraders(markets: string[], minScore: number): string[] {
  if (markets.length === 0) return []

  const db = getDatabase()

  const placeholders = markets.map(() => '?').join(',')
  const stmt = db.prepare(`
    SELECT DISTINCT trader_id FROM user_sports_profiles
    WHERE market IN (${placeholders})
      AND smart_score >= ?
  `)

  const rows = stmt.all(...markets, minScore) as { trader_id: string }[]
  return rows.map(r => r.trader_id)
}

export async function runSignalsRefresh(
  options?: SignalsRefreshOptions
): Promise<SignalsRefreshResult> {
  const minutesAhead = options?.minutesAhead ?? 47
  const minScore = options?.minScore ?? 70

  const startTime = Date.now()
  console.log(`[SignalsRefresh] ========== 开始执行 ==========`)
  console.log(`[SignalsRefresh] 参数: minutesAhead=${minutesAhead}, minScore=${minScore}`)

  const markets = await getUpcomingMarkets(minutesAhead)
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

  let successCount = 0
  let failedCount = 0
  let skippedCount = 0
  const errors: Array<{ trader_id: string; error: string }> = []

  for (let i = 0; i < traderIds.length; i++) {
    const traderId = traderIds[i]
    const progress = `[${i + 1}/${traderIds.length}]`

    if (i > 0) {
      await new Promise(resolve => setTimeout(resolve, DELAY_MS))
    }

    try {
      const result = await collectAndCalculateSmartScore(traderId)

      if (result.status === 'skipped') {
        skippedCount++
        console.log(`[SignalsRefresh] ${progress} ${traderId.slice(0, 10)}... SKIP (${result.message})`)
      } else if (result.status === 'failed') {
        failedCount++
        console.log(`[SignalsRefresh] ${progress} ${traderId.slice(0, 10)}... FAIL (${result.message})`)
        errors.push({ trader_id: traderId, error: result.message || 'Unknown error' })
      } else {
        successCount++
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
