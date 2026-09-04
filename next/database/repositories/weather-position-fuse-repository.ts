import getDatabase, { checkpoint } from '../db'

export type WeatherPositionFuseRuntimeStatus = {
  enabled: boolean
  startedAt: string | null
  lastHeartbeatAt: string | null
  lastError: string | null
  details?: Record<string, unknown>
}

export type WeatherPositionFuseSellControl = {
  enabled: boolean
  updatedAt: string | null
}

export type FuseExitRow = {
  id: number
  execution_key: string
  event_id: number
  event_slug: string
  station_icao: string
  city_name: string
  metar_dedupe_key: string
  metar_observed_at: string
  metar_raw: string
  abnormal_codes: string
  weather_source: 'METAR' | 'SPECI' | 'TAF' | null
  local_date: string | null
  trigger_type: 'abnormal_weather' | 'speci_impact' | 'signal_condition_invalidated'
  signal_id: number | null
  trigger_reason: string | null
  trigger_snapshot_json: string
  bucket_label: string | null
  asset_id: string
  condition_id: string
  initial_size: number
  remaining_size: number
  passive_attempts: number
  fak_attempts: number
  status: 'exiting' | 'completed' | 'partial' | 'failed' | 'shadow' | 'dust'
  reason: string | null
  error: string | null
  created_at: string
  updated_at: string
}

export type FuseDecisionRow = {
  event_slug: string
  asset_id: string
  action: 'exit' | 'hold'
  reason: string | null
  recheck_at: string | null
  evidence_key: string
  decided_at: string
  updated_at: string
}

export type CityFuseDecisionRow = {
  event_slug: string
  action: 'fuse' | 'pass'
  reason: string | null
  recheck_at: string | null
  evidence_key: string
  decided_at: string
  updated_at: string
}

export type FuseOrderRow = {
  id: number
  exit_id: number
  stage: 'GTD' | 'FAK'
  attempt: number
  order_id: string | null
  requested_size: number
  filled_size: number
  remaining_size: number
  best_bid: number | null
  best_ask: number | null
  limit_price: number | null
  response_json: string
  error: string | null
  created_at: string
}

export type WeatherFuseEventRow = {
  event_id: number
  event_slug: string
  station_icao: string
  city_name: string
  metar_dedupe_key: string
  metar_observed_at: string
  metar_raw: string
  abnormal_codes: string
  weather_source: 'METAR' | 'SPECI' | 'TAF' | null
  local_date: string | null
  trigger_type: 'abnormal_weather' | 'speci_impact'
  trigger_reason: string | null
  trigger_snapshot_json: string
  enforced: number
  created_at: string
  updated_at: string
}

let initialized = false
const json = (value: unknown) => JSON.stringify(value ?? null)

