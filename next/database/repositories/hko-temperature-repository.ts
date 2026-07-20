import getDatabase from '../db'
import type { HkoTemperaturePollResult } from '@/services/hko-temperature/types'

export type HkoTemperatureRuntimeStatus = {
  enabled: boolean
  startedAt: string | null
  lastHeartbeatAt: string | null
  lastError: string | null
  details?: Record<string, unknown>
}

export type HkoTemperaturePollLogRow = {
  id: number; requested_at: string; responded_at: string | null; latency_ms: number | null; http_status: number | null
  source_reading_header: string | null; source_reading_at_hkt: string | null; temperature: number | null
  max_temperature: number | null; min_temperature: number | null; raw_hko_row: string | null; error: string | null
}

export type HkoTemperatureReportWindowRow = {
  window_key: string; expected_reading_at_hkt: string; source_reading_at_hkt: string | null; detected_at: string
}

export type HkoTemperatureExecutionRow = {
  id: number; market_date_hkt: string; market_kind: 'highest' | 'lowest'; target_bucket: number
  event_slug: string | null; token_id: string | null; source_reading_at_hkt: string; observed_temperature: number
  observed_no_ask: number | null; no_ask_cap: number | null; notional_usd: number | null; max_spend_usd: number | null
  status: 'pending' | 'skipped' | 'submitted' | 'failed'; reason: string | null; error: string | null; attempted_at: string; updated_at: string
}

let initialized = false
const json = (value: unknown) => JSON.stringify(value ?? null)

