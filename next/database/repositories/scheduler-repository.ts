import getDatabase from '../db'

// 任务类型
export type SchedulerType =
  | 'auto_collect'
  | 'profile_refresh'
  | 'smart_money'
  | 'monitor'
  | 'official_leaderboard'
  | 'event_sync'
  | 'wallet_monitor'
  | 'weather_collect'

export interface SchedulerLog {
  id?: number
  type?: SchedulerType
  timestamp: string
  status: 'running' | 'success' | 'error'
  message: string
  details?: string
  created_at?: string
}

export interface SchedulerStatus {
  type: SchedulerType
  is_running: number
  last_run_at?: string
  updated_at?: string
}

// 标记是否已初始化
let tablesInitialized = false

export class SchedulerRepository {
  /**
   * 确保表存在（只执行一次）
   */
  ensureTables() {
    if (tablesInitialized) return
    tablesInitialized = true

    const db = getDatabase()
    // 检查表是否存在
    const tableExists = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='scheduler_status'`).get()
    if (tableExists) return // 表已存在，不重复创建

    // 首次创建表
    db.exec(`
      CREATE TABLE scheduler_status (
        type TEXT PRIMARY KEY,
        is_running INTEGER DEFAULT 0,
        last_run_at TEXT,
        updated_at TEXT DEFAULT (datetime('now'))
      )
    `)
    db.exec(`
      CREATE TABLE scheduler_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        status TEXT NOT NULL,
        message TEXT NOT NULL,
        details TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      )
    `)
    db.exec(`CREATE INDEX idx_scheduler_logs_type_timestamp ON scheduler_logs(type, timestamp DESC)`)
    // 初始化状态记录
    const types: SchedulerType[] = [
      'auto_collect',
      'profile_refresh',
      'official_leaderboard',
      'event_sync',
      'wallet_monitor',
      'weather_collect',
    ]
    for (const type of types) {
      db.prepare('INSERT OR IGNORE INTO scheduler_status (type, is_running) VALUES (?, 0)').run(type)
    }
    console.log('[Scheduler] 数据库表已创建')
  }

  getStatus(type: SchedulerType): SchedulerStatus {
    const db = getDatabase()
    const status = db.prepare('SELECT * FROM scheduler_status WHERE type = ?').get(type) as SchedulerStatus
    return status || { type, is_running: 0 }
  }

  updateStatus(type: SchedulerType, isRunning: boolean, lastRunAt?: string) {
    const db = getDatabase()
    // 确保记录存在，然后更新
    db.prepare(`
      INSERT OR IGNORE INTO scheduler_status (type, is_running, last_run_at, updated_at)
      VALUES (?, 0, null, datetime('now'))
    `).run(type)
    const stmt = db.prepare(`
      UPDATE scheduler_status 
      SET is_running = ?, last_run_at = COALESCE(?, last_run_at), updated_at = datetime('now')
      WHERE type = ?
    `)
    stmt.run(isRunning ? 1 : 0, lastRunAt || null, type)
  }

  addLog(type: SchedulerType, status: 'running' | 'success' | 'error', message: string, details?: any) {
    const db = getDatabase()
    const stmt = db.prepare(`INSERT INTO scheduler_logs (type, timestamp, status, message, details) VALUES (?, ?, ?, ?, ?)`)
    // 使用北京时间
    const now = new Date()
    const beijing = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }))
    const y = beijing.getFullYear()
    const m = String(beijing.getMonth() + 1).padStart(2, '0')
    const d = String(beijing.getDate()).padStart(2, '0')
    const h = String(beijing.getHours()).padStart(2, '0')
    const min = String(beijing.getMinutes()).padStart(2, '0')
    const s = String(beijing.getSeconds()).padStart(2, '0')
    const timestamp = `${y}-${m}-${d} ${h}:${min}:${s}`
    stmt.run(type, timestamp, status, message, details ? JSON.stringify(details) : null)
  }

  getLogs(type: SchedulerType, limit: number = 50): SchedulerLog[] {
    const db = getDatabase()
    const stmt = db.prepare(`SELECT * FROM scheduler_logs WHERE type = ? ORDER BY timestamp DESC LIMIT ?`)
    return stmt.all(type, limit) as SchedulerLog[]
  }

  cleanOldLogs(days: number = 7) {
    const db = getDatabase()
    const stmt = db.prepare(`DELETE FROM scheduler_logs WHERE created_at < datetime('now', '-' || ? || ' days')`)
    return stmt.run(days).changes
  }
}

export const schedulerRepository = new SchedulerRepository()
