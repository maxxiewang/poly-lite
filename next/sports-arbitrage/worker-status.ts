import type Database from 'better-sqlite3'
import { Blocked } from './execution'

const required = [
  'PREDICT_API_KEY',
  'PREDICT_ACCOUNT',
  'PREDICT_PRIVATE_KEY',
  'POLY_PRIVATE_KEY',
  'POLY_FUNDER',
  'POLY_SIGNATURE_TYPE',
  'POLY_API_KEY',
  'POLY_API_SECRET',
  'POLY_API_PASSPHRASE',
].map((k) => 'SPORTS_ARB_' + k)

export function tradingBlock(mode: string, env: Record<string, string | undefined>) {
  if (!['paper', 'live'].includes(mode) || (mode === 'live') !== (env.SPORTS_ARB_ENABLED === 'true'))
    return '体育交易模式与开关不一致'
  if (mode === 'live') {
    const missing = required.filter((k) => !env[k]?.trim())
    if (missing.length) return '缺少 ' + missing.join('、')
  }
}

export function startupError(error: unknown) {
  return error instanceof Blocked ? error.message : '初始化失败，请检查体育账户配置及 Worker 日志'
}

export type WorkerStatus = {
  at: number
  started: number
  phase: 'starting' | 'scanning' | 'running' | 'failed' | 'stopped'
  blocked?: string
}

export function writeWorker(db: Database.Database, status: WorkerStatus) {
  db.prepare('INSERT OR REPLACE INTO sports_worker(id,details) VALUES(1,?)').run(JSON.stringify(status))
}
export function readWorker(db: Database.Database): WorkerStatus | null {
  const row = db.prepare('SELECT details FROM sports_worker WHERE id=1').get() as
    | { details: string }
    | undefined
  return row ? JSON.parse(row.details) : null
}
