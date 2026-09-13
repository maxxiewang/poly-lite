import Database from 'better-sqlite3'
import { stat } from 'fs/promises'
import path from 'path'
import { NextResponse } from 'next/server'
import { entrySignalEvidence } from '@/services/crypto-strategies/entry-signal-evidence'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type AuditTable = 'crypto_hourly_threshold_orders' | 'crypto_hourly_threshold_order_attempts' | 'crypto_15m_threshold_orders' | 'crypto_15m_threshold_order_attempts'

type AuditSource = {
  table: AuditTable
  strategyKey?: string
  asset?: 'BTC' | 'ETH'
}

type StrategyDefinition = {
  id: 'hourly' | 'eth_15m' | 'btc_15m'
  name: string
  asset: 'BTC + ETH' | 'ETH' | 'BTC'
  rule: string
  sources: readonly AuditSource[]
  logFile: string
}

type AuditRow = {
  auditKey: string
  strategyId: StrategyDefinition['id']
  strategyKey: string | null
  strategyName: string
  strategyRule: string
  asset: string
  conditionId: string
  eventSlug: string
  outcome: string
  status: 'claimed' | 'submitted' | 'rejected' | 'suppressed_duplicate' | 'suppressed_opposite' | 'uncertain'
  requestedShares: number | null
  requestedNotionalUsd: number
  /** Signed BUY cap; old records fall back to the signal threshold. */
  executionMaxPrice: number | null
  maxPrice: number
  retryPrice: number | null
  exchangeOrderId: string | null
  error: string | null
  claimedAt: string
  submittedAt: string | null
  updatedAt: string
  monitorKey: string | null
  checkpointMinute: number | null
}

type AuditStrategyPresentation = Pick<AuditRow, 'strategyName' | 'strategyRule'>

// The dashboard's three top-level groups correspond to Workers, whereas an
// audit row belongs to one concrete strategy key.  Keep the latter explicit:
// a 12m/70¢ candidate must never be presented as the legacy 10--13m additive
// leg just because both run in the BTC 15m Worker.
const AUDIT_STRATEGY_PRESENTATIONS: Record<string, AuditStrategyPresentation> = {
  crypto_15m_btc_13m_67c_opposite_hold_v1: {
    strategyName: 'BTC 15m 13m/67c opposite-entry hold',
    strategyRule: '13m起首次67¢ crossing；买另一方向，上限38¢，一笔持有至结算',
  },
  crypto_15m_eth_14m_68c_opposite_hold_v1: {
    strategyName: 'ETH 15m 14m/68c opposite-entry hold',
    strategyRule: '14m起首次68¢ crossing；买另一方向，上限37¢，一笔持有至结算',
  },
  crypto_15m_btc_65c_v3_final_reversal: {
    strategyName: 'BTC 15 分钟叠加策略',
    strategyRule: '10–13m / 65¢；14:00–15:00 首次反转 / 60¢',
  },
  crypto_15m_eth_75c_v3_final_reversal: {
    strategyName: 'ETH 15 分钟叠加策略',
    strategyRule: '10–13m / 75¢；14:00–15:00 首次反转 / 60¢',
  },
  crypto_15m_btc_65c_v2_additive: { strategyName: 'BTC 15 分钟叠加策略 v2', strategyRule: '10–14m / 65¢' },
  crypto_15m_btc_65c_v1: { strategyName: 'BTC 15 分钟策略 v1', strategyRule: '10–14m / 65¢' },
  crypto_15m_eth_75c_v2_additive: { strategyName: 'ETH 15 分钟叠加策略 v2', strategyRule: '10–14m / 75¢' },
  crypto_15m_eth_75c_v1: { strategyName: 'ETH 15 分钟策略 v1', strategyRule: '10–14m / 75¢' },
  crypto_15m_btc_12m_70c_bidirectional_v1: {
    strategyName: 'BTC 15m 12m/70c reversal',
    strategyRule: '12:00 起 / 70¢；各方向先低于阈值后首次触及/上穿各一笔',
  },
  crypto_15m_btc_13m_67c_single_entry_hold_v2: {
    strategyName: 'BTC 15m 13m/67c first-entry hold（已退役）',
    strategyRule: '13:00 起 / 67¢；全市场最先发生的有效 crossing 仅一笔，持有至结算',
  },
  crypto_15m_eth_12m_65c_bidirectional_v1: {
    strategyName: 'ETH 15m 12m/65c reversal',
    strategyRule: '12:00 起 / 65¢；各方向先低于阈值后首次触及/上穿各一笔',
  },
  crypto_15m_eth_13m_75c_bidirectional_v2: {
    strategyName: 'ETH 15m 13m/75c reversal',
    strategyRule: '13:00 起 / 75¢；各方向先低于阈值后首次触及/上穿各一笔',
  },
  crypto_15m_eth_14m_68c_single_entry_hold_v3: {
    strategyName: 'ETH 15m 14m/68c first-entry hold（已退役）',
    strategyRule: '14:00 起 / 68¢；全市场最先发生的有效 crossing 仅一笔，持有至结算',
  },
  btc_50m_80c: { strategyName: 'BTC Hourly 50m', strategyRule: '50m / 80¢' },
  btc_53m_80c: { strategyName: 'BTC Hourly 53m', strategyRule: '53m / 80¢' },
  btc_55m_80c_fallback: { strategyName: 'BTC Hourly 55m 兜底', strategyRule: '55m 起首次 crossing / 80¢' },
  eth_47m_80c: { strategyName: 'ETH Hourly 47m', strategyRule: '47m / 80¢' },
  eth_53m_80c: { strategyName: 'ETH Hourly 53m', strategyRule: '53m / 80¢' },
  eth_56m_70c_fallback: { strategyName: 'ETH Hourly 56m 兜底', strategyRule: '56m 起首次 crossing / 70¢' },
}

