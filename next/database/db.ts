import Database from 'better-sqlite3'
import path from 'path'

// 数据库路径：优先环境变量，否则用默认相对路径
const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), '..', 'poly_data.db')

let db: Database.Database | null = null

/**
 * 获取数据库连接（单例模式）
 */
export function getDatabase(): Database.Database {
  if (!db) {
    console.log('📁 数据库路径:', DB_PATH)
    db = new Database(DB_PATH, { readonly: false })
    db.pragma('journal_mode = WAL') // 性能优化
  }
  return db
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
