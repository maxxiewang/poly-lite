import { NextResponse } from 'next/server'
import { getDatabase } from '@/database/db'

// 采集任务配置
const API_URL = 'https://polymarketanalytics.com/api/traders-tag-performance'
const TASKS = [
  { id: 'sports', name: 'Sports 排行榜', tag: 'Sports' },
  { id: 'esports', name: 'Esports 排行榜', tag: 'Esports' },
  { id: 'soccer', name: 'Soccer 排行榜', tag: 'Soccer' },
  { id: 'premier-league', name: 'Premier League 排行榜', tag: 'Premier League' },
  { id: 'league-of-legends', name: 'League of Legends 排行榜', tag: 'league of legends' },
  { id: 'epl', name: 'EPL 排行榜', tag: 'EPL' },
  { id: 'tennis', name: 'Tennis 排行榜', tag: 'Tennis' },
  { id: 'nba', name: 'NBA 排行榜', tag: 'NBA' },
  { id: 'nhl', name: 'NHL 排行榜', tag: 'NHL' },
  { id: 'mlb', name: 'MLB 排行榜', tag: 'MLB' },
  { id: 'nfl', name: 'NFL 排行榜', tag: 'NFL' },
  { id: 'cfb', name: 'CFB 排行榜', tag: 'CFB' },
  { id: 'ncaa', name: 'NCAA 排行榜', tag: 'NCAA' },
  { id: 'mma', name: 'MMA 排行榜', tag: 'MMA' },
  { id: 'boxing', name: 'Boxing 排行榜', tag: 'Boxing' },
  { id: 'f1', name: 'F1 排行榜', tag: 'F1' },
]

interface LeaderboardItem {
  trader: string
  trader_name?: string
  rank?: number
  tag?: string
  trader_tags?: string
  active_positions?: number
  total_positions?: number
  event_ct?: number
  win_count?: number
  win_rate?: number
  win_amount?: number
  loss_amount?: number
  overall_gain?: number
  total_current_value?: number
}

// GET: 获取任务列表和状态
export async function GET() {
  const db = getDatabase()
  // 获取每个任务的最新快照时间和数量
  const stats = db.prepare(`
    SELECT category, 
           MAX(snapshot_at) as last_snapshot,
           COUNT(DISTINCT trader_id) as trader_count
    FROM leaderboard_snapshots
    GROUP BY category
  `).all() as { category: string; last_snapshot: string; trader_count: number }[]
  const statsMap = new Map(stats.map(s => [s.category, s]))
  const tasks = TASKS.map(task => ({
    ...task,
    lastSnapshot: statsMap.get(task.tag)?.last_snapshot || null,
    traderCount: statsMap.get(task.tag)?.trader_count || 0,
  }))
  return NextResponse.json({ tasks })
}

// POST: 执行采集任务
export async function POST(request: Request) {
  const { taskId, minTotalPositions, minActivePositions, minPnL, minWinRate } = await request.json()
  const task = TASKS.find(t => t.id === taskId)
  if (!task) {
    return NextResponse.json({ error: '任务不存在' }, { status: 400 })
  }
  try {
    console.log(`[Leaderboard] 开始采集: ${task.name}`)
    console.log(`[Leaderboard] 参数: minTotalPositions=${minTotalPositions}, minActivePositions=${minActivePositions}, minPnL=${minPnL}, minWinRate=${minWinRate}`)
    const db = getDatabase()
    const snapshotAt = new Date().toISOString().slice(0, 10)
    const PAGE_SIZE = 1000
    const MAX_USERS = 10000
    const totalPages = Math.ceil(MAX_USERS / PAGE_SIZE)
    const allData: LeaderboardItem[] = []
    for (let page = 0; page < totalPages; page++) {
      const offset = page * PAGE_SIZE
      const params = new URLSearchParams({
        sortColumn: 'overall_gain',
        sortDirection: 'DESC',
        tag: task.tag,
        minTotalPositions: String(minTotalPositions ?? 20),
        minActivePositions: String(minActivePositions ?? 0),
        minPnL: String(minPnL ?? 1000),
        minWinRate: String(minWinRate ?? 30),
        limit: String(PAGE_SIZE),
        offset: String(offset),
      })
      const url = `${API_URL}?${params.toString()}`
      console.log(`[Leaderboard] 请求第 ${page + 1}/${totalPages} 页 (offset=${offset})`)
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
          'Accept': 'application/json',
        },
      })
      if (!response.ok) {
        throw new Error(`API 返回 ${response.status}`)
      }
      const result = await response.json()
      const data: LeaderboardItem[] = result.data || []
      console.log(`[Leaderboard] 第 ${page + 1} 页获取到 ${data.length} 条数据`)
      allData.push(...data)
      if (data.length < PAGE_SIZE) {
        console.log(`[Leaderboard] 第 ${page + 1} 页数据不足 ${PAGE_SIZE} 条，停止采集`)
        break
      }
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    console.log(`[Leaderboard] 总共获取到 ${allData.length} 条数据`)
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO leaderboard_snapshots
      (category, trader_id, trader_name, rank, tag, trader_tags,
       active_positions, total_positions, event_ct, win_count, win_rate,
       win_amount, loss_amount, overall_gain, total_current_value, snapshot_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    let insertCount = 0
    for (const item of allData) {
      stmt.run(
        task.tag,
        item.trader,
        item.trader_name || '',
        item.rank || 0,
        item.tag || '',
        item.trader_tags || '',
        item.active_positions || 0,
        item.total_positions || 0,
        item.event_ct || 0,
        item.win_count || 0,
        item.win_rate || 0,
        item.win_amount || 0,
        item.loss_amount || 0,
        item.overall_gain || 0,
        item.total_current_value || 0,
        snapshotAt
      )
      insertCount++
    }
    console.log(`[Leaderboard] 保存完成: ${insertCount} 条`)
    return NextResponse.json({
      success: true,
      task: task.name,
      count: insertCount,
      snapshotAt,
    })
  } catch (error) {
    console.error(`[Leaderboard] 采集失败:`, error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '采集失败' },
      { status: 500 }
    )
  }
}
