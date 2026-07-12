import getDatabase from '../db'

export type ReportWindowCaptureRuntimeStatus = {
  enabled: boolean
  startedAt: string | null
  lastHeartbeatAt: string | null
  lastError: string | null
  details?: Record<string, unknown>
}

export type ReportWindowCaptureSessionRow = {
  id: number
  city_id: number
  city_name: string
  airport_code: string | null
  event_slug: string
  event_title: string
  bucket_label: string
  no_asset_id: string
  window_key: string
  window_starts_at: string
  window_ends_at: string
  status: 'running' | 'completed'
  trigger_bid: number
  trigger_ask: number
  trigger_at: string
  event_count: number
  dropped_event_count: number
  started_at: string
  stopped_at: string | null
}

export type ReportWindowCaptureEventRow = {
  id: number
  session_id: number
  event_type: 'last_trade_price'
  asset_id: string
  token_side: 'YES' | 'NO'
  trade_side: string | null
  price: number
  size: number
  no_best_bid: number | null
  no_best_ask: number | null
  event_timestamp: string | null
  received_at: string
  raw_json: string
}

export type PendingReportWindowCaptureEvent = Omit<ReportWindowCaptureEventRow, 'id'>

export type ReportWindowTradeFollowOrderRow = {
  id: number
  execution_key: string
  city_id: number
  city_name: string
  airport_code: string | null
  event_slug: string
  bucket_label: string
  no_asset_id: string
  window_key: string
  trigger_trade_price: number
  trigger_trade_size: number
  trigger_trade_notional: number
  observed_no_ask: number | null
  no_ask_cap: number
  notional_usd: number
  max_spend_usd: number
  order_type: 'FAK' | 'GTD'
  limit_price: number | null
  share_size: number | null
  expiration: number | null
  cancel_after_ms: number | null
  order_id: string | null
  cancel_status: 'pending' | 'requested' | 'failed' | null
  cancel_error: string | null
  cancelled_at: string | null
  status: 'pending' | 'skipped' | 'submitted' | 'failed'
  reason: string | null
  error: string | null
  response_json: string | null
  attempted_at: string
  completed_at: string | null
}

let initialized = false