class HkoTemperatureRepository {
  ensureTables() {
    if (initialized) return
    initialized = true
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS hko_temperature_runtime_status (
        key TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL,
        started_at TEXT,
        last_heartbeat_at TEXT,
        last_error TEXT,
        details_json TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS hko_temperature_poll_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        requested_at TEXT NOT NULL,
        responded_at TEXT,
        latency_ms INTEGER,
        http_status INTEGER,
        source_reading_header TEXT,
        source_reading_at_hkt TEXT,
        source_reading_at_iso TEXT,
        temperature REAL,
        max_temperature REAL,
        min_temperature REAL,
        raw_hko_row TEXT,
        error TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_hko_temperature_poll_log_requested ON hko_temperature_poll_log(requested_at DESC);
      CREATE INDEX IF NOT EXISTS idx_hko_temperature_poll_log_source ON hko_temperature_poll_log(source_reading_at_iso DESC);
      CREATE TABLE IF NOT EXISTS hko_temperature_report_windows (
        window_key TEXT PRIMARY KEY,
        expected_reading_at_hkt TEXT NOT NULL,
        source_reading_at_hkt TEXT,
        detected_at TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS hko_temperature_market_cache (
        market_date_hkt TEXT NOT NULL,
        market_kind TEXT NOT NULL CHECK (market_kind IN ('highest', 'lowest')),
        event_slug TEXT,
        condition_id TEXT,
        market_payload_json TEXT,
        refreshed_at TEXT NOT NULL,
        PRIMARY KEY (market_date_hkt, market_kind)
      );
      CREATE TABLE IF NOT EXISTS hko_temperature_executions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        execution_key TEXT NOT NULL UNIQUE,
        market_date_hkt TEXT NOT NULL,
        market_kind TEXT NOT NULL,
        target_bucket INTEGER NOT NULL,
        source_reading_at_hkt TEXT NOT NULL,
        observed_temperature REAL NOT NULL,
        event_slug TEXT,
        token_id TEXT,
        observed_no_ask REAL,
        no_ask_cap REAL,
        notional_usd REAL,
        max_spend_usd REAL,
        status TEXT NOT NULL,
        reason TEXT,
        response_json TEXT NOT NULL DEFAULT '{}',
        error TEXT,
        attempted_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_hko_temperature_executions_date ON hko_temperature_executions(market_date_hkt, market_kind, target_bucket);
    `)
    this.ensureColumn('hko_temperature_executions', 'event_slug', 'TEXT')
    this.ensureColumn('hko_temperature_executions', 'token_id', 'TEXT')
    this.ensureColumn('hko_temperature_executions', 'observed_no_ask', 'REAL')
    this.ensureColumn('hko_temperature_executions', 'no_ask_cap', 'REAL')
    this.ensureColumn('hko_temperature_executions', 'notional_usd', 'REAL')
    this.ensureColumn('hko_temperature_executions', 'max_spend_usd', 'REAL')
    this.ensureColumn('hko_temperature_executions', 'response_json', "TEXT NOT NULL DEFAULT '{}'")
    this.ensureColumn('hko_temperature_executions', 'error', 'TEXT')
    this.ensureColumn('hko_temperature_executions', 'attempted_at', "TEXT NOT NULL DEFAULT ''")
  }

  private ensureColumn(table: string, column: string, definition: string) {
    const columns = getDatabase().prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
    if (!columns.some((item) => item.name === column)) getDatabase().exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }

  updateRuntimeStatus(status: HkoTemperatureRuntimeStatus) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO hko_temperature_runtime_status (key, enabled, started_at, last_heartbeat_at, last_error, details_json, updated_at)
      VALUES ('worker', ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled, started_at=excluded.started_at, last_heartbeat_at=excluded.last_heartbeat_at, last_error=excluded.last_error, details_json=excluded.details_json, updated_at=excluded.updated_at`)
      .run(status.enabled ? 1 : 0, status.startedAt, status.lastHeartbeatAt, status.lastError, json(status.details))
  }

  getRuntimeStatus(): HkoTemperatureRuntimeStatus {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT enabled, started_at, last_heartbeat_at, last_error, details_json FROM hko_temperature_runtime_status WHERE key='worker'`).get() as {
      enabled: number; started_at: string | null; last_heartbeat_at: string | null; last_error: string | null; details_json: string | null
    } | undefined
    if (!row) return { enabled: false, startedAt: null, lastHeartbeatAt: null, lastError: null }
    return {
      enabled: Boolean(row.enabled), startedAt: row.started_at, lastHeartbeatAt: row.last_heartbeat_at, lastError: row.last_error,
      details: row.details_json ? JSON.parse(row.details_json) as Record<string, unknown> : undefined,
    }
  }

  recordPoll(result: HkoTemperaturePollResult) {
    this.ensureTables()
    const { reading } = result
    getDatabase().prepare(`INSERT INTO hko_temperature_poll_log (
      requested_at, responded_at, latency_ms, http_status, source_reading_header, source_reading_at_hkt,
      source_reading_at_iso, temperature, max_temperature, min_temperature, raw_hko_row
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(result.requestedAt, result.respondedAt, result.latencyMs, result.httpStatus, result.sourceReadingHeader,
        reading.sourceReadingAtHkt, reading.sourceReadingAtIso, reading.temperature, reading.maxTemperature, reading.minTemperature, reading.rawHkoRow)
  }

  recordPollFailure(input: { requestedAt: string; respondedAt: string; latencyMs: number; httpStatus: number | null; error: string }) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO hko_temperature_poll_log (requested_at, responded_at, latency_ms, http_status, error)
      VALUES (?, ?, ?, ?, ?)`).run(input.requestedAt, input.respondedAt, input.latencyMs, input.httpStatus, input.error)
  }

  isReportWindowCompleted(windowKey: string) {
    this.ensureTables()
    return Boolean(getDatabase().prepare(`SELECT 1 FROM hko_temperature_report_windows WHERE window_key=?`).get(windowKey))
  }

  completeReportWindow(input: { windowKey: string; expectedReadingAtHkt: string; sourceReadingAtHkt: string }) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO hko_temperature_report_windows (window_key, expected_reading_at_hkt, source_reading_at_hkt, detected_at, updated_at)
      VALUES (?, ?, ?, ?, datetime('now'))
      ON CONFLICT(window_key) DO UPDATE SET source_reading_at_hkt=excluded.source_reading_at_hkt, updated_at=excluded.updated_at`)
      .run(input.windowKey, input.expectedReadingAtHkt, input.sourceReadingAtHkt, new Date().toISOString())
  }

