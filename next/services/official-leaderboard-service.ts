import getDatabase from '@/database/db'
import { collectAndCalculateSmartScore, isProfileCacheValid } from './user-collector'

// 官方 API 配置
const API_URL = 'https://data-api.polymarket.com/v1/leaderboard'
const PAGE_SIZE = 50
const MAX_USERS = 1000

// 任务配置
export const OFFICIAL_TASKS = [
  { id: 'sports-daily', name: 'Sports 日榜', timePeriod: 'day', category: 'sports' },
  { id: 'sports-weekly', name: 'Sports 周榜', timePeriod: 'week', category: 'sports' },
  { id: 'sports-monthly', name: 'Sports 月榜', timePeriod: 'month', category: 'sports' },
  { id: 'weather-daily', name: 'Weather 日榜', timePeriod: 'day', category: 'weather' },
  { id: 'weather-weekly', name: 'Weather 周榜', timePeriod: 'week', category: 'weather' },
  { id: 'weather-monthly', name: 'Weather 月榜', timePeriod: 'month', category: 'weather' },
]

export interface OfficialTask {
  id: string
  name: string
  timePeriod: string
  category: string
}

interface OfficialLeaderboardItem {
  rank: string | number
  proxyWallet: string
  userName?: string
  xUsername?: string
  verifiedBadge?: boolean
  vol?: number
  pnl?: number
  profileImage?: string
}

export interface CollectResult {
  success: boolean
  count: number
  taskName: string
  error?: string
}

export interface ScanResult {
  success: number
  skipped: number
  error: number
  total: number
}

/**
 * 根据 taskId 获取任务配置
 */
export function getTaskById(taskId: string): OfficialTask | undefined {
  return OFFICIAL_TASKS.find(t => t.id === taskId)
}

/**
 * 采集官方排行榜数据
 * @param timePeriod - 时间周期: day/week/month
 * @param category - 分类: sports
 * @returns 采集结果
 */