function auditStrategyPresentation(strategyKey: string | null, fallback: StrategyDefinition): AuditStrategyPresentation {
  if (strategyKey == null) {
    return {
      strategyName: `${fallback.asset} 历史订单（策略键缺失）`,
      strategyRule: '历史记录未保存 strategy_key，无法可靠还原具体策略腿',
    }
  }
  return AUDIT_STRATEGY_PRESENTATIONS[strategyKey] ?? {
    strategyName: strategyKey,
    strategyRule: '未登记策略键，规则无法由审计安全还原',
  }
}

const STRATEGIES: StrategyDefinition[] = [
  {
    id: 'hourly', name: 'Hourly additive threshold', asset: 'BTC + ETH', rule: 'BTC 50+53m / ETH 47+53m / 80¢',
    // v1 is preserved in SQLite for forensic audit, but it must not be
    // presented as results from the replacement additive strategy. Both the v1
    // one-entry ledger and the v2 per-leg attempts are shown so no Hourly
    // history is hidden.
    sources: [{ table: 'crypto_hourly_threshold_order_attempts' }, { table: 'crypto_hourly_threshold_orders' }], logFile: 'crypto-hourly-threshold-live.log',
  },
  {
    id: 'eth_15m', name: 'ETH 15m opposite-entry hold', asset: 'ETH', rule: '14m / 68¢ signal → opposite BUY ≤37¢; hold to settlement',
    // Filter by asset, not by a hardcoded strategy key: the worker has shipped
    // v1/v2/v3 keys over time, and pinning one key silently dropped every other
    // version from the audit list (leaving only Hourly rows). Both tables are
    // read so legacy `orders` rows and current `attempts` rows are all visible.
    sources: [
      { table: 'crypto_15m_threshold_order_attempts', asset: 'ETH' },
      { table: 'crypto_15m_threshold_orders', asset: 'ETH' },
    ], logFile: 'crypto-15m-eth-threshold-live.log',
  },
  {
    id: 'btc_15m', name: 'BTC 15m opposite-entry hold', asset: 'BTC', rule: '13m / 67¢ signal → opposite BUY ≤38¢; hold to settlement',
    sources: [
      { table: 'crypto_15m_threshold_order_attempts', asset: 'BTC' },
      { table: 'crypto_15m_threshold_orders', asset: 'BTC' },
    ], logFile: 'crypto-15m-btc-threshold-live.log',
  },
]

