/**
 * 更新现有用户的 last_event_time 字段
 * 从 user_positions 表计算 MAX(event_time) 并更新到 user_profiles 表
 */
import getDatabase from '@/database/db'

function updateLastEventTime() {
  const db = getDatabase()
  const startTime = Date.now()

  // 获取所有需要更新的用户
  const stmt = db.prepare(`
    SELECT DISTINCT trader_id FROM user_profiles
  `)
  const traders = stmt.all() as { trader_id: string }[]
  console.log(`找到 ${traders.length} 个用户需要更新`)

  // 批量更新（只取小于等于今天的日期）
  const today = new Date().toISOString().slice(0, 10)
  const updateStmt = db.prepare(`
    UPDATE user_profiles 
    SET last_event_time = (
      SELECT MAX(event_time) 
      FROM user_positions 
      WHERE user_positions.trader_id = ?
        AND event_time IS NOT NULL
        AND DATE(event_time) <= ?
    )
    WHERE trader_id = ?
  `)

  let updated = 0
  const batchSize = 1000

  const updateBatch = db.transaction((batch: { trader_id: string }[]) => {
    for (const trader of batch) {
      updateStmt.run(trader.trader_id, today, trader.trader_id)
      updated++
    }
  })

  // 分批处理
  for (let i = 0; i < traders.length; i += batchSize) {
    const batch = traders.slice(i, i + batchSize)
    updateBatch(batch)
    console.log(`已更新 ${Math.min(i + batchSize, traders.length)}/${traders.length}`)
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(1)
  console.log(`\n完成! 更新了 ${updated} 个用户，耗时 ${duration}s`)

  // 统计结果
  const statsStmt = db.prepare(`
    SELECT 
      COUNT(*) as total,
      SUM(CASE WHEN last_event_time IS NOT NULL THEN 1 ELSE 0 END) as has_time,
      SUM(CASE WHEN last_event_time IS NULL THEN 1 ELSE 0 END) as no_time
    FROM user_profiles
  `)
  const stats = statsStmt.get() as { total: number; has_time: number; no_time: number }
  console.log(`统计: 总用户=${stats.total}, 有时间=${stats.has_time}, 无时间=${stats.no_time}`)
}

updateLastEventTime()
