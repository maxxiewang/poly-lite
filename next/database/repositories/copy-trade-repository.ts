import getDatabase from '../db'

export type CopyTradeStatus = 'pending' | 'submitted' | 'failed' | 'skipped'

export type CopyTradeRuntimeStatus = {
  enabled: boolean
  startedAt: string | null
  lastHeartbeatAt: string | null
  lastError: string | null
  details?: Record<string, unknown>
}

export type CopyTradeOrder = {
  id: number
  event_key: string
  source_wallet: string
  source_transaction_hash: string | null
  source_timestamp: number | null
  event_slug: string | null
  market_slug: string | null
  condition_id: string | null
  asset_id: string
  outcome: string | null
  title: string | null
  target_price: number | null
  target_size: number | null
  target_usdc_size: number | null
  amount_usd: number
  max_spend_usd: number
  status: CopyTradeStatus
  reason: string | null
  error: string | null
  detected_at: string
  attempted_at: string
  updated_at: string
}

let initialized = false
const json = (value: unknown) => JSON.stringify(value ?? null)

class CopyTradeRepository {
  ensureTables() {
    if (initialized) return
    initialized = true
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS copy_trade_runtime_status (
        key TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL,
        started_at TEXT,
        last_heartbeat_at TEXT,
        last_error TEXT,
        details_json TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS copy_trade_cursors (
        source_wallet TEXT PRIMARY KEY,
        last_timestamp INTEGER NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS copy_trade_seen_activities (
        source_key TEXT PRIMARY KEY,
        source_wallet TEXT NOT NULL,
        source_timestamp INTEGER,
        first_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_copy_trade_seen_activities_wallet_timestamp ON copy_trade_seen_activities(source_wallet, source_timestamp DESC);
      CREATE TABLE IF NOT EXISTS copy_trade_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_key TEXT NOT NULL UNIQUE,
        source_wallet TEXT NOT NULL,
        source_transaction_hash TEXT,
        source_timestamp INTEGER,
        event_slug TEXT,
        market_slug TEXT,
        condition_id TEXT,
        asset_id TEXT NOT NULL,
        outcome TEXT,
        title TEXT,
        target_price REAL,
        target_size REAL,
        target_usdc_size REAL,
        amount_usd REAL NOT NULL,
        max_spend_usd REAL NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'submitted', 'failed', 'skipped')),
        reason TEXT,
        response_json TEXT NOT NULL DEFAULT '{}',
        error TEXT,
        detected_at TEXT NOT NULL,
        attempted_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_copy_trade_orders_detected ON copy_trade_orders(detected_at DESC);
      CREATE INDEX IF NOT EXISTS idx_copy_trade_orders_wallet_timestamp ON copy_trade_orders(source_wallet, source_timestamp DESC);
    `)
  }

  updateRuntimeStatus(status: CopyTradeRuntimeStatus) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO copy_trade_runtime_status (key, enabled, started_at, last_heartbeat_at, last_error, details_json, updated_at)
      VALUES ('worker', ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled, started_at=excluded.started_at, last_heartbeat_at=excluded.last_heartbeat_at, last_error=excluded.last_error, details_json=excluded.details_json, updated_at=excluded.updated_at`)
      .run(status.enabled ? 1 : 0, status.startedAt, status.lastHeartbeatAt, status.lastError, json(status.details))
  }

  getRuntimeStatus(): CopyTradeRuntimeStatus {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT enabled, started_at, last_heartbeat_at, last_error, details_json FROM copy_trade_runtime_status WHERE key='worker'`).get() as {
      enabled: number; started_at: string | null; last_heartbeat_at: string | null; last_error: string | null; details_json: string | null
    } | undefined
    if (!row) return { enabled: false, startedAt: null, lastHeartbeatAt: null, lastError: null }
    return { enabled: Boolean(row.enabled), startedAt: row.started_at, lastHeartbeatAt: row.last_heartbeat_at, lastError: row.last_error, details: row.details_json ? JSON.parse(row.details_json) as Record<string, unknown> : undefined }
  }

  getCursor(sourceWallet: string) {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT last_timestamp FROM copy_trade_cursors WHERE source_wallet=?`).get(sourceWallet.toLowerCase()) as { last_timestamp: number } | undefined
    return row?.last_timestamp ?? null
  }

  setCursor(sourceWallet: string, timestamp: number) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO copy_trade_cursors (source_wallet, last_timestamp, updated_at) VALUES (?, ?, datetime('now'))
      ON CONFLICT(source_wallet) DO UPDATE SET last_timestamp=MAX(last_timestamp, excluded.last_timestamp), updated_at=datetime('now')`)
      .run(sourceWallet.toLowerCase(), timestamp)
  }

  claimSourceActivity(input: { sourceKey: string; sourceWallet: string; sourceTimestamp: number | null }) {
    this.ensureTables()
    const result = getDatabase().prepare(`INSERT OR IGNORE INTO copy_trade_seen_activities (source_key, source_wallet, source_timestamp) VALUES (?, ?, ?)`)
      .run(input.sourceKey, input.sourceWallet.toLowerCase(), input.sourceTimestamp)
    return result.changes > 0
  }

  claimOrder(input: Omit<CopyTradeOrder, 'id' | 'status' | 'reason' | 'error' | 'updated_at'>) {
    this.ensureTables()
    const result = getDatabase().prepare(`INSERT OR IGNORE INTO copy_trade_orders (
      event_key, source_wallet, source_transaction_hash, source_timestamp, event_slug, market_slug, condition_id,
      asset_id, outcome, title, target_price, target_size, target_usdc_size, amount_usd, max_spend_usd,
      status, reason, detected_at, attempted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'claimed', ?, ?)`)
      .run(input.event_key, input.source_wallet.toLowerCase(), input.source_transaction_hash, input.source_timestamp,
        input.event_slug, input.market_slug, input.condition_id, input.asset_id, input.outcome, input.title,
        input.target_price, input.target_size, input.target_usdc_size, input.amount_usd, input.max_spend_usd,
        input.detected_at, input.attempted_at)
    return result.changes > 0
  }

  updateOrder(eventKey: string, update: { status: Exclude<CopyTradeStatus, 'pending'>; reason: string; response?: unknown; error?: string | null }) {
    this.ensureTables()
    getDatabase().prepare(`UPDATE copy_trade_orders SET status=?, reason=?, response_json=?, error=?, updated_at=datetime('now') WHERE event_key=?`)
      .run(update.status, update.reason, json(update.response), update.error ?? null, eventKey)
  }

  listOrders(limit = 100): CopyTradeOrder[] {
    this.ensureTables()
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)))
    return getDatabase().prepare(`SELECT id, event_key, source_wallet, source_transaction_hash, source_timestamp, event_slug, market_slug,
      condition_id, asset_id, outcome, title, target_price, target_size, target_usdc_size, amount_usd, max_spend_usd,
      status, reason, error, detected_at, attempted_at, updated_at
      FROM copy_trade_orders ORDER BY id DESC LIMIT ?`).all(safeLimit) as CopyTradeOrder[]
  }
}

export const copyTradeRepository = new CopyTradeRepository()
