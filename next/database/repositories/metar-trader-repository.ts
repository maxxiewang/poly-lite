import getDatabase, { checkpoint } from '../db'

export type MetarExecutionInput = {
  executionKey: string; cityId: number; cityName: string; eventSlug: string; bucketLabel: string; tokenId: string
  metarDedupeKey: string; metarObservedAt: string; metarRaw: string; observedAsk: number | null
  noAskCap: number; notionalUsd: number; maxSpendUsd: number
}

export type MetarTraderRuntimeStatus = {
  enabled: boolean; startedAt: string | null; lastHeartbeatAt: string | null; lastError: string | null; details?: Record<string, unknown>
}

export type MetarTraderExecutionRow = {
  id: number; city_name: string; event_slug: string; bucket_label: string; token_id: string
  metar_observed_at: string; observed_ask: number | null; no_ask_cap: number; notional_usd: number; max_spend_usd: number
  order_type: string; status: string; reason: string | null; error: string | null; attempted_at: string; updated_at: string
}

export type MetarTraderSourceEventRow = {
  id: number; source: string; icao: string; observed_at: string; arrived_at: string | null; raw_metar: string
  dedupe_key: string; received_at: string; consumption_status: string | null; consumption_detail: string | null
}

let initialized = false
const json = (value: unknown) => JSON.stringify(value ?? null)

class MetarTraderRepository {
  ensureTables() {
    if (initialized) return
    initialized = true
    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS metar_trader_runtime_status (
        key TEXT PRIMARY KEY, enabled INTEGER NOT NULL, started_at TEXT, last_heartbeat_at TEXT,
        last_error TEXT, details_json TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS metar_trader_executions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, execution_key TEXT NOT NULL UNIQUE, city_id INTEGER NOT NULL,
        city_name TEXT NOT NULL, event_slug TEXT NOT NULL, bucket_label TEXT NOT NULL, token_id TEXT NOT NULL,
        metar_dedupe_key TEXT NOT NULL, metar_observed_at TEXT NOT NULL, metar_raw TEXT NOT NULL,
        observed_ask REAL, no_ask_cap REAL NOT NULL, notional_usd REAL NOT NULL, max_spend_usd REAL NOT NULL,
        order_type TEXT NOT NULL, status TEXT NOT NULL, reason TEXT, response_json TEXT NOT NULL DEFAULT '{}',
        error TEXT, attempted_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_metar_trader_executions_status ON metar_trader_executions(status, attempted_at DESC);
      CREATE TABLE IF NOT EXISTS metar_trader_source_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, icao TEXT NOT NULL, observed_at TEXT NOT NULL,
        arrived_at TEXT, raw_metar TEXT NOT NULL, dedupe_key TEXT NOT NULL UNIQUE, received_at TEXT NOT NULL,
        consumption_status TEXT, consumption_detail TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_metar_trader_source_events_received ON metar_trader_source_events(received_at DESC);
      CREATE TABLE IF NOT EXISTS metar_trader_report_windows (
        station_icao TEXT NOT NULL, local_date TEXT NOT NULL, report_minute INTEGER NOT NULL,
        first_seen_dedupe_key TEXT, completed_at TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY(station_icao, local_date, report_minute)
      );
    `)
  }

  getRuntimeStatus(): MetarTraderRuntimeStatus {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT * FROM metar_trader_runtime_status WHERE key = 'worker'`).get() as { enabled: number; started_at: string | null; last_heartbeat_at: string | null; last_error: string | null; details_json: string | null } | undefined
    if (!row) return { enabled: false, startedAt: null, lastHeartbeatAt: null, lastError: null }
    return { enabled: Boolean(row.enabled), startedAt: row.started_at, lastHeartbeatAt: row.last_heartbeat_at, lastError: row.last_error, details: row.details_json ? JSON.parse(row.details_json) as Record<string, unknown> : undefined }
  }

