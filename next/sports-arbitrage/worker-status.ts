import type Database from 'better-sqlite3'
import { Blocked } from './execution'

type Env = Record<string, string | undefined>

// Choose one complete identity per venue. Never mix an override signer with a shared funder.
export function tradingConfig(env: Env) {
  const predict = ['ACCOUNT', 'PRIVATE_KEY'].some((k) => env['SPORTS_ARB_PREDICT_' + k]?.trim())
    ? 'SPORTS_ARB_PREDICT_'
    : 'PREDICT_FUN_'
  const poly = Object.keys(env).some((k) => k.startsWith('SPORTS_ARB_POLY_') && env[k]?.trim())
    ? 'SPORTS_ARB_POLY_'
    : 'POLYMARKET_'
  const funder =
    poly === 'SPORTS_ARB_POLY_'
      ? 'SPORTS_ARB_POLY_FUNDER'
      : env.POLYMARKET_FUNDER_ADDRESS?.trim()
        ? 'POLYMARKET_FUNDER_ADDRESS'
        : 'POLYMARKET_WALLET_ADDRESS'
  const names = {
    PREDICT_API_KEY: env.SPORTS_ARB_PREDICT_API_KEY?.trim()
      ? 'SPORTS_ARB_PREDICT_API_KEY'
      : 'PREDICT_FUN_API_KEY',
    PREDICT_ACCOUNT: predict + 'ACCOUNT',
    PREDICT_PRIVATE_KEY: predict + 'PRIVATE_KEY',
    POLY_PRIVATE_KEY: poly + 'PRIVATE_KEY',
    POLY_FUNDER: funder,
    POLY_SIGNATURE_TYPE: poly + 'SIGNATURE_TYPE',
  }
  const api = ['API_KEY', 'API_SECRET', 'API_PASSPHRASE'].map((k) => poly + k)
  const required = Object.values(names)
  if (api.some((k) => env[k]?.trim())) required.push(...api)
  const missing = required.filter((k) => !env[k]?.trim())
  const values: Env = {}
  for (const [name, k] of Object.entries(names)) values[name] = env[k]?.trim()
  const [key, secret, passphrase] = api.map((k) => env[k]?.trim())
  return { missing, values, creds: key && secret && passphrase ? { key, secret, passphrase } : undefined }
}

export function tradingBlock(mode: string, env: Record<string, string | undefined>) {
  if (!['paper', 'live'].includes(mode) || (mode === 'live') !== (env.SPORTS_ARB_ENABLED === 'true'))
    return '体育交易模式与开关不一致'
  if (mode === 'live') {
    const { missing } = tradingConfig(env)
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
