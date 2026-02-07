import { NextResponse } from 'next/server'
import { getDatabase } from '@/database/db'

// 官方 API 配置
const API_URL = 'https://data-api.polymarket.com/v1/leaderboard'
const PAGE_SIZE = 50
const MAX_USERS = 10000

// 任务配置
const OFFICIAL_TASKS = [
  { id: 'sports-daily', name: 'Sports 日榜', timePeriod: 'day', category: 'sports' },
  { id: 'sports-weekly', name: 'Sports 周榜', timePeriod: 'week', category: 'sports' },
  { id: 'sports-monthly', name: 'Sports 月榜', timePeriod: 'month', category: 'sports' },
]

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

// GET: 获取官方排行榜任务列表和状态
export async function GET() {
  const db = getDatabase()
  const stats = db.prepare(`
    SELECT time_period, 
           MAX(updated_at) as last_updated,
           COUNT(*) as trader_count
    FROM official_leaderboard
    GROUP BY time_period
  `).all() as { time_period: string; last_updated: string; trader_count: number }[]
  const statsMap = new Map(stats.map(s => [s.time_period, s]))
  const tasks = OFFICIAL_TASKS.map(task => ({
    ...task,
    tag: task.id,
    lastSnapshot: statsMap.get(task.timePeriod)?.last_updated || null,
    traderCount: statsMap.get(task.timePeriod)?.trader_count || 0,
  }))
  return NextResponse.json({ tasks })
}

// POST: 执行官方 API 采集任务（分页采集 1000 条）
export async function POST(request: Request) {
  const { taskId } = await request.json()
  const task = OFFICIAL_TASKS.find(t => t.id === taskId)
  if (!task) {
    return NextResponse.json({ error: '任务不存在' }, { status: 400 })
  }
  try {
    console.log(`[Official] 开始采集: ${task.name}`)
    const db = getDatabase()
    // 先清空该 time_period 的旧数据
    db.prepare(`DELETE FROM official_leaderboard WHERE time_period = ?`).run(task.timePeriod)
    console.log(`[Official] 已清空 ${task.timePeriod} 旧数据`)
    const allData: OfficialLeaderboardItem[] = []
    const totalPages = Math.ceil(MAX_USERS / PAGE_SIZE)
    // 分页采集
    for (let page = 0; page < totalPages; page++) {
      const offset = page * PAGE_SIZE
      const url = `${API_URL}?timePeriod=${task.timePeriod}&orderBy=PNL&limit=${PAGE_SIZE}&offset=${offset}&category=${task.category}`
      console.log(`[Official] 请求第 ${page + 1}/${totalPages} 页 (offset=${offset})`)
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
        console.log(`[Official] 第 ${page + 1} 页无数据，停止采集`)
        break
      }
      allData.push(...data)
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    console.log(`[Official] 获取到 ${allData.length} 条数据`)
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO official_leaderboard
      (time_period, rank, proxy_wallet, user_name, x_username, verified_badge, vol, pnl, profile_image)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const item of allData) {
      stmt.run(
        task.timePeriod,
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
    console.log(`[Official] 保存完成: ${allData.length} 条`)
    return NextResponse.json({
      success: true,
      task: task.name,
      count: allData.length,
    })
  } catch (error) {
    console.error(`[Official] 采集失败:`, error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '采集失败' },
      { status: 500 }
    )
  }
}