const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), '..', 'poly_data.db')
const LOG_DIR = process.env.LOG_DIR || '/var/log/poly-lite'

function tableExists(database: Database.Database, table: string) {
  return Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
}

function hasColumn(database: Database.Database, table: string, column: string) {
  return (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
    .some((item) => item.name === column)
}

function queryAuditSource(database: Database.Database, strategy: StrategyDefinition, source: AuditSource) {
  if (!tableExists(database, source.table)) {
    return { summary: { total: 0, claimed: 0, submitted: 0, rejected: 0 }, orders: [] as AuditRow[] }
  }
  const hasStrategyKey = hasColumn(database, source.table, 'strategy_key')
  const hasAsset = hasColumn(database, source.table, 'asset')
  // Do not guess an old table's strategy identity. Until its normal worker
  // migration runs, showing it as unavailable is safer than mixing it into the
  // wrong strategy's figures on this read-only page.
  if ((source.strategyKey && !hasStrategyKey) || (source.asset && !hasAsset)) {
    return { summary: { total: 0, claimed: 0, submitted: 0, rejected: 0 }, orders: [] as AuditRow[] }
  }
  const filters: string[] = []
  const parameters: string[] = []
  if (source.strategyKey) { filters.push('strategy_key = ?'); parameters.push(source.strategyKey) }
  if (source.asset) { filters.push('asset = ?'); parameters.push(source.asset) }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
  const summary = database.prepare(`SELECT
    COUNT(*) AS total,
    COALESCE(SUM(status = 'claimed'), 0) AS claimed,
    COALESCE(SUM(status = 'submitted'), 0) AS submitted,
    COALESCE(SUM(status = 'rejected'), 0) AS rejected
    FROM ${source.table} ${where}`).get(...parameters) as {
      total: number; claimed: number; submitted: number; rejected: number
    }
  const shares = source.table === 'crypto_15m_threshold_orders' || source.table === 'crypto_15m_threshold_order_attempts' ? 'requested_shares' : 'NULL'
  const attemptTable = hasColumn(database, source.table, 'attempt_key')
  const auditKey = attemptTable ? 'attempt_key' : 'condition_id'
  const strategyKey = hasStrategyKey ? 'strategy_key' : 'NULL'
  const monitorKey = hasColumn(database, source.table, 'monitor_key') ? 'monitor_key'
    : hasColumn(database, source.table, 'strategy_key') ? 'strategy_key' : 'NULL'
  const checkpointMinute = hasColumn(database, source.table, 'checkpoint_minute') ? 'checkpoint_minute' : 'NULL'
  const retryPrice = hasColumn(database, source.table, 'retry_price') ? 'retry_price' : 'NULL'
  const executionMaxPrice = hasColumn(database, source.table, 'execution_max_price') ? 'execution_max_price' : 'NULL'
  const entryJson = hasColumn(database, source.table, 'entry_json') ? 'entry_json' : 'NULL'
  const rows = database.prepare(`SELECT
    ${auditKey} AS audit_key, ${strategyKey} AS strategy_key, asset, condition_id, event_slug, outcome, status, ${monitorKey} AS monitor_key, ${checkpointMinute} AS checkpoint_minute, ${shares} AS requested_shares,
    requested_notional_usd, max_price, ${executionMaxPrice} AS execution_max_price, ${retryPrice} AS retry_price, exchange_order_id, error, claimed_at, submitted_at, updated_at, ${entryJson} AS entry_json
    FROM ${source.table} ${where}
    ORDER BY claimed_at DESC LIMIT 20`).all(...parameters) as Array<{
      audit_key: string; strategy_key: string | null; asset: string; condition_id: string; event_slug: string; outcome: string; status: AuditRow['status']; monitor_key: string | null; checkpoint_minute: number | null
      requested_shares: number | null; requested_notional_usd: number; max_price: number; execution_max_price: number | null; retry_price: number | null
      exchange_order_id: string | null; error: string | null; claimed_at: string; submitted_at: string | null; updated_at: string
      entry_json: string | null
    }>
  return {
    summary,
    orders: rows.map((row) => ({
      ...entrySignalEvidence(row.entry_json),
      ...auditStrategyPresentation(row.strategy_key, strategy),
      auditKey: `${source.table}:${row.audit_key}`, strategyId: strategy.id, strategyKey: row.strategy_key, asset: row.asset,
      conditionId: row.condition_id, eventSlug: row.event_slug, outcome: row.outcome, status: row.status,
      requestedShares: row.requested_shares, requestedNotionalUsd: row.requested_notional_usd,
      maxPrice: row.max_price, executionMaxPrice: row.execution_max_price, retryPrice: row.retry_price, exchangeOrderId: row.exchange_order_id, error: row.error,
      claimedAt: row.claimed_at, submittedAt: row.submitted_at, updatedAt: row.updated_at,
      monitorKey: row.monitor_key, checkpointMinute: row.checkpoint_minute,
    })),
  }
}

function queryStrategy(database: Database.Database, strategy: StrategyDefinition) {
  const sources = strategy.sources.map((source) => queryAuditSource(database, strategy, source))
  return {
    summary: sources.reduce((total, source) => ({
      total: total.total + source.summary.total,
      claimed: total.claimed + source.summary.claimed,
      submitted: total.submitted + source.summary.submitted,
      rejected: total.rejected + source.summary.rejected,
    }), { total: 0, claimed: 0, submitted: 0, rejected: 0 }),
    orders: sources.flatMap((source) => source.orders)
      .sort((left, right) => Date.parse(right.claimedAt) - Date.parse(left.claimedAt)).slice(0, 20),
  }
}

async function logActivity(filename: string) {
  try {
    const details = await stat(path.join(LOG_DIR, filename))
    const ageSeconds = Math.max(0, Math.floor((Date.now() - details.mtimeMs) / 1000))
    return { available: true, lastModifiedAt: details.mtime.toISOString(), ageSeconds }
  } catch {
    return { available: false, lastModifiedAt: null, ageSeconds: null }
  }
}

export async function GET() {
  try {
    // This endpoint opens a separate fileMustExist + readonly SQLite handle.
    // It intentionally has no repository calls or DDL, so dashboard refreshes
    // cannot mutate the order ledger or participate in an order transaction.
    const database = new Database(DB_PATH, { readonly: true, fileMustExist: true, timeout: 1_000 })
    try {
      const results = STRATEGIES.map((strategy) => ({ strategy, ...queryStrategy(database, strategy) }))
      const activities = await Promise.all(STRATEGIES.map((strategy) => logActivity(strategy.logFile)))
      return NextResponse.json({
        success: true,
        updatedAt: new Date().toISOString(),
        readOnly: true,
        strategies: results.map(({ strategy, summary }, index) => ({
          ...strategy, summary, log: activities[index],
        })),
        orders: results.flatMap(({ orders }) => orders)
          .sort((left, right) => Date.parse(right.claimedAt) - Date.parse(left.claimedAt))
          .slice(0, 30),
      })
    } finally {
      database.close()
    }
  } catch (error) {
    console.error('[CRYPTO-STRATEGIES][DASHBOARD] read-only query failed', error)
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '无法读取 Crypto 策略审计数据',
    }, { status: 503 })
  }
}
