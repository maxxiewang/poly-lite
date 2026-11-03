import type Database from 'better-sqlite3'
import path from 'path'

// 数据库路径：优先环境变量，否则用默认相对路径
export function getDatabasePath() {
  return path.resolve(process.env.DB_PATH || path.join(process.cwd(), '..', 'poly_data.db'))
}

let db: Database.Database | null = null
let DatabaseConstructor: typeof import('better-sqlite3') | null = null

type SqliteErrorDetails = {
  code?: unknown
  message?: unknown
}

export function isSqliteLockError(error: unknown): boolean {
  const details = error as SqliteErrorDetails | null
  const code = typeof details?.code === 'string' ? details.code : ''
  const message = typeof details?.message === 'string' ? details.message : String(error ?? '')
  return code === 'SQLITE_BUSY'
    || code === 'SQLITE_LOCKED'
    || /database (?:is )?locked|database table is locked/i.test(message)
}

/**
 * Emit one searchable line for SQLite write contention. This deliberately
 * records the logical operation instead of SQL or bound values, so production
 * logs can identify the competing worker without leaking business data.
 */
export function logSqliteLock(operation: string, error: unknown, startedAt?: number): boolean {
  if (!isSqliteLockError(error)) return false
  const details = error as SqliteErrorDetails | null
  const elapsedMs = startedAt == null ? null : Math.max(0, Date.now() - startedAt)
  console.error('[SQLITE-LOCK]', JSON.stringify({
    service: process.env.npm_lifecycle_event || process.env.name || process.env.pm_id || 'unknown',
    pid: process.pid,
    operation,
    code: typeof details?.code === 'string' ? details.code : 'SQLITE_LOCKED',
    elapsedMs,
    inTransaction: db?.inTransaction ?? false,
  }))
  return true
}

/**
 * 获取数据库连接（单例模式）
 */
export function getDatabase(fileMustExist = false): Database.Database {
  if (!db) {
    if (!DatabaseConstructor) {
      DatabaseConstructor = require('better-sqlite3') as typeof import('better-sqlite3')
    }
    // MCP uses stdout as a JSON-RPC-only transport.  Database diagnostics must
    // never be written there or they corrupt an otherwise valid protocol frame.
    const DB_PATH = getDatabasePath()
    console.error('📁 数据库路径:', DB_PATH)
    db = new DatabaseConstructor(DB_PATH, { readonly: false, fileMustExist })
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL') // 平衡性能和安全
    // Let SQLite checkpoint WAL pages incrementally. A committed WAL
    // transaction is already visible to every connection; forcing TRUNCATE
    // after each write only creates cross-process lock contention.
    db.pragma('wal_autocheckpoint = 1000')
    db.pragma('cache_size = -64000') // 64MB 缓存
    db.pragma('busy_timeout = 5000') // 5秒超时
  }
  return db
}

/**
 * @deprecated WAL commits are visible without a per-write checkpoint.
 * Kept temporarily so repositories can be cleaned up incrementally without
 * changing their public behavior in one large patch.
 */
export function checkpoint(): void {
  // Intentionally empty. SQLite's automatic checkpoint handles WAL cleanup.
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
