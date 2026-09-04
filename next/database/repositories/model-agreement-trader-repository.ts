import getDatabase, { checkpoint } from '../db'
import { entryReviewKey } from '@/services/model-agreement-trader/weather-entry-policy'

export type ModelAgreementSignalStatus = 'armed' | 'submitting' | 'fak_submitted' | 'gtd_live' | 'executed' | 'weather_blocked' | 'invalidated' | 'expired' | 'failed'
export type ModelAgreementOrderStatus = 'pending' | 'live' | 'filled' | 'cancelled' | 'failed' | 'submitted'

export type ModelAgreementSignalRow = {
  id: number
  signal_key: string
  station_icao: string
  city_id: number
  city_name: string
  local_date: string
  strategy_version: string
  inference_id: number
  fusion_prediction_c: number
  metar_prediction_c: number
  target_temperature_c: number
  agreement_temperature_c: number | null
  wu_snapshot_id: number | null
  wu_forecast_high_f: number | null
  wu_temperature_c: number | null
  wu_rounded_temperature_c: number | null
  taf_snapshot_id: number | null
  taf_temperature_c: number | null
  taf_issue_time_utc: string | null
  model_prediction_c: number | null
  model_rounded_temperature_c: number | null
  model_prediction_route: string | null
  event_slug: string
  event_title: string
  bucket_label: string
  yes_asset_id: string
  no_asset_id: string | null
  execution_side: 'YES' | 'NO'
  execution_asset_id: string
  status: ModelAgreementSignalStatus
  invalid_reason: string | null
  last_yes_bid: number | null
  last_yes_ask: number | null
  last_no_bid: number | null
  last_no_ask: number | null
  expires_at: string
  executed_at: string | null
  monitor_notification_status: 'pending' | 'sending' | 'sent' | 'failed'
  monitor_notification_reason: string | null
  monitor_notified_at: string | null
  created_at: string
  updated_at: string
}

export type ModelAgreementOrderRow = {
  id: number
  signal_id: number
  weather_review_id: number | null
  sequence: number
  order_type: 'FAK' | 'GTD' | 'TAKER'
  status: ModelAgreementOrderStatus
  exchange_order_id: string | null
  execution_side: 'YES' | 'NO'
  execution_asset_id: string
  yes_bid: number | null
  yes_ask: number | null
  execution_bid: number | null
  execution_ask: number | null
  spread: number | null
  limit_price: number | null
  requested_notional_usd: number | null
  requested_shares: number | null
  filled_shares: number
  average_fill_price: number | null
  response_json: string
  error: string | null
  cancel_requested_at: string | null
  created_at: string
  updated_at: string
}

export type ModelAgreementWuBlockRow = {
  id: number
  signal_id: number
  weather_com_snapshot_id: number
  station_icao: string
  city_id: number
  local_date: string
  market_unit: 'C' | 'F'
  target_temperature: number
  target_rounded_temperature: number
  wu_forecast_high_f: number
  wu_forecast_temperature: number
  wu_rounded_temperature: number
  forecast_collected_at_utc: string
  reason: string
  created_at: string
}

export type ModelAgreementFactorSnapshotRow = {
  id: number
  signal_id: number
  event_type: string
  reason: string | null
  snapshot_key: string
  yes_bid: number | null
  yes_ask: number | null
  no_bid: number | null
  no_ask: number | null
  spread: number | null
  limit_price: number | null
  fusion_prediction_c: number | null
  metar_prediction_c: number | null
  taf_temperature_c: number | null
  wu_snapshot_id: number | null
  wu_forecast_high_f: number | null
  wu_forecast_temperature: number | null
  wu_rounded_temperature: number | null
  model_prediction_c: number | null
  model_rounded_temperature_c: number | null
  payload_json: string
  created_at: string
}

export type ModelAgreementCityDayFillRow = {
  order_id: number
  station_icao: string
  city_id: number
  city_name: string
  local_date: string
  execution_asset_id: string
  bucket_label: string
  signal_id: number
  filled_shares: number
  exchange_order_id: string | null
  order_created_at: string
}

export type ModelAgreementSignalInput = Omit<ModelAgreementSignalRow,
  'id' | 'status' | 'invalid_reason' | 'last_yes_bid' | 'last_yes_ask' |
  'last_no_bid' | 'last_no_ask' | 'executed_at' | 'monitor_notification_status' |
  'monitor_notification_reason' | 'monitor_notified_at' | 'created_at' | 'updated_at'>

let initialized = false

function json(value: unknown) {
  return JSON.stringify(value ?? null)
}