  updateRuntimeStatus(status: MetarTraderRuntimeStatus) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO metar_trader_runtime_status (key, enabled, started_at, last_heartbeat_at, last_error, details_json, updated_at)
      VALUES ('worker', ?, ?, ?, ?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled, started_at=excluded.started_at, last_heartbeat_at=excluded.last_heartbeat_at, last_error=excluded.last_error, details_json=excluded.details_json, updated_at=excluded.updated_at`)
      .run(status.enabled ? 1 : 0, status.startedAt, status.lastHeartbeatAt, status.lastError, json(status.details))
    checkpoint()
  }

  claimExecution(input: MetarExecutionInput) {
    this.ensureTables()
    const result = getDatabase().prepare(`INSERT OR IGNORE INTO metar_trader_executions (
      execution_key, city_id, city_name, event_slug, bucket_label, token_id, metar_dedupe_key, metar_observed_at,
      metar_raw, observed_ask, no_ask_cap, notional_usd, max_spend_usd, order_type, status, reason, attempted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FAK', 'pending', 'claimed', ?)`)
      .run(input.executionKey, input.cityId, input.cityName, input.eventSlug, input.bucketLabel, input.tokenId, input.metarDedupeKey, input.metarObservedAt, input.metarRaw, input.observedAsk, input.noAskCap, input.notionalUsd, input.maxSpendUsd, new Date().toISOString())
    checkpoint()
    return result.changes > 0
  }

  updateExecution(key: string, update: { status: 'skipped' | 'submitted' | 'failed'; reason: string; observedAsk?: number | null; response?: unknown; error?: string | null }) {
    this.ensureTables()
    getDatabase().prepare(`UPDATE metar_trader_executions SET status=?, reason=?, observed_ask=COALESCE(?, observed_ask), response_json=?, error=?, updated_at=datetime('now') WHERE execution_key=?`)
      .run(update.status, update.reason, update.observedAsk ?? null, json(update.response), update.error ?? null, key)
    checkpoint()
  }

  listExecutions(limit = 100): MetarTraderExecutionRow[] {
    this.ensureTables()
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)))
    return getDatabase().prepare(`SELECT id, city_name, event_slug, bucket_label, token_id, metar_observed_at, observed_ask, no_ask_cap, notional_usd, max_spend_usd, order_type, status, reason, error, attempted_at, updated_at FROM metar_trader_executions ORDER BY attempted_at DESC LIMIT ?`).all(safeLimit) as MetarTraderExecutionRow[]
  }

  recordSourceEvent(input: { source: string; icao: string; observedAt: string; arrivedAt: string | null; rawMetar: string; dedupeKey: string }) {
    this.ensureTables()
    const result = getDatabase().prepare(`INSERT OR IGNORE INTO metar_trader_source_events (source, icao, observed_at, arrived_at, raw_metar, dedupe_key, received_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(input.source, input.icao, input.observedAt, input.arrivedAt, input.rawMetar, input.dedupeKey, new Date().toISOString())
    if (result.changes) {
      // A bounded audit trail confirms delivery without recreating the old raw-event table bloat.
      getDatabase().prepare(`DELETE FROM metar_trader_source_events WHERE id NOT IN (SELECT id FROM metar_trader_source_events ORDER BY id DESC LIMIT 500)`).run()
      checkpoint()
    }
    return result.changes > 0
  }

  updateSourceEventConsumption(dedupeKey: string, status: string, detail: string) {
    this.ensureTables()
    getDatabase().prepare(`UPDATE metar_trader_source_events SET consumption_status=?, consumption_detail=?, updated_at=datetime('now') WHERE dedupe_key=?`).run(status, detail, dedupeKey)
    checkpoint()
  }

  listSourceEvents(limit = 40): MetarTraderSourceEventRow[] {
    this.ensureTables()
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)))
    return getDatabase().prepare(`SELECT id, source, icao, observed_at, arrived_at, raw_metar, dedupe_key, received_at, consumption_status, consumption_detail FROM metar_trader_source_events ORDER BY id DESC LIMIT ?`).all(safeLimit) as MetarTraderSourceEventRow[]
  }

  isReportWindowCompleted(stationIcao: string, localDate: string, reportMinute: number) {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT completed_at FROM metar_trader_report_windows WHERE station_icao=? AND local_date=? AND report_minute=?`).get(stationIcao, localDate, reportMinute) as { completed_at: string | null } | undefined
    return Boolean(row?.completed_at)
  }

  completeReportWindow(input: { stationIcao: string; localDate: string; reportMinute: number; dedupeKey: string }) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO metar_trader_report_windows (station_icao, local_date, report_minute, first_seen_dedupe_key, completed_at, updated_at)
      VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
      ON CONFLICT(station_icao, local_date, report_minute) DO UPDATE SET
        first_seen_dedupe_key=excluded.first_seen_dedupe_key, completed_at=COALESCE(metar_trader_report_windows.completed_at, excluded.completed_at), updated_at=excluded.updated_at`)
      .run(input.stationIcao, input.localDate, input.reportMinute, input.dedupeKey)
    checkpoint()
  }
}

export const metarTraderRepository = new MetarTraderRepository()
