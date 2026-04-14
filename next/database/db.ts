import type Database from 'better-sqlite3'
import path from 'path'

// 数据库路径：优先环境变量，否则用默认相对路径
const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), '..', 'poly_data.db')

let db: Database.Database | null = null
let DatabaseConstructor: typeof import('better-sqlite3') | null = null

/**
 * 获取数据库连接（单例模式）
 */
export function getDatabase(): Database.Database {
  if (!db) {
    if (!DatabaseConstructor) {
      DatabaseConstructor = require('better-sqlite3') as typeof import('better-sqlite3')
    }
    console.log('📁 数据库路径:', DB_PATH)
    db = new DatabaseConstructor(DB_PATH, { readonly: false })
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL') // 平衡性能和安全
    db.pragma('cache_size = -64000') // 64MB 缓存
    db.pragma('busy_timeout = 5000') // 5秒超时
  }
  return db
}

/**
 * 强制 WAL checkpoint，确保数据写入主数据库文件
 * 在写操作后调用
 */
export function checkpoint(): void {
  const conn = getDatabase()
  conn.pragma('wal_checkpoint(TRUNCATE)')
}

/**
 * 关闭数据库连接
 */
export function closeDatabase() {
  if (db) {
    db.close()
    db = null
  }
}

export default getDatabase