function ensureColumn(table: string, column: string, definition: string) {
  const db = getDatabase()
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  if (!columns.some((item) => item.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
}

class WeatherPositionFuseRepository {
  ensureTables() {
    if (initialized) return
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS weather_position_fuse_runtime_status (
        key TEXT PRIMARY KEY, enabled INTEGER NOT NULL, started_at TEXT, last_heartbeat_at TEXT,
        last_error TEXT, details_json TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS weather_position_fuse_control (
        key TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS weather_position_fuse_exits (
        id INTEGER PRIMARY KEY AUTOINCREMENT, execution_key TEXT NOT NULL UNIQUE,
        event_id INTEGER NOT NULL, event_slug TEXT NOT NULL, station_icao TEXT NOT NULL, city_name TEXT NOT NULL,
        metar_dedupe_key TEXT NOT NULL, metar_observed_at TEXT NOT NULL, metar_raw TEXT NOT NULL,
        abnormal_codes TEXT NOT NULL, bucket_label TEXT, asset_id TEXT NOT NULL, condition_id TEXT NOT NULL,
        initial_size REAL NOT NULL, remaining_size REAL NOT NULL, passive_attempts INTEGER NOT NULL DEFAULT 0,
        fak_attempts INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, reason TEXT, error TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_weather_position_fuse_exits_status
        ON weather_position_fuse_exits(status, updated_at DESC);
      CREATE TABLE IF NOT EXISTS weather_position_fuse_events (
        event_id INTEGER PRIMARY KEY, event_slug TEXT NOT NULL UNIQUE,
        station_icao TEXT NOT NULL, city_name TEXT NOT NULL,
        metar_dedupe_key TEXT NOT NULL, metar_observed_at TEXT NOT NULL,
        metar_raw TEXT NOT NULL, abnormal_codes TEXT NOT NULL,
        enforced INTEGER NOT NULL, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_weather_position_fuse_events_slug
        ON weather_position_fuse_events(event_slug, enforced);
      CREATE TABLE IF NOT EXISTS weather_position_fuse_evidence (
        evidence_key TEXT PRIMARY KEY,
        source_dedupe_key TEXT NOT NULL,
        station_icao TEXT NOT NULL,
        weather_source TEXT NOT NULL,
        local_date TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        raw_report TEXT NOT NULL,
        abnormal_codes TEXT NOT NULL,
        processed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_weather_position_fuse_evidence_station_date
        ON weather_position_fuse_evidence(station_icao, local_date, processed_at DESC);
      CREATE TABLE IF NOT EXISTS weather_position_fuse_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT, exit_id INTEGER NOT NULL, stage TEXT NOT NULL,
        attempt INTEGER NOT NULL, order_id TEXT, requested_size REAL NOT NULL, filled_size REAL NOT NULL DEFAULT 0,
        remaining_size REAL NOT NULL, best_bid REAL, best_ask REAL, limit_price REAL,
        response_json TEXT NOT NULL DEFAULT '{}', error TEXT, created_at TEXT NOT NULL,
        FOREIGN KEY(exit_id) REFERENCES weather_position_fuse_exits(id)
      );
      CREATE INDEX IF NOT EXISTS idx_weather_position_fuse_orders_exit
        ON weather_position_fuse_orders(exit_id, id);
      CREATE TABLE IF NOT EXISTS weather_position_fuse_decisions (
        event_slug TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        action TEXT NOT NULL,
        reason TEXT,
        recheck_at TEXT,
        evidence_key TEXT NOT NULL,
        decided_at TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (event_slug, asset_id)
      );
      CREATE TABLE IF NOT EXISTS weather_position_fuse_city_decisions (
        event_slug TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        reason TEXT,
        recheck_at TEXT,
        evidence_key TEXT NOT NULL,
        decided_at TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `)
    ensureColumn('weather_position_fuse_exits', 'trigger_type', "TEXT NOT NULL DEFAULT 'abnormal_weather'")
    ensureColumn('weather_position_fuse_exits', 'signal_id', 'INTEGER')
    ensureColumn('weather_position_fuse_exits', 'trigger_reason', 'TEXT')
    ensureColumn('weather_position_fuse_exits', 'trigger_snapshot_json', "TEXT NOT NULL DEFAULT '{}'")
    ensureColumn('weather_position_fuse_exits', 'bucket_label', 'TEXT')
    ensureColumn('weather_position_fuse_exits', 'weather_source', 'TEXT')
    ensureColumn('weather_position_fuse_exits', 'local_date', 'TEXT')
    ensureColumn('weather_position_fuse_events', 'weather_source', 'TEXT')
    ensureColumn('weather_position_fuse_events', 'local_date', 'TEXT')
    ensureColumn('weather_position_fuse_events', 'trigger_type', "TEXT NOT NULL DEFAULT 'abnormal_weather'")
    ensureColumn('weather_position_fuse_events', 'trigger_reason', 'TEXT')
    ensureColumn('weather_position_fuse_events', 'trigger_snapshot_json', "TEXT NOT NULL DEFAULT '{}'")
    initialized = true
  }

  recordEventFuse(input: {
    eventId: number; eventSlug: string; stationIcao: string; cityName: string
    metarDedupeKey: string; metarObservedAt: string; metarRaw: string
    abnormalCodes: string[]; enforced: boolean
    weatherSource?: 'METAR' | 'SPECI' | 'TAF'; localDate?: string
    triggerType?: WeatherFuseEventRow['trigger_type']
    triggerReason?: string | null; triggerSnapshot?: unknown
  }) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO weather_position_fuse_events (
      event_id, event_slug, station_icao, city_name, metar_dedupe_key,
      metar_observed_at, metar_raw, abnormal_codes, enforced, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(event_id) DO UPDATE SET
      metar_dedupe_key=excluded.metar_dedupe_key,
      metar_observed_at=excluded.metar_observed_at,
      metar_raw=excluded.metar_raw,
      abnormal_codes=excluded.abnormal_codes,
      enforced=MAX(weather_position_fuse_events.enforced, excluded.enforced),
      updated_at=datetime('now')`)
      .run(input.eventId, input.eventSlug, input.stationIcao, input.cityName,
        input.metarDedupeKey, input.metarObservedAt, input.metarRaw,
        input.abnormalCodes.join(','), input.enforced ? 1 : 0, new Date().toISOString())
    getDatabase().prepare(`UPDATE weather_position_fuse_events
      SET weather_source=COALESCE(?, weather_source), local_date=COALESCE(?, local_date),
        trigger_type=COALESCE(?, trigger_type), trigger_reason=COALESCE(?, trigger_reason),
        trigger_snapshot_json=CASE WHEN ? IS NULL THEN trigger_snapshot_json ELSE ? END
      WHERE event_id=?`).run(input.weatherSource ?? null, input.localDate ?? null,
        input.triggerType ?? null, input.triggerReason ?? null,
        input.triggerSnapshot == null ? null : 1, json(input.triggerSnapshot), input.eventId)
    checkpoint()
  }

  isEventFused(eventSlug: string) {
    this.ensureTables()
    if (!eventSlug) return false
    const row = getDatabase().prepare(`SELECT 1 AS fused FROM weather_position_fuse_events
      WHERE event_slug=? AND enforced=1 AND COALESCE(weather_source, 'METAR')<>'TAF' LIMIT 1`).get(eventSlug) as { fused: number } | undefined
    return Boolean(row?.fused)
  }

  listRecentEventFuses(limit = 100, sinceUtc?: string) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_position_fuse_events
      WHERE enforced=1
        AND COALESCE(weather_source, 'METAR')<>'TAF'
        ${sinceUtc ? 'AND datetime(created_at)>=datetime(?)' : ''}
      ORDER BY metar_observed_at DESC, updated_at DESC
      LIMIT ?`).all(
        ...(sinceUtc ? [sinceUtc] : []),
        Math.max(1, Math.min(500, Math.floor(limit))),
      ) as WeatherFuseEventRow[]
  }

  listEnforcedEventFusesForStationDates(stationIcaos: string[], localDates: string[]) {
    this.ensureTables()
    const stations = Array.from(new Set(stationIcaos.map((value) => value.trim().toUpperCase()).filter(Boolean)))
    const dates = Array.from(new Set(localDates.filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))))
    if (!stations.length || !dates.length) return [] as WeatherFuseEventRow[]
    const stationPlaceholders = stations.map(() => '?').join(', ')
    const datePlaceholders = dates.map(() => '?').join(', ')
    return getDatabase().prepare(`SELECT * FROM weather_position_fuse_events
      WHERE enforced=1
        AND COALESCE(weather_source, 'METAR')<>'TAF'
        AND station_icao IN (${stationPlaceholders})
        AND local_date IN (${datePlaceholders})
      ORDER BY updated_at DESC`).all(...stations, ...dates) as WeatherFuseEventRow[]
  }

  countEventFuses(sinceUtc?: string) {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT COUNT(*) AS total FROM weather_position_fuse_events
      WHERE enforced=1
        AND COALESCE(weather_source, 'METAR')<>'TAF'
        ${sinceUtc ? 'AND datetime(created_at)>=datetime(?)' : ''}`).get(
          ...(sinceUtc ? [sinceUtc] : []),
        ) as { total: number }
    return row.total
  }

  hasProcessedEvidence(sourceDedupeKey: string, localDate: string) {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT 1 AS found FROM weather_position_fuse_evidence
      WHERE evidence_key=? LIMIT 1`).get(`${sourceDedupeKey}:${localDate}`) as { found: number } | undefined
    return Boolean(row?.found)
  }

  recordProcessedEvidence(input: {
    sourceDedupeKey: string
    stationIcao: string
    weatherSource: 'METAR' | 'SPECI' | 'TAF'
    localDate: string
    observedAt: string
    rawReport: string
    abnormalCodes: string[]
  }) {
    this.ensureTables()
    getDatabase().prepare(`INSERT OR IGNORE INTO weather_position_fuse_evidence (
      evidence_key, source_dedupe_key, station_icao, weather_source, local_date,
      observed_at, raw_report, abnormal_codes, processed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(`${input.sourceDedupeKey}:${input.localDate}`, input.sourceDedupeKey, input.stationIcao,
        input.weatherSource, input.localDate, input.observedAt, input.rawReport,
        input.abnormalCodes.join(','), new Date().toISOString())
    checkpoint()
  }

  isAssetConditionFused(eventSlug: string, assetId: string) {
    this.ensureTables()
    if (!eventSlug || !assetId) return false
    const row = getDatabase().prepare(`SELECT 1 AS fused FROM weather_position_fuse_exits
      WHERE event_slug=? AND asset_id=?
        AND trigger_type='signal_condition_invalidated'
        AND execution_key LIKE 'real:%'
        AND status IN ('exiting','completed','partial','failed','dust')
      LIMIT 1`).get(eventSlug, assetId) as { fused: number } | undefined
    return Boolean(row?.fused)
  }

  getRuntimeStatus(): WeatherPositionFuseRuntimeStatus {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT * FROM weather_position_fuse_runtime_status WHERE key='worker'`).get() as {
      enabled: number; started_at: string | null; last_heartbeat_at: string | null; last_error: string | null; details_json: string | null
    } | undefined
    if (!row) return { enabled: false, startedAt: null, lastHeartbeatAt: null, lastError: null }
    return {
      enabled: Boolean(row.enabled), startedAt: row.started_at, lastHeartbeatAt: row.last_heartbeat_at,
      lastError: row.last_error, details: row.details_json ? JSON.parse(row.details_json) as Record<string, unknown> : undefined,
    }
  }

  updateRuntimeStatus(status: WeatherPositionFuseRuntimeStatus) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO weather_position_fuse_runtime_status
      (key, enabled, started_at, last_heartbeat_at, last_error, details_json, updated_at)
      VALUES ('worker', ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled, started_at=excluded.started_at,
      last_heartbeat_at=excluded.last_heartbeat_at, last_error=excluded.last_error,
      details_json=excluded.details_json, updated_at=excluded.updated_at`)
      .run(status.enabled ? 1 : 0, status.startedAt, status.lastHeartbeatAt, status.lastError, json(status.details))
    checkpoint()
  }

  getSellControl(): WeatherPositionFuseSellControl {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT enabled, updated_at
      FROM weather_position_fuse_control WHERE key='sell'`).get() as {
        enabled: number
        updated_at: string
      } | undefined
    // No control row means the historical behaviour: fuse SELL is allowed.
    return { enabled: row ? Boolean(row.enabled) : true, updatedAt: row?.updated_at ?? null }
  }

  setSellEnabled(enabled: boolean): WeatherPositionFuseSellControl {
    this.ensureTables()
    const updatedAt = new Date().toISOString()
    getDatabase().prepare(`INSERT INTO weather_position_fuse_control (key, enabled, updated_at)
      VALUES ('sell', ?, ?)
      ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled, updated_at=excluded.updated_at`)
      .run(enabled ? 1 : 0, updatedAt)
    checkpoint()
    return { enabled, updatedAt }
  }

  claimExit(input: {
    executionKey: string; eventId: number; eventSlug: string; stationIcao: string; cityName: string
    metarDedupeKey: string; metarObservedAt: string; metarRaw: string; abnormalCodes: string[]
    weatherSource?: 'METAR' | 'SPECI' | 'TAF'; localDate?: string
    triggerType?: FuseExitRow['trigger_type']; signalId?: number | null
    triggerReason?: string | null; triggerSnapshot?: unknown
    bucketLabel?: string | null
    assetId: string; conditionId: string; initialSize: number; realOrderEnabled: boolean
  }): FuseExitRow | null {
    this.ensureTables()
    const db = getDatabase()
    const status = input.realOrderEnabled ? 'exiting' : 'shadow'
    const inserted = db.prepare(`INSERT OR IGNORE INTO weather_position_fuse_exits (
      execution_key, event_id, event_slug, station_icao, city_name, metar_dedupe_key, metar_observed_at,
      metar_raw, abnormal_codes, trigger_type, signal_id, trigger_reason, trigger_snapshot_json,
      bucket_label, asset_id, condition_id, initial_size, remaining_size, status, reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'claimed', ?)`)
      .run(input.executionKey, input.eventId, input.eventSlug, input.stationIcao, input.cityName, input.metarDedupeKey,
        input.metarObservedAt, input.metarRaw, input.abnormalCodes.join(','), input.triggerType ?? 'abnormal_weather',
        input.signalId ?? null, input.triggerReason ?? null, json(input.triggerSnapshot), input.bucketLabel ?? null, input.assetId, input.conditionId,
        input.initialSize, input.initialSize, status, new Date().toISOString())

    let acquired = inserted.changes > 0
    if (input.realOrderEnabled && !acquired) {
      const resumed = db.prepare(`UPDATE weather_position_fuse_exits
        SET status='exiting', error=NULL, updated_at=datetime('now')
        WHERE execution_key=? AND (
          -- A live position supplied by the exchange is stronger evidence than
          -- a stale local terminal/dust marker, so those rows may be reclaimed.
          status IN ('partial','failed','completed','dust')
          OR (status='exiting' AND updated_at<=datetime('now','-10 minutes'))
        )`).run(input.executionKey)
      acquired = resumed.changes > 0
    }
    checkpoint()
    // This is the cross-process execution claim. A second PM2 instance or an
    // overlapping restart observes the same row but is not allowed to sell it.
    if (!acquired) return null
    const row = db.prepare(`SELECT * FROM weather_position_fuse_exits WHERE execution_key=?`).get(input.executionKey) as FuseExitRow | undefined
    if (!row) return null
    if (input.weatherSource || input.localDate || input.bucketLabel) {
      db.prepare(`UPDATE weather_position_fuse_exits
        SET weather_source=COALESCE(?, weather_source), local_date=COALESCE(?, local_date),
          bucket_label=COALESCE(?, bucket_label)
        WHERE id=?`).run(input.weatherSource ?? null, input.localDate ?? null, input.bucketLabel ?? null, row.id)
      row.weather_source = input.weatherSource ?? row.weather_source
      row.local_date = input.localDate ?? row.local_date
      row.bucket_label = input.bucketLabel ?? row.bucket_label
      checkpoint()
    }
    if (input.realOrderEnabled && row.status !== 'exiting') return null
    if (!input.realOrderEnabled && row.status !== 'shadow') return null
    return row
  }

  setProgress(exitId: number, update: {
    remainingSize: number; passiveAttempts?: number; fakAttempts?: number
    status?: FuseExitRow['status']; reason?: string | null; error?: string | null
  }) {
    this.ensureTables()
    getDatabase().prepare(`UPDATE weather_position_fuse_exits SET remaining_size=?,
      passive_attempts=COALESCE(?, passive_attempts), fak_attempts=COALESCE(?, fak_attempts),
      status=COALESCE(?, status), reason=COALESCE(?, reason), error=?, updated_at=datetime('now') WHERE id=?`)
      .run(update.remainingSize, update.passiveAttempts ?? null, update.fakAttempts ?? null,
        update.status ?? null, update.reason ?? null, update.error ?? null, exitId)
    checkpoint()
  }

  recordOrder(input: {
    exitId: number; stage: 'GTD' | 'FAK'; attempt: number; orderId?: string | null
    requestedSize: number; filledSize: number; remainingSize: number
    bestBid?: number | null; bestAsk?: number | null; limitPrice?: number | null
    response?: unknown; error?: string | null
  }) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO weather_position_fuse_orders (
      exit_id, stage, attempt, order_id, requested_size, filled_size, remaining_size,
      best_bid, best_ask, limit_price, response_json, error, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(input.exitId, input.stage, input.attempt, input.orderId ?? null, input.requestedSize,
        input.filledSize, input.remainingSize, input.bestBid ?? null, input.bestAsk ?? null,
        input.limitPrice ?? null, json(input.response), input.error ?? null, new Date().toISOString())
    checkpoint()
  }

  getExitSummary() {
    this.ensureTables()
    return getDatabase().prepare(`SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN status='exiting' THEN 1 ELSE 0 END) AS exiting,
      SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN status IN ('partial','failed','dust') THEN 1 ELSE 0 END) AS attention,
      SUM(CASE WHEN status='shadow' THEN 1 ELSE 0 END) AS shadow
      FROM weather_position_fuse_exits`).get() as {
        total: number; exiting: number; completed: number; attention: number; shadow: number
      }
  }

  listRecentExits(limit = 50, offset = 0) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_position_fuse_exits
      ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`).all(limit, offset) as FuseExitRow[]
  }

  listRecoverableExits(limit = 100) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_position_fuse_exits
      WHERE status IN ('failed','partial')
        OR (status='exiting' AND updated_at<=datetime('now','-10 minutes'))
      ORDER BY updated_at ASC, id ASC LIMIT ?`).all(limit) as FuseExitRow[]
  }

  listExitsForEventAsset(eventSlug: string, assetId: string) {
    this.ensureTables()
    if (!eventSlug || !assetId) return []
    return getDatabase().prepare(`SELECT * FROM weather_position_fuse_exits
      WHERE event_slug=? AND asset_id=? ORDER BY updated_at DESC, id DESC`)
      .all(eventSlug, assetId) as FuseExitRow[]
  }

  listOrdersForExits(exitIds: number[]) {
    this.ensureTables()
    if (!exitIds.length) return []
    const placeholders = exitIds.map(() => '?').join(',')
    return getDatabase().prepare(`SELECT * FROM weather_position_fuse_orders
      WHERE exit_id IN (${placeholders}) ORDER BY exit_id DESC, id ASC`)
      .all(...exitIds) as FuseOrderRow[]
  }

  getFuseDecision(eventSlug: string, assetId: string) {
    this.ensureTables()
    if (!eventSlug || !assetId) return null
    const row = getDatabase().prepare(`SELECT * FROM weather_position_fuse_decisions
      WHERE event_slug=? AND asset_id=? LIMIT 1`).get(eventSlug, assetId) as FuseDecisionRow | undefined
    return row ?? null
  }

  recordFuseDecision(input: {
    eventSlug: string
    assetId: string
    action: 'exit' | 'hold'
    reason: string | null
    recheckAt: string | null
    evidenceKey: string
  }) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO weather_position_fuse_decisions (
      event_slug, asset_id, action, reason, recheck_at, evidence_key, decided_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(event_slug, asset_id) DO UPDATE SET
      action=excluded.action, reason=excluded.reason, recheck_at=excluded.recheck_at,
      evidence_key=excluded.evidence_key, decided_at=excluded.decided_at,
      updated_at=datetime('now')`)
      .run(input.eventSlug, input.assetId, input.action, input.reason, input.recheckAt, input.evidenceKey, new Date().toISOString())
    checkpoint()
  }

  clearFuseDecision(eventSlug: string, assetId: string) {
    this.ensureTables()
    if (!eventSlug || !assetId) return
    getDatabase().prepare(`DELETE FROM weather_position_fuse_decisions
      WHERE event_slug=? AND asset_id=?`).run(eventSlug, assetId)
    checkpoint()
  }

  getCityFuseDecision(eventSlug: string) {
    this.ensureTables()
    if (!eventSlug) return null
    const row = getDatabase().prepare(`SELECT * FROM weather_position_fuse_city_decisions
      WHERE event_slug=? LIMIT 1`).get(eventSlug) as CityFuseDecisionRow | undefined
    return row ?? null
  }

  recordCityFuseDecision(input: {
    eventSlug: string
    action: 'fuse' | 'pass'
    reason: string | null
    recheckAt: string | null
    evidenceKey: string
  }) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO weather_position_fuse_city_decisions (
      event_slug, action, reason, recheck_at, evidence_key, decided_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(event_slug) DO UPDATE SET
      action=excluded.action, reason=excluded.reason, recheck_at=excluded.recheck_at,
      evidence_key=excluded.evidence_key, decided_at=excluded.decided_at,
      updated_at=datetime('now')`)
      .run(input.eventSlug, input.action, input.reason, input.recheckAt, input.evidenceKey, new Date().toISOString())
    checkpoint()
  }
}

export const weatherPositionFuseRepository = new WeatherPositionFuseRepository()