export async function collectOfficialLeaderboard(
  timePeriod: string,
  category: string
): Promise<CollectResult> {
  const task = OFFICIAL_TASKS.find(t => t.timePeriod === timePeriod && t.category === category)
  const taskName = task?.name || `${category} ${timePeriod}`

  try {
    console.log(`[OFFICIAL-LEADERBOARD] 开始采集: ${taskName}`)
    const db = getDatabase()

    // 先清空该 time_period + category 的旧数据
    db.prepare(`DELETE FROM official_leaderboard WHERE time_period = ? AND category = ?`).run(timePeriod, category)
    console.log(`[OFFICIAL-LEADERBOARD] 已清空 ${category} ${timePeriod} 旧数据`)

    const allData: OfficialLeaderboardItem[] = []
    const totalPages = Math.ceil(MAX_USERS / PAGE_SIZE)

    // 分页采集
    for (let page = 0; page < totalPages; page++) {
      const offset = page * PAGE_SIZE
      const url = `${API_URL}?timePeriod=${timePeriod}&orderBy=PNL&limit=${PAGE_SIZE}&offset=${offset}&category=${category}`
      console.log(`[OFFICIAL-LEADERBOARD] 请求第 ${page + 1}/${totalPages} 页 (offset=${offset})`)

      const response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        },
      })

      if (!response.ok) {
        throw new Error(`API 返回 ${response.status}`)
      }

      const data: OfficialLeaderboardItem[] = await response.json()
      if (data.length === 0) {
        console.log(`[OFFICIAL-LEADERBOARD] 第 ${page + 1} 页无数据，停止采集`)
        break
      }

      allData.push(...data)
      await new Promise(resolve => setTimeout(resolve, 100))
    }

    console.log(`[OFFICIAL-LEADERBOARD] 获取到 ${allData.length} 条数据`)

    // 保存到数据库
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO official_leaderboard
      (time_period, category, rank, proxy_wallet, user_name, x_username, verified_badge, vol, pnl, profile_image, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `)

    for (const item of allData) {
      stmt.run(
        timePeriod,
        category,
        typeof item.rank === 'string' ? parseInt(item.rank) : item.rank,
        item.proxyWallet,
        item.userName || '',
        item.xUsername || '',
        item.verifiedBadge ? 1 : 0,
        item.vol || 0,
        item.pnl || 0,
        item.profileImage || ''
      )
    }

    console.log(`[OFFICIAL-LEADERBOARD] 保存完成: ${allData.length} 条`)

    return {
      success: true,
      count: allData.length,
      taskName,
    }
  } catch (error) {
    console.error(`[OFFICIAL-LEADERBOARD] 采集失败:`, error)
    return {
      success: false,
      count: 0,
      taskName,
      error: error instanceof Error ? error.message : '采集失败',
    }
  }
}

/**
 * 扫描官方排行榜用户并采集画像
 * @param timePeriod - 时间周期: day/week/month
 * @param category - 分类: sports/weather
 * @returns 扫描结果统计
 */
export async function scanOfficialLeaderboard(timePeriod: string, category: string): Promise<ScanResult> {
  const db = getDatabase()

  // 获取排行榜用户
  const traders = db.prepare(`
    SELECT proxy_wallet, user_name, rank, pnl
    FROM official_leaderboard
    WHERE time_period = ? AND category = ?
    ORDER BY rank ASC
  `).all(timePeriod, category) as {
    proxy_wallet: string
    user_name: string
    rank: number
    pnl: number
  }[]

  if (traders.length === 0) {
    throw new Error(`${category} ${timePeriod} 暂无排行榜数据，请先执行采集`)
  }

  console.log(`[OFFICIAL-SCAN] 开始扫描 ${category} ${timePeriod}，共 ${traders.length} 个用户`)

  let successCount = 0
  let skipCount = 0
  let errorCount = 0

  for (const trader of traders) {
    try {
      // 检查缓存（48小时内有效）
      const cache = isProfileCacheValid(trader.proxy_wallet)
      if (cache.valid) {
        skipCount++
        continue
      }

      console.log(`[OFFICIAL-SCAN] ${trader.rank}. ${trader.user_name || trader.proxy_wallet.slice(0, 8)}`)

      // 采集并计算 Smart Score
      const result = await collectAndCalculateSmartScore(trader.proxy_wallet, {
        traderName: trader.user_name,
        rank: trader.rank,
        tag: category,
      })

      if (result.status === 'success') {
        successCount++
      } else if (result.status === 'skipped') {
        skipCount++
      } else {
        errorCount++
      }
    } catch (error) {
      console.error(`[OFFICIAL-SCAN] 采集 ${trader.proxy_wallet} 失败:`, error)
      errorCount++
    }

    // 控制请求频率
    await new Promise(resolve => setTimeout(resolve, 200))
  }

  console.log(`[OFFICIAL-SCAN] 完成: 成功 ${successCount}, 跳过 ${skipCount}, 失败 ${errorCount}`)

  return {
    success: successCount,
    skipped: skipCount,
    error: errorCount,
    total: traders.length,
  }
}

/**
 * 获取任务列表和状态
 */
export function getOfficialTasksWithStatus() {
  const db = getDatabase()

  const stats = db.prepare(`
    SELECT time_period, category,
           MAX(updated_at) as last_updated,
           COUNT(*) as trader_count
    FROM official_leaderboard
    GROUP BY time_period, category
  `).all() as { time_period: string; category: string; last_updated: string; trader_count: number }[]

  const statsMap = new Map(stats.map(s => [`${s.category}-${s.time_period}`, s]))

  return OFFICIAL_TASKS.map(task => ({
    ...task,
    tag: task.id,
    lastSnapshot: statsMap.get(`${task.category}-${task.timePeriod}`)?.last_updated || null,
    traderCount: statsMap.get(`${task.category}-${task.timePeriod}`)?.trader_count || 0,
  }))
}
