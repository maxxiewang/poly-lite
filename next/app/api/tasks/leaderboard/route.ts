import { NextResponse } from 'next/server'
import { getDatabase } from '@/database/db'

// 采集任务配置
const API_URL = 'https://polymarketanalytics.com/api/traders-tag-performance'
const TASKS = [
  { id: 'soccer', name: 'Soccer 排行榜', tag: 'Soccer' },
  { id: 'nba', name: 'NBA 排行榜', tag: 'NBA' },
  { id: 'nhl', name: 'NHL 排行榜', tag: 'NHL' },
  { id: 'mlb', name: 'MLB 排行榜', tag: 'MLB' },
  { id: 'nfl', name: 'NFL 排行榜', tag: 'NFL' },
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
  const { taskId } = await request.json()
  const task = TASKS.find(t => t.id === taskId)
  if (!task) {
    return NextResponse.json({ error: '任务不存在' }, { status: 400 })
  }
  try {
    console.log(`[Leaderboard] 开始采集: ${task.name}`)
    // 调用外部 API (POST)
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      },
      body: JSON.stringify({
        sortColumn: 'overall_gain',
        sortDirection: 'DESC',
        tag: task.tag,
        minTotalPositions: 30,
        minActivePositions: 1,
        minPnL: 1000,
        minWinRate: 30,
      }),
    })
    if (!response.ok) {
      throw new Error(`API 返回 ${response.status}`)
    }
    const result = await response.json()
    const data: LeaderboardItem[] = result.data || []
    console.log(`[Leaderboard] 获取到 ${data.length} 条数据`)
    // 存入数据库
    const db = getDatabase()
    const snapshotAt = new Date().toISOString().slice(0, 10) // 按天快照
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO leaderboard_snapshots
      (category, trader_id, trader_name, rank, tag, trader_tags,
       active_positions, total_positions, event_ct, win_count, win_rate,
       win_amount, loss_amount, overall_gain, total_current_value, snapshot_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    let insertCount = 0
    for (const item of data) {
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