class ReportWindowCaptureRepository {
  ensureTables() {
    if (initialized) return
    initialized = true
    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS report_window_capture_runtime_status (
        key TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL,
        started_at TEXT,
        last_heartbeat_at TEXT,
        last_error TEXT,
        details_json TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS report_window_capture_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_id INTEGER NOT NULL,
        city_name TEXT NOT NULL,
        airport_code TEXT,
        event_slug TEXT NOT NULL,
        event_title TEXT NOT NULL,
        bucket_label TEXT NOT NULL,
        no_asset_id TEXT NOT NULL,
        window_key TEXT NOT NULL,
        window_starts_at TEXT NOT NULL,
        window_ends_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'running',
        trigger_bid REAL NOT NULL,
        trigger_ask REAL NOT NULL,
        trigger_at TEXT NOT NULL,
        event_count INTEGER NOT NULL DEFAULT 0,
        dropped_event_count INTEGER NOT NULL DEFAULT 0,
        started_at TEXT NOT NULL,
        stopped_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(no_asset_id, window_key)
      );
      CREATE INDEX IF NOT EXISTS idx_report_window_capture_sessions_started
        ON report_window_capture_sessions(started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_report_window_capture_sessions_city_window
        ON report_window_capture_sessions(city_id, window_key DESC);
      CREATE INDEX IF NOT EXISTS idx_report_window_capture_sessions_running_end
        ON report_window_capture_sessions(status, window_ends_at);

      CREATE TABLE IF NOT EXISTS report_window_capture_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        token_side TEXT NOT NULL DEFAULT 'NO',
        trade_side TEXT,
        price REAL NOT NULL,
        size REAL NOT NULL,
        no_best_bid REAL,
        no_best_ask REAL,
        event_timestamp TEXT,
        received_at TEXT NOT NULL,
        raw_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (session_id) REFERENCES report_window_capture_sessions(id)
      );
      CREATE INDEX IF NOT EXISTS idx_report_window_capture_events_session_time
        ON report_window_capture_events(session_id, received_at ASC, id ASC);
      CREATE INDEX IF NOT EXISTS idx_report_window_capture_events_asset_time
        ON report_window_capture_events(asset_id, received_at DESC);

      CREATE TABLE IF NOT EXISTS report_window_trade_follow_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        execution_key TEXT NOT NULL UNIQUE,
        city_id INTEGER NOT NULL,
        city_name TEXT NOT NULL,
        airport_code TEXT,
        event_slug TEXT NOT NULL,
        bucket_label TEXT NOT NULL,
        no_asset_id TEXT NOT NULL,
        window_key TEXT NOT NULL,
        trigger_trade_price REAL NOT NULL,
        trigger_trade_size REAL NOT NULL,
        trigger_trade_notional REAL NOT NULL,
        observed_no_ask REAL,
        no_ask_cap REAL NOT NULL,
        notional_usd REAL NOT NULL,
        max_spend_usd REAL NOT NULL,
        order_type TEXT NOT NULL DEFAULT 'FAK',
        limit_price REAL,
        share_size REAL,
        expiration INTEGER,
        cancel_after_ms INTEGER,
        order_id TEXT,
        cancel_status TEXT,
        cancel_error TEXT,
        cancelled_at TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        reason TEXT,
        error TEXT,
        response_json TEXT,
        attempted_at TEXT NOT NULL,
        completed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_report_window_trade_follow_orders_attempted
        ON report_window_trade_follow_orders(attempted_at DESC);
      CREATE INDEX IF NOT EXISTS idx_report_window_trade_follow_orders_city_window
        ON report_window_trade_follow_orders(city_id, window_key DESC);
    `)

    const eventColumns = db.prepare(`PRAGMA table_info(report_window_capture_events)`).all() as Array<{ name: string }>
    if (!eventColumns.some((column) => column.name === 'token_side')) {
      db.exec(`ALTER TABLE report_window_capture_events ADD COLUMN token_side TEXT NOT NULL DEFAULT 'NO';`)
    }

    const tradeFollowColumns = db.prepare(`PRAGMA table_info(report_window_trade_follow_orders)`).all() as Array<{ name: string }>
    const addTradeFollowColumn = (name: string, definition: string) => {
      if (!tradeFollowColumns.some((column) => column.name === name)) db.exec(`ALTER TABLE report_window_trade_follow_orders ADD COLUMN ${name} ${definition};`)
    }
    addTradeFollowColumn('order_type', `TEXT NOT NULL DEFAULT 'FAK'`)
    addTradeFollowColumn('limit_price', 'REAL')
    addTradeFollowColumn('share_size', 'REAL')
    addTradeFollowColumn('expiration', 'INTEGER')
    addTradeFollowColumn('cancel_after_ms', 'INTEGER')
    addTradeFollowColumn('order_id', 'TEXT')
    addTradeFollowColumn('cancel_status', 'TEXT')
    addTradeFollowColumn('cancel_error', 'TEXT')
    addTradeFollowColumn('cancelled_at', 'TEXT')
  }

  updateRuntimeStatus(status: ReportWindowCaptureRuntimeStatus) {
    this.ensureTables()
    getDatabase().prepare(`
      INSERT INTO report_window_capture_runtime_status (
        key, enabled, started_at, last_heartbeat_at, last_error, details_json, updated_at
      ) VALUES ('worker', ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET
        enabled=excluded.enabled,
        started_at=excluded.started_at,
        last_heartbeat_at=excluded.last_heartbeat_at,
        last_error=excluded.last_error,
        details_json=excluded.details_json,
        updated_at=excluded.updated_at
    `).run(status.enabled ? 1 : 0, status.startedAt, status.lastHeartbeatAt, status.lastError, JSON.stringify(status.details ?? {}))
  }

  getRuntimeStatus(): ReportWindowCaptureRuntimeStatus {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT * FROM report_window_capture_runtime_status WHERE key = 'worker'`).get() as {
      enabled: number; started_at: string | null; last_heartbeat_at: string | null; last_error: string | null; details_json: string | null
    } | undefined
    if (!row) return { enabled: false, startedAt: null, lastHeartbeatAt: null, lastError: null }
    return {
      enabled: Boolean(row.enabled),
      startedAt: row.started_at,
      lastHeartbeatAt: row.last_heartbeat_at,
      lastError: row.last_error,
      details: row.details_json ? JSON.parse(row.details_json) as Record<string, unknown> : undefined,
    }
  }