  listPolls(limit = 100): HkoTemperaturePollLogRow[] {
    this.ensureTables()
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)))
    return getDatabase().prepare(`SELECT id, requested_at, responded_at, latency_ms, http_status, source_reading_header,
      source_reading_at_hkt, temperature, max_temperature, min_temperature, raw_hko_row, error
      FROM hko_temperature_poll_log ORDER BY id DESC LIMIT ?`).all(safeLimit) as HkoTemperaturePollLogRow[]
  }

  listReportWindows(limit = 30): HkoTemperatureReportWindowRow[] {
    this.ensureTables()
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)))
    return getDatabase().prepare(`SELECT window_key, expected_reading_at_hkt, source_reading_at_hkt, detected_at
      FROM hko_temperature_report_windows ORDER BY detected_at DESC LIMIT ?`).all(safeLimit) as HkoTemperatureReportWindowRow[]
  }

  upsertMarketCache(input: { marketDateHkt: string; marketKind: 'highest' | 'lowest'; eventSlug: string; conditionId: string | null; payload: unknown }) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO hko_temperature_market_cache (market_date_hkt, market_kind, event_slug, condition_id, market_payload_json, refreshed_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(market_date_hkt, market_kind) DO UPDATE SET
      event_slug=excluded.event_slug, condition_id=excluded.condition_id, market_payload_json=excluded.market_payload_json, refreshed_at=excluded.refreshed_at`)
      .run(input.marketDateHkt, input.marketKind, input.eventSlug, input.conditionId, json(input.payload), new Date().toISOString())
  }

  claimExecution(input: { executionKey: string; marketDateHkt: string; marketKind: 'highest' | 'lowest'; targetBucket: number; sourceReadingAtHkt: string; observedTemperature: number; eventSlug: string | null; tokenId: string | null; observedNoAsk: number | null; noAskCap: number; notionalUsd: number; maxSpendUsd: number }) {
    this.ensureTables()
    const result = getDatabase().prepare(`INSERT OR IGNORE INTO hko_temperature_executions (
      execution_key, market_date_hkt, market_kind, target_bucket, source_reading_at_hkt, observed_temperature,
      event_slug, token_id, observed_no_ask, no_ask_cap, notional_usd, max_spend_usd, status, reason, attempted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'claimed', ?)`)
      .run(input.executionKey, input.marketDateHkt, input.marketKind, input.targetBucket, input.sourceReadingAtHkt, input.observedTemperature,
        input.eventSlug, input.tokenId, input.observedNoAsk, input.noAskCap, input.notionalUsd, input.maxSpendUsd, new Date().toISOString())
    return result.changes > 0
  }

  updateExecution(executionKey: string, update: { status: 'skipped' | 'submitted' | 'failed'; reason: string; observedNoAsk?: number | null; response?: unknown; error?: string | null }) {
    this.ensureTables()
    getDatabase().prepare(`UPDATE hko_temperature_executions SET status=?, reason=?, observed_no_ask=COALESCE(?, observed_no_ask), response_json=?, error=?, updated_at=datetime('now') WHERE execution_key=?`)
      .run(update.status, update.reason, update.observedNoAsk ?? null, json(update.response), update.error ?? null, executionKey)
  }

  listExecutions(limit = 100): HkoTemperatureExecutionRow[] {
    this.ensureTables()
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)))
    return getDatabase().prepare(`SELECT id, market_date_hkt, market_kind, target_bucket, event_slug, token_id, source_reading_at_hkt,
      observed_temperature, observed_no_ask, no_ask_cap, notional_usd, max_spend_usd, status, reason, error, attempted_at, updated_at
      FROM hko_temperature_executions ORDER BY id DESC LIMIT ?`).all(safeLimit) as HkoTemperatureExecutionRow[]
  }
}

export const hkoTemperatureRepository = new HkoTemperatureRepository()