function ensureColumn(table: string, column: string, definition: string) {
  const db = getDatabase()
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  if (!columns.some((item) => item.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
}

class ModelAgreementTraderRepository {
  ensureTables() {
    if (initialized) return
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS model_agreement_trade_signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_key TEXT NOT NULL UNIQUE,
        station_icao TEXT NOT NULL,
        city_id INTEGER NOT NULL,
        city_name TEXT NOT NULL,
        local_date TEXT NOT NULL,
        strategy_version TEXT NOT NULL DEFAULT 'MODEL_FUSION_METAR_V1',
        inference_id INTEGER NOT NULL,
        fusion_prediction_c REAL NOT NULL,
        metar_prediction_c REAL NOT NULL,
        target_temperature_c REAL NOT NULL,
        agreement_temperature_c REAL,
        wu_snapshot_id INTEGER,
        wu_forecast_high_f REAL,
        wu_temperature_c REAL,
        wu_rounded_temperature_c REAL,
        taf_snapshot_id INTEGER,
        taf_temperature_c REAL,
        taf_issue_time_utc TEXT,
        model_prediction_c REAL,
        model_rounded_temperature_c REAL,
        model_prediction_route TEXT,
        event_slug TEXT NOT NULL,
        event_title TEXT NOT NULL,
        bucket_label TEXT NOT NULL,
        yes_asset_id TEXT NOT NULL,
        no_asset_id TEXT,
        execution_side TEXT NOT NULL DEFAULT 'YES',
        execution_asset_id TEXT,
        status TEXT NOT NULL,
        invalid_reason TEXT,
        last_yes_bid REAL,
        last_yes_ask REAL,
        last_no_bid REAL,
        last_no_ask REAL,
        expires_at TEXT NOT NULL,
        executed_at TEXT,
        monitor_notification_status TEXT NOT NULL DEFAULT 'pending',
        monitor_notification_reason TEXT,
        monitor_notified_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_model_agreement_trade_signals_open
        ON model_agreement_trade_signals(station_icao, local_date, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_model_agreement_trade_signals_updated
        ON model_agreement_trade_signals(updated_at DESC, id DESC);

      CREATE TABLE IF NOT EXISTS model_agreement_trade_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_id INTEGER NOT NULL,
        sequence INTEGER NOT NULL,
        order_type TEXT NOT NULL,
        status TEXT NOT NULL,
        exchange_order_id TEXT,
        execution_side TEXT NOT NULL DEFAULT 'YES',
        execution_asset_id TEXT,
        yes_bid REAL,
        yes_ask REAL,
        execution_bid REAL,
        execution_ask REAL,
        spread REAL,
        limit_price REAL,
        requested_notional_usd REAL,
        requested_shares REAL,
        filled_shares REAL NOT NULL DEFAULT 0,
        average_fill_price REAL,
        response_json TEXT NOT NULL DEFAULT '{}',
        error TEXT,
        cancel_requested_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(signal_id, sequence),
        FOREIGN KEY(signal_id) REFERENCES model_agreement_trade_signals(id)
      );
      CREATE INDEX IF NOT EXISTS idx_model_agreement_trade_orders_signal
        ON model_agreement_trade_orders(signal_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_model_agreement_trade_orders_active
        ON model_agreement_trade_orders(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS model_agreement_wu_blocks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_id INTEGER NOT NULL,
        weather_com_snapshot_id INTEGER NOT NULL,
        station_icao TEXT NOT NULL,
        city_id INTEGER NOT NULL,
        local_date TEXT NOT NULL,
        market_unit TEXT NOT NULL,
        target_temperature REAL NOT NULL,
        target_rounded_temperature REAL NOT NULL,
        wu_forecast_high_f REAL NOT NULL,
        wu_forecast_temperature REAL NOT NULL,
        wu_rounded_temperature REAL NOT NULL,
        forecast_collected_at_utc TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(signal_id, weather_com_snapshot_id),
        FOREIGN KEY(signal_id) REFERENCES model_agreement_trade_signals(id)
      );
      CREATE INDEX IF NOT EXISTS idx_model_agreement_wu_blocks_signal
        ON model_agreement_wu_blocks(signal_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_model_agreement_wu_blocks_station_date
        ON model_agreement_wu_blocks(station_icao, local_date, id DESC);

      CREATE TABLE IF NOT EXISTS model_agreement_factor_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_id INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        reason TEXT,
        snapshot_key TEXT NOT NULL UNIQUE,
        yes_bid REAL,
        yes_ask REAL,
        no_bid REAL,
        no_ask REAL,
        spread REAL,
        limit_price REAL,
        fusion_prediction_c REAL,
        metar_prediction_c REAL,
        taf_temperature_c REAL,
        wu_snapshot_id INTEGER,
        wu_forecast_high_f REAL,
        wu_forecast_temperature REAL,
        wu_rounded_temperature REAL,
        model_prediction_c REAL,
        model_rounded_temperature_c REAL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY(signal_id) REFERENCES model_agreement_trade_signals(id)
      );
      CREATE INDEX IF NOT EXISTS idx_model_agreement_factor_snapshots_signal
        ON model_agreement_factor_snapshots(signal_id, id DESC);

      CREATE TABLE IF NOT EXISTS model_agreement_city_day_locks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        station_icao TEXT NOT NULL,
        city_id INTEGER NOT NULL,
        city_name TEXT NOT NULL,
        local_date TEXT NOT NULL,
        execution_asset_id TEXT NOT NULL,
        bucket_label TEXT NOT NULL,
        signal_id INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(station_icao, local_date),
        FOREIGN KEY(signal_id) REFERENCES model_agreement_trade_signals(id)
      );
      CREATE INDEX IF NOT EXISTS idx_model_agreement_city_day_locks_signal
        ON model_agreement_city_day_locks(signal_id);
    `)
    ensureColumn('model_agreement_trade_signals', 'monitor_notification_status', "TEXT NOT NULL DEFAULT 'pending'")
    ensureColumn('model_agreement_trade_signals', 'strategy_version', "TEXT NOT NULL DEFAULT 'MODEL_FUSION_METAR_V1'")
    ensureColumn('model_agreement_trade_signals', 'agreement_temperature_c', 'REAL')
    ensureColumn('model_agreement_trade_signals', 'wu_snapshot_id', 'INTEGER')
    ensureColumn('model_agreement_trade_signals', 'wu_forecast_high_f', 'REAL')
    ensureColumn('model_agreement_trade_signals', 'wu_temperature_c', 'REAL')
    ensureColumn('model_agreement_trade_signals', 'wu_rounded_temperature_c', 'REAL')
    ensureColumn('model_agreement_trade_signals', 'taf_snapshot_id', 'INTEGER')
    ensureColumn('model_agreement_trade_signals', 'taf_temperature_c', 'REAL')
    ensureColumn('model_agreement_trade_signals', 'taf_issue_time_utc', 'TEXT')
    ensureColumn('model_agreement_trade_signals', 'model_prediction_c', 'REAL')
    ensureColumn('model_agreement_trade_signals', 'model_rounded_temperature_c', 'REAL')
    ensureColumn('model_agreement_trade_signals', 'model_prediction_route', 'TEXT')
    ensureColumn('model_agreement_trade_signals', 'monitor_notification_reason', 'TEXT')
    ensureColumn('model_agreement_trade_signals', 'monitor_notified_at', 'TEXT')
    ensureColumn('model_agreement_trade_signals', 'no_asset_id', 'TEXT')
    ensureColumn('model_agreement_trade_signals', 'execution_side', "TEXT NOT NULL DEFAULT 'YES'")
    ensureColumn('model_agreement_trade_signals', 'execution_asset_id', 'TEXT')
    ensureColumn('model_agreement_trade_signals', 'last_no_bid', 'REAL')
    ensureColumn('model_agreement_trade_signals', 'last_no_ask', 'REAL')
    ensureColumn('model_agreement_trade_orders', 'execution_side', "TEXT NOT NULL DEFAULT 'YES'")
    ensureColumn('model_agreement_trade_orders', 'weather_review_id', 'INTEGER')
    ensureColumn('model_agreement_trade_orders', 'execution_asset_id', 'TEXT')
    ensureColumn('model_agreement_trade_orders', 'execution_bid', 'REAL')
    ensureColumn('model_agreement_trade_orders', 'execution_ask', 'REAL')
    ensureColumn('model_agreement_factor_snapshots', 'no_bid', 'REAL')
    ensureColumn('model_agreement_factor_snapshots', 'no_ask', 'REAL')
    ensureColumn('model_agreement_factor_snapshots', 'model_prediction_c', 'REAL')
    ensureColumn('model_agreement_factor_snapshots', 'model_rounded_temperature_c', 'REAL')
    getDatabase().exec(`
      UPDATE model_agreement_trade_signals SET execution_asset_id=yes_asset_id
      WHERE execution_asset_id IS NULL;
      UPDATE model_agreement_trade_orders
      SET execution_asset_id=(SELECT yes_asset_id FROM model_agreement_trade_signals WHERE id=model_agreement_trade_orders.signal_id)
      WHERE execution_asset_id IS NULL;
    `)
    initialized = true
  }

  getCityDayFilledExposure(signal: Pick<ModelAgreementSignalRow, 'id' | 'station_icao' | 'local_date'>) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT
      orders.id AS order_id,
      signal.station_icao,
      signal.city_id,
      signal.city_name,
      signal.local_date,
      COALESCE(orders.execution_asset_id, signal.execution_asset_id) AS execution_asset_id,
      signal.bucket_label,
      signal.id AS signal_id,
      orders.filled_shares,
      orders.exchange_order_id,
      orders.created_at AS order_created_at
    FROM model_agreement_trade_orders orders
    INNER JOIN model_agreement_trade_signals signal ON signal.id=orders.signal_id
    WHERE signal.id<>?
      AND signal.station_icao=?
      AND signal.local_date=?
      AND COALESCE(orders.filled_shares, 0)>0
    ORDER BY orders.id ASC
    LIMIT 1`).get(signal.id, signal.station_icao, signal.local_date) as ModelAgreementCityDayFillRow | undefined
  }

  createSignal(input: ModelAgreementSignalInput) {
    this.ensureTables()
    getDatabase().prepare(`INSERT OR IGNORE INTO model_agreement_trade_signals (
      signal_key, station_icao, city_id, city_name, local_date, strategy_version, inference_id,
      fusion_prediction_c, metar_prediction_c, target_temperature_c, agreement_temperature_c,
      wu_snapshot_id, wu_forecast_high_f, wu_temperature_c, wu_rounded_temperature_c,
      taf_snapshot_id, taf_temperature_c, taf_issue_time_utc,
      model_prediction_c, model_rounded_temperature_c, model_prediction_route,
      event_slug, event_title, bucket_label, yes_asset_id, no_asset_id,
      execution_side, execution_asset_id, status, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'armed', ?)`)
      .run(input.signal_key, input.station_icao, input.city_id, input.city_name, input.local_date, input.strategy_version, input.inference_id,
        input.fusion_prediction_c, input.metar_prediction_c, input.target_temperature_c, input.agreement_temperature_c,
        input.wu_snapshot_id, input.wu_forecast_high_f, input.wu_temperature_c, input.wu_rounded_temperature_c,
        input.taf_snapshot_id, input.taf_temperature_c, input.taf_issue_time_utc,
        input.model_prediction_c, input.model_rounded_temperature_c, input.model_prediction_route,
        input.event_slug, input.event_title, input.bucket_label, input.yes_asset_id,
        input.no_asset_id, input.execution_side, input.execution_asset_id, input.expires_at)
    checkpoint()
    return this.getSignalByKey(input.signal_key)
  }

  getSignalByKey(signalKey: string) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_signals WHERE signal_key=?`).get(signalKey) as ModelAgreementSignalRow | undefined
  }

  getSignalByExecutionAssetForDate(stationIcao: string, localDate: string, executionAssetId: string) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_signals
      WHERE station_icao=? AND local_date=? AND execution_asset_id=?
      ORDER BY id DESC LIMIT 1`).get(stationIcao, localDate, executionAssetId) as ModelAgreementSignalRow | undefined
  }

  getSignal(id: number) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_signals WHERE id=?`).get(id) as ModelAgreementSignalRow | undefined
  }

  getLatestSignalForEventAsset(eventSlug: string, executionAssetId: string) {
    this.ensureTables()
    if (!eventSlug || !executionAssetId) return undefined
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_signals
      WHERE event_slug=? AND execution_asset_id=? ORDER BY id DESC LIMIT 1`)
      .get(eventSlug, executionAssetId) as ModelAgreementSignalRow | undefined
  }

  getLatestFilledSignalForEventAsset(eventSlug: string, executionAssetId: string) {
    this.ensureTables()
    if (!eventSlug || !executionAssetId) return undefined
    return getDatabase().prepare(`SELECT signal.* FROM model_agreement_trade_signals signal
      WHERE signal.event_slug=? AND signal.execution_asset_id=?
        AND EXISTS (
          SELECT 1 FROM model_agreement_trade_orders orders
          WHERE orders.signal_id=signal.id AND orders.filled_shares>0
        )
      ORDER BY signal.id DESC LIMIT 1`)
      .get(eventSlug, executionAssetId) as ModelAgreementSignalRow | undefined
  }

  listOpenSignals() {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_signals
      WHERE status IN ('armed', 'submitting', 'fak_submitted', 'gtd_live') ORDER BY updated_at ASC`).all() as ModelAgreementSignalRow[]
  }

  listRecoverableOrderFailureSignals(limit = 100) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT signal.* FROM model_agreement_trade_signals signal
      WHERE signal.status='failed'
        AND datetime(signal.expires_at)>datetime('now')
        AND (
          signal.invalid_reason LIKE '%gtd_cancel_failed%'
          OR signal.invalid_reason LIKE '%cancellation_acknowledgement_missing%'
          OR signal.invalid_reason LIKE '%cancellation_state_unconfirmed%'
          OR signal.invalid_reason='gtd_not_open_without_matching_trades'
        )
        AND EXISTS (
          SELECT 1 FROM model_agreement_trade_orders orders
          WHERE orders.signal_id=signal.id AND orders.exchange_order_id IS NOT NULL
        )
      ORDER BY signal.updated_at ASC, signal.id ASC LIMIT ?`)
      .all(Math.max(1, Math.min(100, Math.floor(limit)))) as ModelAgreementSignalRow[]
  }

  listRecentSignals(limit = 200, offset = 0) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_signals
      ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(Math.max(1, Math.min(100, limit)), Math.max(0, Math.floor(offset))) as ModelAgreementSignalRow[]
  }

  listOrderCountsForSignals(signalIds: number[]) {
    this.ensureTables()
    if (!signalIds.length) return [] as Array<{ signal_id: number; total: number }>
    const placeholders = signalIds.map(() => '?').join(',')
    return getDatabase().prepare(`SELECT signal_id, COUNT(*) AS total
      FROM model_agreement_trade_orders WHERE signal_id IN (${placeholders})
      GROUP BY signal_id`).all(...signalIds) as Array<{ signal_id: number; total: number }>
  }

  listOrdersForSignals(signalIds: number[]) {
    this.ensureTables()
    if (!signalIds.length) return [] as ModelAgreementOrderRow[]
    const placeholders = signalIds.map(() => '?').join(',')
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_orders
      WHERE signal_id IN (${placeholders}) ORDER BY signal_id DESC, sequence DESC`).all(...signalIds) as ModelAgreementOrderRow[]
  }

  getDashboardSummary() {
    this.ensureTables()
    const signals = getDatabase().prepare(`SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN status IN ('armed', 'submitting', 'fak_submitted', 'gtd_live') THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN status='executed' THEN 1 ELSE 0 END) AS executed,
      SUM(CASE WHEN status='weather_blocked' THEN 1 ELSE 0 END) AS weather_blocked,
      SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
      SUM(CASE WHEN monitor_notification_status='sent' THEN 1 ELSE 0 END) AS notified,
      SUM(CASE WHEN monitor_notification_status IN ('pending', 'failed') THEN 1 ELSE 0 END) AS notification_pending
      FROM model_agreement_trade_signals`).get() as Record<string, number | null>
    const wuBlocks = getDatabase().prepare(`SELECT COUNT(*) AS total FROM model_agreement_wu_blocks`).get() as { total: number }
    const orders = getDatabase().prepare(`SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN status IN ('pending', 'submitted', 'live') THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN status='filled' THEN 1 ELSE 0 END) AS filled,
      SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS cancelled,
      SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed
      FROM model_agreement_trade_orders`).get() as Record<string, number | null>
    const normalized = (row: Record<string, number | null>) => Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, Number(value ?? 0)]),
    )
    return { signals: normalized(signals), orders: normalized(orders), wuBlocks: Number(wuBlocks.total ?? 0) }
  }

  refreshSignalInput(id: number, input: ModelAgreementSignalInput) {
    this.ensureTables()
    getDatabase().prepare(`UPDATE model_agreement_trade_signals SET
      city_id=?, city_name=?, strategy_version=?, inference_id=?, fusion_prediction_c=?, metar_prediction_c=?,
      target_temperature_c=?, agreement_temperature_c=?, wu_snapshot_id=?, wu_forecast_high_f=?,
      wu_temperature_c=?, wu_rounded_temperature_c=?, taf_snapshot_id=?, taf_temperature_c=?, taf_issue_time_utc=?,
      model_prediction_c=?, model_rounded_temperature_c=?, model_prediction_route=?,
      event_slug=?, event_title=?, bucket_label=?, yes_asset_id=?, no_asset_id=?,
      execution_side=?, execution_asset_id=?,
      expires_at=?, updated_at=datetime('now')
      WHERE id=? AND status IN ('armed', 'fak_submitted', 'gtd_live')`).run(
      input.city_id, input.city_name, input.strategy_version, input.inference_id, input.fusion_prediction_c,
      input.metar_prediction_c, input.target_temperature_c, input.agreement_temperature_c,
      input.wu_snapshot_id, input.wu_forecast_high_f, input.wu_temperature_c, input.wu_rounded_temperature_c,
      input.taf_snapshot_id, input.taf_temperature_c, input.taf_issue_time_utc,
      input.model_prediction_c, input.model_rounded_temperature_c, input.model_prediction_route,
      input.event_slug, input.event_title, input.bucket_label, input.yes_asset_id, input.no_asset_id,
      input.execution_side, input.execution_asset_id, input.expires_at, id,
    )
    checkpoint()
    return this.getSignal(id)
  }

  rearmInvalidatedSignal(id: number, input: ModelAgreementSignalInput) {
    this.ensureTables()
    const filled = getDatabase().prepare(`SELECT COALESCE(MAX(filled_shares), 0) AS filled
      FROM model_agreement_trade_orders WHERE signal_id=?`).get(id) as { filled: number }
    if (filled.filled > 0) return undefined
    const result = getDatabase().prepare(`UPDATE model_agreement_trade_signals SET
      station_icao=?, city_id=?, city_name=?, local_date=?, strategy_version=?, inference_id=?,
      fusion_prediction_c=?, metar_prediction_c=?, target_temperature_c=?, agreement_temperature_c=?,
      wu_snapshot_id=?, wu_forecast_high_f=?, wu_temperature_c=?, wu_rounded_temperature_c=?,
      taf_snapshot_id=?, taf_temperature_c=?, taf_issue_time_utc=?,
      model_prediction_c=?, model_rounded_temperature_c=?, model_prediction_route=?,
      event_slug=?, event_title=?, bucket_label=?, yes_asset_id=?, no_asset_id=?,
      execution_side=?, execution_asset_id=?, expires_at=?,
      status='armed', invalid_reason=NULL, last_yes_bid=NULL, last_yes_ask=NULL, last_no_bid=NULL, last_no_ask=NULL,
      monitor_notification_status='pending', monitor_notification_reason=NULL, monitor_notified_at=NULL,
      updated_at=datetime('now')
      WHERE id=? AND status='invalidated'`).run(
      input.station_icao, input.city_id, input.city_name, input.local_date, input.strategy_version, input.inference_id,
      input.fusion_prediction_c, input.metar_prediction_c, input.target_temperature_c, input.agreement_temperature_c,
      input.wu_snapshot_id, input.wu_forecast_high_f, input.wu_temperature_c, input.wu_rounded_temperature_c,
      input.taf_snapshot_id, input.taf_temperature_c, input.taf_issue_time_utc,
      input.model_prediction_c, input.model_rounded_temperature_c, input.model_prediction_route,
      input.event_slug, input.event_title, input.bucket_label, input.yes_asset_id, input.no_asset_id,
      input.execution_side, input.execution_asset_id, input.expires_at, id,
    )
    if (!result.changes) return undefined
    checkpoint()
    return this.getSignal(id)
  }

  rearmSafeNoExchangeOrderFailureSignal(id: number, input: ModelAgreementSignalInput) {
    this.ensureTables()
    const latestOrder = this.getLatestOrder(id)
    const isSafeToRetry = latestOrder
      && latestOrder.status === 'failed'
      && !latestOrder.exchange_order_id
      // A post-only rejection has no exchange order. The same is true when
      // the v2 client fails before posting while obtaining L2 credentials.
      // Keep this deliberately narrow: every other failed submission remains
      // terminal until reviewed, because its exchange state may be unknown.
      && (/post-only mode/i.test(latestOrder.error ?? '') || /could not create api key/i.test(latestOrder.error ?? ''))
    if (!isSafeToRetry) return undefined
    const result = getDatabase().prepare(`UPDATE model_agreement_trade_signals SET
      station_icao=?, city_id=?, city_name=?, local_date=?, strategy_version=?, inference_id=?,
      fusion_prediction_c=?, metar_prediction_c=?, target_temperature_c=?, agreement_temperature_c=?,
      wu_snapshot_id=?, wu_forecast_high_f=?, wu_temperature_c=?, wu_rounded_temperature_c=?,
      taf_snapshot_id=?, taf_temperature_c=?, taf_issue_time_utc=?,
      model_prediction_c=?, model_rounded_temperature_c=?, model_prediction_route=?,
      event_slug=?, event_title=?, bucket_label=?, yes_asset_id=?, no_asset_id=?,
      execution_side=?, execution_asset_id=?, expires_at=?,
      status='armed', invalid_reason=NULL,
      monitor_notification_reason='已确认无交易所订单号，等待按当前策略重新评估',
      updated_at=datetime('now')
      WHERE id=? AND status='failed' AND invalid_reason='gtd_submission_failed'`).run(
      input.station_icao, input.city_id, input.city_name, input.local_date, input.strategy_version, input.inference_id,
      input.fusion_prediction_c, input.metar_prediction_c, input.target_temperature_c, input.agreement_temperature_c,
      input.wu_snapshot_id, input.wu_forecast_high_f, input.wu_temperature_c, input.wu_rounded_temperature_c,
      input.taf_snapshot_id, input.taf_temperature_c, input.taf_issue_time_utc,
      input.model_prediction_c, input.model_rounded_temperature_c, input.model_prediction_route,
      input.event_slug, input.event_title, input.bucket_label, input.yes_asset_id, input.no_asset_id,
      input.execution_side, input.execution_asset_id, input.expires_at, id,
    )
    if (!result.changes) return undefined
    checkpoint()
    return this.getSignal(id)
  }

  rearmLegacyCityDayBucketLockSignal(id: number) {
    this.ensureTables()
    const result = getDatabase().prepare(`UPDATE model_agreement_trade_signals SET
      status='armed', invalid_reason=NULL,
      monitor_notification_reason='旧版城市当日档位锁已取消，等待按真实成交规则重新评估',
      updated_at=datetime('now')
      WHERE id=? AND status='failed' AND invalid_reason='city_day_bucket_locked'`).run(id)
    if (!result.changes) return undefined
    checkpoint()
    return this.getSignal(id)
  }

  hasOtherAssetExposure(signalId: number, stationIcao: string, localDate: string, executionAssetId: string) {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT 1 AS found
      FROM model_agreement_trade_signals signal
      LEFT JOIN model_agreement_trade_orders orders ON orders.signal_id=signal.id
      WHERE signal.id<>? AND signal.station_icao=? AND signal.local_date=? AND signal.execution_asset_id=?
        AND (
          signal.status IN ('submitting', 'fak_submitted', 'gtd_live', 'executed')
          OR COALESCE(orders.filled_shares, 0)>0
          OR orders.status IN ('pending', 'submitted', 'live', 'filled')
          OR orders.error LIKE 'unknown_submission_outcome:%'
        )
      LIMIT 1`).get(signalId, stationIcao, localDate, executionAssetId) as { found: number } | undefined
    return Boolean(row)
  }

  countZeroFillGtdCancellations(signalId: number) {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT COUNT(*) AS total
      FROM model_agreement_trade_orders
      WHERE signal_id=? AND order_type='GTD' AND status='cancelled'
        AND COALESCE(filled_shares, 0)<=0`).get(signalId) as { total: number }
    return Number(row.total ?? 0)
  }

  claimOrder(input: {
    signalId: number
    weatherReviewId: number
    orderType: 'FAK' | 'GTD' | 'TAKER'
    yesBid: number | null
    yesAsk: number | null
    executionSide: 'YES' | 'NO'
    executionAssetId: string
    executionBid: number | null
    executionAsk: number | null
    spread: number | null
    limitPrice?: number | null
    requestedNotionalUsd?: number | null
    requestedShares?: number | null
  }) {
    this.ensureTables()
    const db = getDatabase()
    const claim = db.transaction(() => {
      const signal = this.getSignal(input.signalId)
      if (!signal || !input.weatherReviewId || input.executionSide !== 'NO' || signal.execution_asset_id !== input.executionAssetId) return undefined
      const approval = db.prepare(`SELECT id FROM weather_entry_reviews WHERE id=? AND signal_id=?
        AND review_key=? AND status='APPROVED' AND revoked_at_ms IS NULL AND expires_at_ms>?
        AND id=(SELECT MAX(id) FROM weather_entry_reviews WHERE signal_id=?)`).get(
          input.weatherReviewId, input.signalId, entryReviewKey(signal), Date.now(), input.signalId)
      if (!approval) return undefined
      const claimed = db.prepare(`UPDATE model_agreement_trade_signals
        SET status='submitting', updated_at=datetime('now') WHERE id=? AND status='armed'`).run(input.signalId)
      if (!claimed.changes) return undefined
      const next = db.prepare(`SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence
        FROM model_agreement_trade_orders WHERE signal_id=?`).get(input.signalId) as { sequence: number }
      const result = db.prepare(`INSERT INTO model_agreement_trade_orders (
        signal_id, sequence, order_type, status, execution_side, execution_asset_id, weather_review_id,
        yes_bid, yes_ask, execution_bid, execution_ask, spread,
        limit_price, requested_notional_usd, requested_shares
      ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        input.signalId, next.sequence, input.orderType, input.executionSide, input.executionAssetId, input.weatherReviewId,
        input.yesBid, input.yesAsk, input.executionBid, input.executionAsk,
        input.spread, input.limitPrice ?? null, input.requestedNotionalUsd ?? null,
        input.requestedShares ?? null,
      )
      return this.getOrder(Number(result.lastInsertRowid))
    })()
    checkpoint()
    return claim
  }

  updateSignal(id: number, input: {
    status?: ModelAgreementSignalStatus
    invalidReason?: string | null
    yesBid?: number | null
    yesAsk?: number | null
    noBid?: number | null
    noAsk?: number | null
    executedAt?: string | null
    monitorNotificationStatus?: ModelAgreementSignalRow['monitor_notification_status']
    monitorNotificationReason?: string | null
    monitorNotifiedAt?: string | null
  }) {
    this.ensureTables()
    const updates: string[] = []
    const values: unknown[] = []
    if (input.status !== undefined) { updates.push('status=?'); values.push(input.status) }
    if (input.invalidReason !== undefined) { updates.push('invalid_reason=?'); values.push(input.invalidReason) }
    if (input.yesBid !== undefined) { updates.push('last_yes_bid=?'); values.push(input.yesBid) }
    if (input.yesAsk !== undefined) { updates.push('last_yes_ask=?'); values.push(input.yesAsk) }
    if (input.noBid !== undefined) { updates.push('last_no_bid=?'); values.push(input.noBid) }
    if (input.noAsk !== undefined) { updates.push('last_no_ask=?'); values.push(input.noAsk) }
    if (input.executedAt !== undefined) { updates.push('executed_at=?'); values.push(input.executedAt) }
    if (input.monitorNotificationStatus !== undefined) { updates.push('monitor_notification_status=?'); values.push(input.monitorNotificationStatus) }
    if (input.monitorNotificationReason !== undefined) { updates.push('monitor_notification_reason=?'); values.push(input.monitorNotificationReason) }
    if (input.monitorNotifiedAt !== undefined) { updates.push('monitor_notified_at=?'); values.push(input.monitorNotifiedAt) }
    if (!updates.length) return
    updates.push("updated_at=datetime('now')")
    getDatabase().prepare(`UPDATE model_agreement_trade_signals SET ${updates.join(', ')} WHERE id=?`).run(...values, id)
    checkpoint()
  }

  createOrder(input: {
    signalId: number
    orderType: 'FAK' | 'GTD' | 'TAKER'
    yesBid: number | null
    yesAsk: number | null
    executionSide?: 'YES' | 'NO'
    executionAssetId?: string | null
    executionBid?: number | null
    executionAsk?: number | null
    spread: number | null
    limitPrice?: number | null
    requestedNotionalUsd?: number | null
    requestedShares?: number | null
  }) {
    this.ensureTables()
    const next = getDatabase().prepare(`SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence FROM model_agreement_trade_orders WHERE signal_id=?`)
      .get(input.signalId) as { sequence: number }
    const result = getDatabase().prepare(`INSERT INTO model_agreement_trade_orders (
      signal_id, sequence, order_type, status, execution_side, execution_asset_id,
      yes_bid, yes_ask, execution_bid, execution_ask, spread,
      limit_price, requested_notional_usd, requested_shares
    ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(input.signalId, next.sequence, input.orderType, input.executionSide ?? 'YES', input.executionAssetId ?? null,
        input.yesBid, input.yesAsk, input.executionBid ?? input.yesBid, input.executionAsk ?? input.yesAsk, input.spread,
        input.limitPrice ?? null, input.requestedNotionalUsd ?? null, input.requestedShares ?? null)
    checkpoint()
    return this.getOrder(Number(result.lastInsertRowid))!
  }

  getOrder(id: number) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_orders WHERE id=?`).get(id) as ModelAgreementOrderRow | undefined
  }

  getLatestOrder(signalId: number) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_orders WHERE signal_id=? ORDER BY sequence DESC LIMIT 1`).get(signalId) as ModelAgreementOrderRow | undefined
  }

  listActiveOrdersForSignal(signalId: number) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_orders
      WHERE signal_id=? AND status IN ('pending', 'submitted', 'live')
      ORDER BY sequence ASC, id ASC`).all(signalId) as ModelAgreementOrderRow[]
  }

  recordWuBlock(input: Omit<ModelAgreementWuBlockRow, 'id' | 'created_at'>) {
    this.ensureTables()
    getDatabase().prepare(`INSERT OR IGNORE INTO model_agreement_wu_blocks (
      signal_id, weather_com_snapshot_id, station_icao, city_id, local_date, market_unit,
      target_temperature, target_rounded_temperature, wu_forecast_high_f,
      wu_forecast_temperature, wu_rounded_temperature, forecast_collected_at_utc, reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      input.signal_id, input.weather_com_snapshot_id, input.station_icao, input.city_id,
      input.local_date, input.market_unit, input.target_temperature,
      input.target_rounded_temperature, input.wu_forecast_high_f,
      input.wu_forecast_temperature, input.wu_rounded_temperature,
      input.forecast_collected_at_utc, input.reason,
    )
    checkpoint()
  }

  listWuBlocksForSignals(signalIds: number[]) {
    this.ensureTables()
    if (!signalIds.length) return [] as ModelAgreementWuBlockRow[]
    const placeholders = signalIds.map(() => '?').join(',')
    return getDatabase().prepare(`SELECT * FROM model_agreement_wu_blocks
      WHERE signal_id IN (${placeholders}) ORDER BY signal_id DESC, id DESC`).all(...signalIds) as ModelAgreementWuBlockRow[]
  }

  recordFactorSnapshot(input: Omit<ModelAgreementFactorSnapshotRow, 'id' | 'created_at'>) {
    this.ensureTables()
    const result = getDatabase().prepare(`INSERT OR IGNORE INTO model_agreement_factor_snapshots (
      signal_id, event_type, reason, snapshot_key, yes_bid, yes_ask, no_bid, no_ask, spread,
      limit_price, fusion_prediction_c, metar_prediction_c, taf_temperature_c,
      wu_snapshot_id, wu_forecast_high_f, wu_forecast_temperature,
      wu_rounded_temperature, model_prediction_c, model_rounded_temperature_c, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      input.signal_id, input.event_type, input.reason, input.snapshot_key,
      input.yes_bid, input.yes_ask, input.no_bid, input.no_ask, input.spread, input.limit_price,
      input.fusion_prediction_c, input.metar_prediction_c, input.taf_temperature_c,
      input.wu_snapshot_id, input.wu_forecast_high_f, input.wu_forecast_temperature,
      input.wu_rounded_temperature, input.model_prediction_c, input.model_rounded_temperature_c,
      input.payload_json,
    )
    checkpoint()
    return result.changes > 0
  }

  listFactorSnapshotsForSignals(signalIds: number[]) {
    this.ensureTables()
    if (!signalIds.length) return [] as ModelAgreementFactorSnapshotRow[]
    const placeholders = signalIds.map(() => '?').join(',')
    return getDatabase().prepare(`SELECT * FROM model_agreement_factor_snapshots
      WHERE signal_id IN (${placeholders}) ORDER BY signal_id DESC, id DESC`).all(...signalIds) as ModelAgreementFactorSnapshotRow[]
  }

  listLatestFactorSnapshotsForSignals(signalIds: number[]) {
    this.ensureTables()
    if (!signalIds.length) return [] as Array<Omit<ModelAgreementFactorSnapshotRow, 'payload_json'>>
    const placeholders = signalIds.map(() => '?').join(',')
    return getDatabase().prepare(`SELECT
      id, signal_id, event_type, reason, snapshot_key,
      yes_bid, yes_ask, no_bid, no_ask, spread, limit_price,
      fusion_prediction_c, metar_prediction_c, taf_temperature_c,
      wu_snapshot_id, wu_forecast_high_f, wu_forecast_temperature, wu_rounded_temperature,
      model_prediction_c, model_rounded_temperature_c, created_at
      FROM model_agreement_factor_snapshots AS snapshot
      WHERE signal_id IN (${placeholders})
        AND id = (SELECT MAX(id) FROM model_agreement_factor_snapshots WHERE signal_id=snapshot.signal_id)
      ORDER BY signal_id DESC`).all(...signalIds) as Array<Omit<ModelAgreementFactorSnapshotRow, 'payload_json'>>
  }

  updateOrder(id: number, input: {
    status?: ModelAgreementOrderStatus
    exchangeOrderId?: string | null
    filledShares?: number
    averageFillPrice?: number | null
    response?: unknown
    error?: string | null
    cancelRequestedAt?: string | null
  }) {
    this.ensureTables()
    const updates: string[] = []
    const values: unknown[] = []
    if (input.status !== undefined) { updates.push('status=?'); values.push(input.status) }
    if (input.exchangeOrderId !== undefined) { updates.push('exchange_order_id=?'); values.push(input.exchangeOrderId) }
    if (input.filledShares !== undefined) { updates.push('filled_shares=?'); values.push(input.filledShares) }
    if (input.averageFillPrice !== undefined) { updates.push('average_fill_price=?'); values.push(input.averageFillPrice) }
    if (input.response !== undefined) { updates.push('response_json=?'); values.push(json(input.response)) }
    if (input.error !== undefined) { updates.push('error=?'); values.push(input.error) }
    if (input.cancelRequestedAt !== undefined) { updates.push('cancel_requested_at=?'); values.push(input.cancelRequestedAt) }
    if (!updates.length) return
    updates.push("updated_at=datetime('now')")
    getDatabase().prepare(`UPDATE model_agreement_trade_orders SET ${updates.join(', ')} WHERE id=?`).run(...values, id)
    checkpoint()
  }
}

export const modelAgreementTraderRepository = new ModelAgreementTraderRepository()