  openSession(input: Omit<ReportWindowCaptureSessionRow, 'id' | 'status' | 'event_count' | 'dropped_event_count' | 'stopped_at'>) {
    this.ensureTables()
    const db = getDatabase()
    db.prepare(`
      INSERT OR IGNORE INTO report_window_capture_sessions (
        city_id, city_name, airport_code, event_slug, event_title, bucket_label, no_asset_id,
        window_key, window_starts_at, window_ends_at, trigger_bid, trigger_ask, trigger_at, started_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.city_id, input.city_name, input.airport_code, input.event_slug, input.event_title, input.bucket_label, input.no_asset_id,
      input.window_key, input.window_starts_at, input.window_ends_at, input.trigger_bid, input.trigger_ask, input.trigger_at, input.started_at,
    )
    return db.prepare(`SELECT * FROM report_window_capture_sessions WHERE no_asset_id=? AND window_key=?`).get(input.no_asset_id, input.window_key) as ReportWindowCaptureSessionRow
  }

  closeExpiredSessions(nowIso: string) {
    this.ensureTables()
    return getDatabase().prepare(`
      UPDATE report_window_capture_sessions
      SET status='completed', stopped_at=?, updated_at=datetime('now')
      WHERE status='running' AND window_ends_at <= ?
    `).run(nowIso, nowIso).changes
  }

  insertEvents(events: PendingReportWindowCaptureEvent[], maxEventsPerSession: number) {
    if (!events.length) return { inserted: 0, dropped: 0 }
    this.ensureTables()
    const db = getDatabase()
    const count = db.prepare(`SELECT event_count FROM report_window_capture_sessions WHERE id=?`)
    const insert = db.prepare(`
      INSERT INTO report_window_capture_events (
        session_id, event_type, asset_id, token_side, trade_side, price, size, no_best_bid, no_best_ask,
        event_timestamp, received_at, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const increment = db.prepare(`UPDATE report_window_capture_sessions SET event_count=event_count+1, updated_at=datetime('now') WHERE id=?`)
    const dropped = db.prepare(`UPDATE report_window_capture_sessions SET dropped_event_count=dropped_event_count+1, updated_at=datetime('now') WHERE id=?`)
    let inserted = 0
    let skipped = 0
    const write = db.transaction(() => {
      const counts = new Map<number, number>()
      for (const event of events) {
        const current = counts.get(event.session_id) ?? Number((count.get(event.session_id) as { event_count?: number } | undefined)?.event_count ?? 0)
        if (current >= maxEventsPerSession) {
          dropped.run(event.session_id)
          skipped += 1
          continue
        }
        insert.run(event.session_id, event.event_type, event.asset_id, event.token_side, event.trade_side, event.price, event.size, event.no_best_bid, event.no_best_ask, event.event_timestamp, event.received_at, event.raw_json)
        increment.run(event.session_id)
        counts.set(event.session_id, current + 1)
        inserted += 1
      }
    })
    write()
    return { inserted, dropped: skipped }
  }

  listSessions(limit = 100): ReportWindowCaptureSessionRow[] {
    this.ensureTables()
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)))
    return getDatabase().prepare(`SELECT * FROM report_window_capture_sessions ORDER BY started_at DESC, id DESC LIMIT ?`).all(safeLimit) as ReportWindowCaptureSessionRow[]
  }

  getSession(id: number) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM report_window_capture_sessions WHERE id=?`).get(id) as ReportWindowCaptureSessionRow | undefined
  }

  listEvents(sessionId: number, limit = 5_000): ReportWindowCaptureEventRow[] {
    this.ensureTables()
    const safeLimit = Math.max(1, Math.min(10_000, Math.floor(limit)))
    return getDatabase().prepare(`
      SELECT * FROM report_window_capture_events
      WHERE session_id=?
      ORDER BY received_at ASC, id ASC
      LIMIT ?
    `).all(sessionId, safeLimit) as ReportWindowCaptureEventRow[]
  }

  claimTradeFollowOrder(input: Omit<ReportWindowTradeFollowOrderRow, 'id' | 'status' | 'reason' | 'error' | 'response_json' | 'completed_at' | 'cancel_status' | 'cancel_error' | 'cancelled_at'>) {
    this.ensureTables()
    return getDatabase().prepare(`
      INSERT OR IGNORE INTO report_window_trade_follow_orders (
        execution_key, city_id, city_name, airport_code, event_slug, bucket_label, no_asset_id, window_key,
        trigger_trade_price, trigger_trade_size, trigger_trade_notional, observed_no_ask, no_ask_cap,
        notional_usd, max_spend_usd, order_type, limit_price, share_size, expiration, cancel_after_ms, order_id, attempted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.execution_key, input.city_id, input.city_name, input.airport_code, input.event_slug, input.bucket_label, input.no_asset_id, input.window_key,
      input.trigger_trade_price, input.trigger_trade_size, input.trigger_trade_notional, input.observed_no_ask, input.no_ask_cap,
      input.notional_usd, input.max_spend_usd, input.order_type, input.limit_price, input.share_size, input.expiration, input.cancel_after_ms, input.order_id, input.attempted_at,
    ).changes > 0
  }

  updateTradeFollowOrder(executionKey: string, input: Pick<ReportWindowTradeFollowOrderRow, 'status'> & Partial<Pick<ReportWindowTradeFollowOrderRow, 'reason' | 'error' | 'response_json' | 'observed_no_ask'>>) {
    this.ensureTables()
    getDatabase().prepare(`
      UPDATE report_window_trade_follow_orders
      SET status=?, reason=?, error=?, response_json=?, observed_no_ask=?, completed_at=datetime('now'), updated_at=datetime('now')
      WHERE execution_key=?
    `).run(input.status, input.reason ?? null, input.error ?? null, input.response_json ?? null, input.observed_no_ask ?? null, executionKey)
  }

  updateTradeFollowCancel(executionKey: string, input: Pick<ReportWindowTradeFollowOrderRow, 'cancel_status'> & Pick<ReportWindowTradeFollowOrderRow, 'reason'> & Partial<Pick<ReportWindowTradeFollowOrderRow, 'cancel_error' | 'response_json'>>) {
    this.ensureTables()
    getDatabase().prepare(`
      UPDATE report_window_trade_follow_orders
      SET reason=?, cancel_status=?, cancel_error=?, response_json=?, cancelled_at=datetime('now'), updated_at=datetime('now')
      WHERE execution_key=?
    `).run(input.reason, input.cancel_status, input.cancel_error ?? null, input.response_json ?? null, executionKey)
  }

  listTradeFollowOrders(limit = 100): ReportWindowTradeFollowOrderRow[] {
    this.ensureTables()
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)))
    return getDatabase().prepare(`SELECT * FROM report_window_trade_follow_orders ORDER BY attempted_at DESC, id DESC LIMIT ?`).all(safeLimit) as ReportWindowTradeFollowOrderRow[]
  }

  pruneOlderThan(cutoffIso: string) {
    this.ensureTables()
    const db = getDatabase()
    const remove = db.transaction(() => {
      const events = db.prepare(`DELETE FROM report_window_capture_events WHERE session_id IN (SELECT id FROM report_window_capture_sessions WHERE started_at < ?)`)
        .run(cutoffIso).changes
      const sessions = db.prepare(`DELETE FROM report_window_capture_sessions WHERE started_at < ?`).run(cutoffIso).changes
      const orders = db.prepare(`DELETE FROM report_window_trade_follow_orders WHERE attempted_at < ?`).run(cutoffIso).changes
      return { sessions, events, orders }
    })
    return remove()
  }
}

export const reportWindowCaptureRepository = new ReportWindowCaptureRepository()
