import getDatabase, { checkpoint } from '../db'
import type {
  WeatherShadowFollowupInput,
  FlashTradeConfirmationInput,
  FlashTradeConfirmationStatus,
  WeatherShadowManualLabel,
  WeatherShadowOrderInput,
  WeatherShadowOrderStatus,
  WeatherShadowReverseYesOrderInput,
  WeatherShadowReverseYesOrderStatus,
  WeatherShadowRejectedInput,
  WeatherShadowRuntimeStatus,
  WeatherShadowSignalInput,
  WeatherShadowSignalStatus,
} from '@/services/weather-shadow/types'

export type WeatherShadowSignalRow = {
  id: number
  signal_key: string
  city_name: string
  city_id: number | null
  event_id: string
  event_slug: string
  event_title: string
  old_line_label: string
  new_line_label: string
  old_temp_c: number | null
  new_temp_c: number | null
  old_yes_asset_id: string
  old_no_asset_id: string
  new_yes_asset_id: string
  new_no_asset_id: string | null
  old_yes_now: number | null
  old_no_now: number | null
  new_yes_now: number | null
  new_no_now: number | null
  old_yes_lookback: number | null
  old_no_lookback: number | null
  new_yes_lookback: number | null
  new_no_lookback: number | null
  old_yes_fall: number | null
  old_no_rise: number | null
  new_yes_rise: number | null
  cross_age_seconds: number | null
  old_yes_history_median_30m: number | null
  old_yes_history_sample_count_30m: number
  old_yes_history_required_count_30m: number
  was_prepriced: number
  was_flat_high: number
  simulated_entry_price: number | null
  max_notional_usd: number
  score: number
  reasons_json: string
  snapshot_json: string
  status: WeatherShadowSignalStatus
  manual_label: WeatherShadowManualLabel | null
  manual_note: string | null
  triggered_at: string
  created_at: string
  updated_at: string
}

export type WeatherShadowFollowupRow = {
  id: number
  signal_id: number
  seconds_after: number
  checked_at: string
  old_yes_price: number | null
  old_no_price: number | null
  new_yes_price: number | null
  new_no_price: number | null
  exit_bid_price: number | null
  paper_pnl: number | null
  snapshot_json: string
  created_at: string
}

export type WeatherShadowRejectedRow = {
  id: number
  rejected_key: string
  city_name: string
  event_slug: string
  old_line_label: string
  new_line_label: string
  score: number
  passed: number
  total: number
  reasons_json: string
  missing_json: string
  snapshot_json: string
  rejected_at: string
  created_at: string
  updated_at: string
}

export type WeatherShadowOrderRow = {
  id: number
  signal_id: number
  signal_key: string
  signal_type: string
  city_name: string
  event_slug: string
  old_line_label: string
  new_line_label: string
  token_id: string
  side: string
  outcome: string
  order_type: string
  status: WeatherShadowOrderStatus
  notional_usd: number
  max_spend_usd: number
  price_cap: number | null
  observed_ask: number | null
  reason: string | null
  response_json: string
  error: string | null
  attempted_at: string
  created_at: string
  updated_at: string
}

export type WeatherShadowReverseYesOrderRow = {
  id: number
  signal_id: number
  parent_order_id: number | null
  leg: 'entry_buy' | 'exit_sell'
  exchange_order_id: string | null
  token_id: string
  side: 'BUY' | 'SELL'
  limit_price: number
  requested_shares: number
  filled_shares: number
  average_fill_price: number | null
  status: WeatherShadowReverseYesOrderStatus
  cancel_requested_at: string | null
  response_json: string
  error: string | null
  created_at: string
  updated_at: string
}

export type WeatherShadowPriceSnapshotInput = {
  assetId: string
  eventSlug: string
  lineLabel: string
  side: 'YES' | 'NO'
  bid: number | null
  ask: number | null
  price: number
  sampledAt?: string
}

export type FlashCrashVolatileMarketInput = {
  episodeKey: string
  assetId: string
  tokenSide: 'YES' | 'NO'
  cityName: string
  eventSlug: string
  eventTitle: string
  lineLabel: string
  tempC: number | null
  yesAssetId: string
  noAssetId: string
  windowStartAt: string
  windowEndAt: string
  lowBid: number
  highBid: number
  range: number
  yesBid: number | null
  yesAsk: number | null
  noBid: number | null
  noAsk: number | null
  matchedRules: string[]
  detectedAt?: string
  reason: string
}

export type FlashCrashVolatileMarketRow = {
  id: number
  episode_key: string
  asset_id: string
  token_side: 'YES' | 'NO'
  city_name: string
  event_slug: string
  event_title: string
  line_label: string
  temp_c: number | null
  yes_asset_id: string
  no_asset_id: string
  window_start_at: string
  window_end_at: string
  low_bid: number
  high_bid: number
  range: number
  yes_bid: number | null
  yes_ask: number | null
  no_bid: number | null
  no_ask: number | null
  matched_rules_json: string
  status: 'active' | 'closed'
  detected_at: string
  last_high_at: string
  closed_at: string | null
  reason: string
  created_at: string
  updated_at: string
}

export type FlashTradeConfirmationRow = {
  id: number
  signal_id: number
  status: FlashTradeConfirmationStatus
  target_no_price: number | null
  target_yes_price: number | null
  price_band: number
  min_notional: number
  pre_window_json: string
  post_window_json: string
  matched_trades_json: string
  checked_at: string | null
  created_at: string
  updated_at: string
}

export type WeatherShadowHistoryStats = {
  sampleCount: number
  median: number | null
}

let tablesInitialized = false

function jsonStringify(value: unknown) {
  return JSON.stringify(value ?? null)
}

export class WeatherShadowRepository {
  ensureTables() {
    if (tablesInitialized) return
    tablesInitialized = true

    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS weather_shadow_signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_key TEXT NOT NULL UNIQUE,
        city_name TEXT NOT NULL,
        city_id INTEGER,
        event_id TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        event_title TEXT NOT NULL,
        old_line_label TEXT NOT NULL,
        new_line_label TEXT NOT NULL,
        old_temp_c REAL,
        new_temp_c REAL,
        old_yes_asset_id TEXT NOT NULL,
        old_no_asset_id TEXT NOT NULL,
        new_yes_asset_id TEXT NOT NULL,
        new_no_asset_id TEXT,
        old_yes_now REAL,
        old_no_now REAL,
        new_yes_now REAL,
        new_no_now REAL,
        old_yes_lookback REAL,
        old_no_lookback REAL,
        new_yes_lookback REAL,
        new_no_lookback REAL,
        old_yes_fall REAL,
        old_no_rise REAL,
        new_yes_rise REAL,
        cross_age_seconds REAL,
        old_yes_history_median_30m REAL,
        old_yes_history_sample_count_30m INTEGER NOT NULL DEFAULT 0,
        old_yes_history_required_count_30m INTEGER NOT NULL DEFAULT 0,
        was_prepriced INTEGER NOT NULL DEFAULT 0,
        was_flat_high INTEGER NOT NULL DEFAULT 0,
        simulated_entry_price REAL,
        max_notional_usd REAL NOT NULL DEFAULT 1,
        score INTEGER NOT NULL,
        reasons_json TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'candidate',
        manual_label TEXT,
        manual_note TEXT,
        triggered_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_signals_triggered
        ON weather_shadow_signals(triggered_at DESC);

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_signals_city_triggered
        ON weather_shadow_signals(city_name, triggered_at DESC);

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_signals_label
        ON weather_shadow_signals(manual_label, triggered_at DESC);

      CREATE TABLE IF NOT EXISTS weather_shadow_followups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_id INTEGER NOT NULL,
        seconds_after INTEGER NOT NULL,
        checked_at TEXT NOT NULL,
        old_yes_price REAL,
        old_no_price REAL,
        new_yes_price REAL,
        new_no_price REAL,
        exit_bid_price REAL,
        paper_pnl REAL,
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(signal_id, seconds_after),
        FOREIGN KEY (signal_id) REFERENCES weather_shadow_signals(id)
      );

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_followups_signal
        ON weather_shadow_followups(signal_id, seconds_after);

      CREATE TABLE IF NOT EXISTS weather_shadow_rejected (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        rejected_key TEXT NOT NULL UNIQUE,
        city_name TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        old_line_label TEXT NOT NULL,
        new_line_label TEXT NOT NULL,
        score INTEGER NOT NULL,
        passed INTEGER NOT NULL,
        total INTEGER NOT NULL,
        reasons_json TEXT NOT NULL,
        missing_json TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        rejected_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_rejected_at
        ON weather_shadow_rejected(rejected_at DESC);

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_rejected_city_at
        ON weather_shadow_rejected(city_name, rejected_at DESC);

      CREATE TABLE IF NOT EXISTS weather_shadow_runtime_status (
        key TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        started_at TEXT,
        last_heartbeat_at TEXT,
        last_error TEXT,
        details_json TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS weather_shadow_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_id INTEGER NOT NULL UNIQUE,
        signal_key TEXT NOT NULL,
        signal_type TEXT NOT NULL,
        city_name TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        old_line_label TEXT NOT NULL,
        new_line_label TEXT NOT NULL,
        token_id TEXT NOT NULL,
        side TEXT NOT NULL,
        outcome TEXT NOT NULL,
        order_type TEXT NOT NULL,
        status TEXT NOT NULL,
        notional_usd REAL NOT NULL,
        max_spend_usd REAL NOT NULL,
        price_cap REAL,
        observed_ask REAL,
        reason TEXT,
        response_json TEXT NOT NULL,
        error TEXT,
        attempted_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (signal_id) REFERENCES weather_shadow_signals(id)
      );

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_orders_attempted
        ON weather_shadow_orders(attempted_at DESC);

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_orders_status
        ON weather_shadow_orders(status, attempted_at DESC);

      CREATE TABLE IF NOT EXISTS weather_shadow_reverse_yes_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_id INTEGER NOT NULL,
        parent_order_id INTEGER,
        leg TEXT NOT NULL CHECK (leg IN ('entry_buy', 'exit_sell')),
        exchange_order_id TEXT UNIQUE,
        token_id TEXT NOT NULL,
        side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
        limit_price REAL NOT NULL,
        requested_shares REAL NOT NULL,
        filled_shares REAL NOT NULL DEFAULT 0,
        average_fill_price REAL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'live', 'filled', 'cancelled', 'failed')),
        cancel_requested_at TEXT,
        response_json TEXT NOT NULL DEFAULT '{}',
        error TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (signal_id) REFERENCES weather_shadow_signals(id),
        FOREIGN KEY (parent_order_id) REFERENCES weather_shadow_reverse_yes_orders(id)
      );

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_reverse_yes_orders_signal
        ON weather_shadow_reverse_yes_orders(signal_id, id ASC);

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_reverse_yes_orders_status
        ON weather_shadow_reverse_yes_orders(status, updated_at ASC);

      CREATE TABLE IF NOT EXISTS weather_shadow_price_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_id TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        line_label TEXT NOT NULL,
        side TEXT NOT NULL,
        bid REAL,
        ask REAL,
        price REAL NOT NULL,
        sampled_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_price_snapshots_asset_time
        ON weather_shadow_price_snapshots(asset_id, sampled_at DESC);

      CREATE INDEX IF NOT EXISTS idx_weather_shadow_price_snapshots_time
        ON weather_shadow_price_snapshots(sampled_at DESC);

      CREATE TABLE IF NOT EXISTS flash_trade_capture_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_id INTEGER,
        city_name TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        event_title TEXT NOT NULL,
        line_label TEXT NOT NULL,
        temp_c REAL,
        yes_asset_id TEXT NOT NULL,
        no_asset_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'running',
        started_at TEXT NOT NULL,
        stopped_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (signal_id) REFERENCES weather_shadow_signals(id)
      );

      CREATE INDEX IF NOT EXISTS idx_flash_trade_capture_sessions_status
        ON flash_trade_capture_sessions(status, started_at DESC);

      CREATE INDEX IF NOT EXISTS idx_flash_trade_capture_sessions_signal
        ON flash_trade_capture_sessions(signal_id, started_at DESC);

      CREATE INDEX IF NOT EXISTS idx_flash_trade_capture_sessions_assets
        ON flash_trade_capture_sessions(yes_asset_id, no_asset_id, status);

      CREATE TABLE IF NOT EXISTS flash_trade_capture_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        asset_id TEXT NOT NULL,
        token_side TEXT NOT NULL,
        trade_side TEXT NOT NULL,
        price REAL NOT NULL,
        size REAL NOT NULL,
        notional REAL NOT NULL,
        trade_timestamp TEXT NOT NULL,
        received_at TEXT NOT NULL,
        raw_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (session_id) REFERENCES flash_trade_capture_sessions(id)
      );

      CREATE INDEX IF NOT EXISTS idx_flash_trade_capture_events_session_time
        ON flash_trade_capture_events(session_id, trade_timestamp DESC);

      CREATE INDEX IF NOT EXISTS idx_flash_trade_capture_events_asset_time
        ON flash_trade_capture_events(asset_id, trade_timestamp DESC);

      CREATE TABLE IF NOT EXISTS clob_capture_raw_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        token_side TEXT NOT NULL,
        event_timestamp TEXT,
        received_at TEXT NOT NULL,
        raw_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (session_id) REFERENCES flash_trade_capture_sessions(id)
      );

      CREATE INDEX IF NOT EXISTS idx_clob_capture_raw_events_session_time
        ON clob_capture_raw_events(session_id, received_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_clob_capture_raw_events_asset_time
        ON clob_capture_raw_events(asset_id, received_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_clob_capture_raw_events_type_time
        ON clob_capture_raw_events(event_type, received_at DESC);

      CREATE TABLE IF NOT EXISTS flash_trade_confirmations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_id INTEGER NOT NULL UNIQUE,
        status TEXT NOT NULL,
        target_no_price REAL,
        target_yes_price REAL,
        price_band REAL NOT NULL,
        min_notional REAL NOT NULL,
        pre_window_json TEXT NOT NULL,
        post_window_json TEXT NOT NULL,
        matched_trades_json TEXT NOT NULL,
        checked_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (signal_id) REFERENCES weather_shadow_signals(id)
      );

      CREATE INDEX IF NOT EXISTS idx_flash_trade_confirmations_status
        ON flash_trade_confirmations(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS flash_crash_volatile_markets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        episode_key TEXT NOT NULL UNIQUE,
        asset_id TEXT NOT NULL,
        token_side TEXT NOT NULL DEFAULT 'YES',
        city_name TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        event_title TEXT NOT NULL,
        line_label TEXT NOT NULL,
        temp_c REAL,
        yes_asset_id TEXT NOT NULL,
        no_asset_id TEXT NOT NULL,
        window_start_at TEXT NOT NULL,
        window_end_at TEXT NOT NULL,
        low_bid REAL NOT NULL,
        high_bid REAL NOT NULL,
        range REAL NOT NULL,
        yes_bid REAL,
        yes_ask REAL,
        no_bid REAL,
        no_ask REAL,
        matched_rules_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        detected_at TEXT NOT NULL,
        last_high_at TEXT NOT NULL,
        closed_at TEXT,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

    `)

    const runtimeColumns = db.prepare(`PRAGMA table_info(weather_shadow_runtime_status)`).all() as Array<{ name: string }>
    if (!runtimeColumns.some((column) => column.name === 'details_json')) {
      db.exec(`ALTER TABLE weather_shadow_runtime_status ADD COLUMN details_json TEXT`)
    }
    const volatileColumns = db.prepare(`PRAGMA table_info(flash_crash_volatile_markets)`).all() as Array<{ name: string }>
    if (!volatileColumns.some((column) => column.name === 'episode_key')) {
      const hasColumn = (name: string) => volatileColumns.some((column) => column.name === name)
      const legacyRule = hasColumn('rule_label')
        ? 'rule_label'
        : `CASE WHEN reason LIKE '2m_%' THEN '2m' WHEN reason LIKE '3m_%' THEN '3m' ELSE '10m' END`
      const legacyColumn = (name: string, fallback: string) => (hasColumn(name) ? name : fallback)
      db.exec(`
        BEGIN;
        CREATE TABLE flash_crash_volatile_markets_next (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          episode_key TEXT NOT NULL UNIQUE,
          asset_id TEXT NOT NULL,
          token_side TEXT NOT NULL DEFAULT 'YES',
          city_name TEXT NOT NULL,
          event_slug TEXT NOT NULL,
          event_title TEXT NOT NULL,
          line_label TEXT NOT NULL,
          temp_c REAL,
          yes_asset_id TEXT NOT NULL,
          no_asset_id TEXT NOT NULL,
          window_start_at TEXT NOT NULL,
          window_end_at TEXT NOT NULL,
          low_bid REAL NOT NULL,
          high_bid REAL NOT NULL,
          range REAL NOT NULL,
          yes_bid REAL,
          yes_ask REAL,
          no_bid REAL,
          no_ask REAL,
          matched_rules_json TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          detected_at TEXT NOT NULL,
          last_high_at TEXT NOT NULL,
          closed_at TEXT,
          reason TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO flash_crash_volatile_markets_next (
          id, episode_key, asset_id, token_side, city_name, event_slug, event_title, line_label, temp_c,
          yes_asset_id, no_asset_id, window_start_at, window_end_at, low_bid, high_bid, range,
          yes_bid, yes_ask, no_bid, no_ask, matched_rules_json, status, detected_at, last_high_at,
          closed_at, reason, created_at, updated_at
        )
        SELECT
          id, 'legacy:' || id, asset_id, ${legacyColumn('token_side', "'YES'")}, city_name, event_slug, event_title, line_label, temp_c,
          yes_asset_id, no_asset_id, window_start_at, window_end_at, low_bid, high_bid, range,
          ${legacyColumn('yes_bid', 'NULL')}, ${legacyColumn('yes_ask', 'NULL')}, ${legacyColumn('no_bid', 'NULL')}, ${legacyColumn('no_ask', 'NULL')},
          '["' || ${legacyRule} || '"]', 'closed', detected_at, window_end_at,
          updated_at, reason, created_at, updated_at
        FROM flash_crash_volatile_markets;
        DROP TABLE flash_crash_volatile_markets;
        ALTER TABLE flash_crash_volatile_markets_next RENAME TO flash_crash_volatile_markets;
        CREATE INDEX idx_flash_crash_volatile_detected
          ON flash_crash_volatile_markets(detected_at DESC);
        CREATE INDEX idx_flash_crash_volatile_active
          ON flash_crash_volatile_markets(asset_id, status, detected_at DESC);
        CREATE INDEX idx_flash_crash_volatile_event
          ON flash_crash_volatile_markets(event_slug, line_label);
        COMMIT;
      `)
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_flash_crash_volatile_detected
        ON flash_crash_volatile_markets(detected_at DESC);
      CREATE INDEX IF NOT EXISTS idx_flash_crash_volatile_active
        ON flash_crash_volatile_markets(asset_id, status, detected_at DESC);
      CREATE INDEX IF NOT EXISTS idx_flash_crash_volatile_event
        ON flash_crash_volatile_markets(event_slug, line_label);
    `)
    const signalColumns = db.prepare(`PRAGMA table_info(weather_shadow_signals)`).all() as Array<{ name: string }>
    if (!signalColumns.some((column) => column.name === 'old_yes_history_median_30m')) {
      db.exec(`ALTER TABLE weather_shadow_signals ADD COLUMN old_yes_history_median_30m REAL`)
    }
    if (!signalColumns.some((column) => column.name === 'old_yes_history_sample_count_30m')) {
      db.exec(`ALTER TABLE weather_shadow_signals ADD COLUMN old_yes_history_sample_count_30m INTEGER NOT NULL DEFAULT 0`)
    }
    if (!signalColumns.some((column) => column.name === 'old_yes_history_required_count_30m')) {
      db.exec(`ALTER TABLE weather_shadow_signals ADD COLUMN old_yes_history_required_count_30m INTEGER NOT NULL DEFAULT 0`)
    }
  }

  getRuntimeStatus(): WeatherShadowRuntimeStatus {
    this.ensureTables()
    const row = getDatabase()
      .prepare(`SELECT * FROM weather_shadow_runtime_status WHERE key = 'worker'`)
      .get() as
      | {
          enabled: number
          started_at: string | null
          last_heartbeat_at: string | null
          last_error: string | null
          details_json: string | null
        }
      | undefined

    if (!row) {
      return {
        enabled: false,
        startedAt: null,
        lastHeartbeatAt: null,
        lastError: null,
      }
    }

    return {
      enabled: Boolean(row.enabled),
      startedAt: row.started_at,
      lastHeartbeatAt: row.last_heartbeat_at,
      lastError: row.last_error,
      details: row.details_json ? JSON.parse(row.details_json) : undefined,
    }
  }

  updateRuntimeStatus(status: WeatherShadowRuntimeStatus) {
    this.ensureTables()
    getDatabase()
      .prepare(
        `INSERT INTO weather_shadow_runtime_status (
          key, enabled, started_at, last_heartbeat_at, last_error, details_json, updated_at
        )
        VALUES ('worker', ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET
          enabled = excluded.enabled,
          started_at = excluded.started_at,
          last_heartbeat_at = excluded.last_heartbeat_at,
          last_error = excluded.last_error,
          details_json = excluded.details_json,
          updated_at = excluded.updated_at`,
      )
      .run(status.enabled ? 1 : 0, status.startedAt, status.lastHeartbeatAt, status.lastError, jsonStringify(status.details ?? null))
    checkpoint()
  }

  createSignal(input: WeatherShadowSignalInput): number | null {
    this.ensureTables()
    const db = getDatabase()
    const result = db.prepare(`
      INSERT OR IGNORE INTO weather_shadow_signals (
        signal_key, city_name, city_id, event_id, event_slug, event_title,
        old_line_label, new_line_label, old_temp_c, new_temp_c,
        old_yes_asset_id, old_no_asset_id, new_yes_asset_id, new_no_asset_id,
        old_yes_now, old_no_now, new_yes_now, new_no_now,
        old_yes_lookback, old_no_lookback, new_yes_lookback, new_no_lookback,
        old_yes_fall, old_no_rise, new_yes_rise, cross_age_seconds,
        old_yes_history_median_30m, old_yes_history_sample_count_30m, old_yes_history_required_count_30m,
        was_prepriced, was_flat_high, simulated_entry_price, max_notional_usd,
        score, reasons_json, snapshot_json, status, triggered_at, updated_at
      )
      VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, 'paper_open', ?, datetime('now')
      )
    `).run(
      input.signalKey,
      input.cityName,
      input.cityId ?? null,
      input.eventId,
      input.eventSlug,
      input.eventTitle,
      input.oldLineLabel,
      input.newLineLabel,
      input.oldTempC,
      input.newTempC,
      input.oldYesAssetId,
      input.oldNoAssetId,
      input.newYesAssetId,
      input.newNoAssetId ?? null,
      input.oldYesNow,
      input.oldNoNow,
      input.newYesNow,
      input.newNoNow ?? null,
      input.oldYesLookback,
      input.oldNoLookback,
      input.newYesLookback,
      input.newNoLookback ?? null,
      input.oldYesFall,
      input.oldNoRise,
      input.newYesRise,
      input.crossAgeSeconds,
      input.oldYesHistoryMedian30m,
      input.oldYesHistorySampleCount30m,
      input.oldYesHistoryRequiredCount30m,
      input.wasPrepriced ? 1 : 0,
      input.wasFlatHigh ? 1 : 0,
      input.simulatedEntryPrice,
      input.maxNotionalUsd,
      input.score,
      jsonStringify(input.reasons),
      jsonStringify(input.snapshot),
      input.triggeredAt ?? new Date().toISOString(),
    )

    if (!result.changes) return null
    checkpoint()
    return Number(result.lastInsertRowid)
  }

  getSignalIdByKey(signalKey: string): number | null {
    this.ensureTables()
    const row = getDatabase()
      .prepare(`SELECT id FROM weather_shadow_signals WHERE signal_key = ?`)
      .get(signalKey) as { id: number } | undefined
    return row?.id ?? null
  }

  createRejected(input: WeatherShadowRejectedInput) {
    this.ensureTables()
    getDatabase()
      .prepare(
        `INSERT INTO weather_shadow_rejected (
          rejected_key, city_name, event_slug, old_line_label, new_line_label,
          score, passed, total, reasons_json, missing_json, snapshot_json, rejected_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(rejected_key) DO UPDATE SET
          score = excluded.score,
          passed = excluded.passed,
          total = excluded.total,
          reasons_json = excluded.reasons_json,
          missing_json = excluded.missing_json,
          snapshot_json = excluded.snapshot_json,
          rejected_at = excluded.rejected_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.rejectedKey,
        input.cityName,
        input.eventSlug,
        input.oldLineLabel,
        input.newLineLabel,
        input.score,
        input.passed,
        input.total,
        jsonStringify(input.reasons),
        jsonStringify(input.missing),
        jsonStringify(input.snapshot),
        input.rejectedAt ?? new Date().toISOString(),
      )
    checkpoint()
  }

  createPriceSnapshots(inputs: WeatherShadowPriceSnapshotInput[], options: { pruneBefore?: string } = {}) {
    this.ensureTables()
    if (!inputs.length) return 0
    const db = getDatabase()
    const insert = db.prepare(`
      INSERT INTO weather_shadow_price_snapshots (
        asset_id, event_slug, line_label, side, bid, ask, price, sampled_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const sampledAt = new Date().toISOString()
    const run = db.transaction((rows: WeatherShadowPriceSnapshotInput[]) => {
      rows.forEach((input) => {
        insert.run(
          input.assetId,
          input.eventSlug,
          input.lineLabel,
          input.side,
          input.bid,
          input.ask,
          input.price,
          input.sampledAt ?? sampledAt,
        )
      })
      if (options.pruneBefore) {
        db.prepare(`DELETE FROM weather_shadow_price_snapshots WHERE sampled_at < ?`).run(options.pruneBefore)
      }
    })
    run(inputs)
    checkpoint()
    return inputs.length
  }

  getAssetHistoryStats(assetId: string, sinceIso: string): WeatherShadowHistoryStats {
    this.ensureTables()
    const rows = getDatabase()
      .prepare(
        `SELECT price
         FROM weather_shadow_price_snapshots
         WHERE asset_id = ?
           AND sampled_at >= ?
         ORDER BY sampled_at ASC`,
      )
      .all(assetId, sinceIso) as Array<{ price: number | null }>
    const prices = rows
      .map((row) => row.price)
      .filter((price): price is number => typeof price === 'number' && Number.isFinite(price))
      .sort((left, right) => left - right)
    if (!prices.length) return { sampleCount: 0, median: null }
    const middle = Math.floor(prices.length / 2)
    const median = prices.length % 2 ? prices[middle] : (prices[middle - 1] + prices[middle]) / 2
    return { sampleCount: prices.length, median }
  }

  createFlashCrashVolatileMarket(input: FlashCrashVolatileMarketInput) {
    this.ensureTables()
    const detectedAt = input.detectedAt ?? new Date().toISOString()
    const result = getDatabase()
      .prepare(
        `INSERT INTO flash_crash_volatile_markets (
          episode_key, asset_id, token_side, city_name, event_slug, event_title, line_label, temp_c,
          yes_asset_id, no_asset_id, window_start_at, window_end_at,
          low_bid, high_bid, range, yes_bid, yes_ask, no_bid, no_ask, matched_rules_json,
          status, detected_at, last_high_at, closed_at, reason, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL, ?, datetime('now'))`,
      )
      .run(
        input.episodeKey,
        input.assetId,
        input.tokenSide,
        input.cityName,
        input.eventSlug,
        input.eventTitle,
        input.lineLabel,
        input.tempC,
        input.yesAssetId,
        input.noAssetId,
        input.windowStartAt,
        input.windowEndAt,
        input.lowBid,
        input.highBid,
        input.range,
        input.yesBid,
        input.yesAsk,
        input.noBid,
        input.noAsk,
        JSON.stringify(input.matchedRules),
        detectedAt,
        detectedAt,
        input.reason,
      )
    checkpoint()
    return Number(result.lastInsertRowid)
  }

  closeFlashCrashVolatileMarket(record: {
    id: number
    windowEndAt: string
    highBid: number
    range: number
    yesBid: number | null
    yesAsk: number | null
    noBid: number | null
    noAsk: number | null
  }) {
    this.ensureTables()
    getDatabase()
      .prepare(
        `UPDATE flash_crash_volatile_markets
         SET window_end_at = ?, high_bid = ?, range = ?, yes_bid = ?, yes_ask = ?, no_bid = ?, no_ask = ?,
             status = 'closed', last_high_at = ?, closed_at = ?, updated_at = datetime('now')
         WHERE id = ? AND status = 'active'`,
      )
      .run(
        record.windowEndAt,
        record.highBid,
        record.range,
        record.yesBid,
        record.yesAsk,
        record.noBid,
        record.noAsk,
        record.windowEndAt,
        record.windowEndAt,
        record.id,
      )
  }

  listRecentFlashCrashVolatileMarkets(limit = 200) {
    this.ensureTables()
    return getDatabase()
      .prepare(
        `SELECT *
         FROM flash_crash_volatile_markets
         ORDER BY detected_at DESC
         LIMIT ?`,
      )
      .all(limit) as FlashCrashVolatileMarketRow[]
  }

  upsertFlashTradeConfirmation(input: FlashTradeConfirmationInput) {
    this.ensureTables()
    const result = getDatabase()
      .prepare(
        `INSERT INTO flash_trade_confirmations (
          signal_id, status, target_no_price, target_yes_price, price_band, min_notional,
          pre_window_json, post_window_json, matched_trades_json, checked_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(signal_id) DO UPDATE SET
          status = excluded.status,
          target_no_price = excluded.target_no_price,
          target_yes_price = excluded.target_yes_price,
          price_band = excluded.price_band,
          min_notional = excluded.min_notional,
          pre_window_json = excluded.pre_window_json,
          post_window_json = excluded.post_window_json,
          matched_trades_json = excluded.matched_trades_json,
          checked_at = excluded.checked_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.signalId,
        input.status,
        input.targetNoPrice,
        input.targetYesPrice,
        input.priceBand,
        input.minNotional,
        jsonStringify(input.preWindowJson),
        jsonStringify(input.postWindowJson ?? null),
        jsonStringify(input.matchedTradesJson),
        input.checkedAt ?? null,
      )
    checkpoint()
    return result.changes > 0
  }

  getFlashTradeConfirmation(signalId: number) {
    this.ensureTables()
    return getDatabase()
      .prepare(`SELECT * FROM flash_trade_confirmations WHERE signal_id = ?`)
      .get(signalId) as FlashTradeConfirmationRow | undefined
  }

  listFlashTradeConfirmations(signalIds: number[]) {
    this.ensureTables()
    if (!signalIds.length) return [] as FlashTradeConfirmationRow[]
    const uniqueIds = Array.from(new Set(signalIds.filter((id) => Number.isInteger(id))))
    if (!uniqueIds.length) return [] as FlashTradeConfirmationRow[]
    const placeholders = uniqueIds.map(() => '?').join(', ')
    return getDatabase()
      .prepare(`SELECT * FROM flash_trade_confirmations WHERE signal_id IN (${placeholders})`)
      .all(...uniqueIds) as FlashTradeConfirmationRow[]
  }

  addFollowup(input: WeatherShadowFollowupInput) {
    this.ensureTables()
    const db = getDatabase()
    db.prepare(`
      INSERT INTO weather_shadow_followups (
        signal_id, seconds_after, checked_at, old_yes_price, old_no_price,
        new_yes_price, new_no_price, exit_bid_price, paper_pnl, snapshot_json
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(signal_id, seconds_after) DO UPDATE SET
        checked_at = excluded.checked_at,
        old_yes_price = excluded.old_yes_price,
        old_no_price = excluded.old_no_price,
        new_yes_price = excluded.new_yes_price,
        new_no_price = excluded.new_no_price,
        exit_bid_price = excluded.exit_bid_price,
        paper_pnl = excluded.paper_pnl,
        snapshot_json = excluded.snapshot_json
    `).run(
      input.signalId,
      input.secondsAfter,
      input.checkedAt ?? new Date().toISOString(),
      input.oldYesPrice,
      input.oldNoPrice,
      input.newYesPrice,
      input.newNoPrice,
      input.exitBidPrice,
      input.paperPnl,
      jsonStringify(input.snapshot),
    )

    const expectedFollowups = db
      .prepare(`SELECT COUNT(*) AS count FROM weather_shadow_followups WHERE signal_id = ?`)
      .get(input.signalId) as { count: number }
    if (expectedFollowups.count >= 2) {
      db.prepare(`UPDATE weather_shadow_signals SET status = 'paper_done', updated_at = datetime('now') WHERE id = ?`).run(input.signalId)
    }
    checkpoint()
  }

  upsertOrder(input: WeatherShadowOrderInput) {
    this.ensureTables()
    const result = getDatabase()
      .prepare(
        `INSERT INTO weather_shadow_orders (
          signal_id, signal_key, signal_type, city_name, event_slug,
          old_line_label, new_line_label, token_id, side, outcome, order_type,
          status, notional_usd, max_spend_usd, price_cap, observed_ask,
          reason, response_json, error, attempted_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(signal_id) DO UPDATE SET
          signal_key = excluded.signal_key,
          signal_type = excluded.signal_type,
          city_name = excluded.city_name,
          event_slug = excluded.event_slug,
          old_line_label = excluded.old_line_label,
          new_line_label = excluded.new_line_label,
          token_id = excluded.token_id,
          side = excluded.side,
          outcome = excluded.outcome,
          order_type = excluded.order_type,
          status = excluded.status,
          notional_usd = excluded.notional_usd,
          max_spend_usd = excluded.max_spend_usd,
          price_cap = excluded.price_cap,
          observed_ask = excluded.observed_ask,
          reason = excluded.reason,
          response_json = excluded.response_json,
          error = excluded.error,
          attempted_at = excluded.attempted_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.signalId,
        input.signalKey,
        input.signalType,
        input.cityName,
        input.eventSlug,
        input.oldLineLabel,
        input.newLineLabel,
        input.tokenId,
        input.side,
        input.outcome,
        input.orderType,
        input.status,
        input.notionalUsd,
        input.maxSpendUsd,
        input.priceCap,
        input.observedAsk,
        input.reason,
        jsonStringify(input.response),
        input.error,
        input.attemptedAt ?? new Date().toISOString(),
      )
    checkpoint()
    return result.changes > 0
  }

  createReverseYesOrderLeg(input: WeatherShadowReverseYesOrderInput) {
    this.ensureTables()
    const result = getDatabase()
      .prepare(
        `INSERT INTO weather_shadow_reverse_yes_orders (
          signal_id, parent_order_id, leg, exchange_order_id, token_id, side,
          limit_price, requested_shares, filled_shares, average_fill_price,
          status, cancel_requested_at, response_json, error, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      )
      .run(
        input.signalId,
        input.parentOrderId ?? null,
        input.leg,
        input.exchangeOrderId,
        input.tokenId,
        input.side,
        input.limitPrice,
        input.requestedShares,
        input.filledShares ?? 0,
        input.averageFillPrice ?? null,
        input.status,
        input.cancelRequestedAt ?? null,
        jsonStringify(input.response ?? {}),
        input.error ?? null,
      )
    checkpoint()
    return Number(result.lastInsertRowid)
  }

  updateReverseYesOrderLeg(id: number, input: Partial<Omit<WeatherShadowReverseYesOrderInput, 'signalId' | 'parentOrderId' | 'leg' | 'tokenId' | 'side' | 'limitPrice' | 'requestedShares'>>) {
    this.ensureTables()
    const updates: string[] = []
    const values: unknown[] = []
    if (input.exchangeOrderId !== undefined) {
      updates.push('exchange_order_id = ?')
      values.push(input.exchangeOrderId)
    }
    if (input.filledShares !== undefined) {
      updates.push('filled_shares = ?')
      values.push(input.filledShares)
    }
    if (input.averageFillPrice !== undefined) {
      updates.push('average_fill_price = ?')
      values.push(input.averageFillPrice)
    }
    if (input.status !== undefined) {
      updates.push('status = ?')
      values.push(input.status)
    }
    if (input.cancelRequestedAt !== undefined) {
      updates.push('cancel_requested_at = ?')
      values.push(input.cancelRequestedAt)
    }
    if (input.response !== undefined) {
      updates.push('response_json = ?')
      values.push(jsonStringify(input.response))
    }
    if (input.error !== undefined) {
      updates.push('error = ?')
      values.push(input.error)
    }
    if (!updates.length) return false
    updates.push("updated_at = datetime('now')")
    const result = getDatabase()
      .prepare(`UPDATE weather_shadow_reverse_yes_orders SET ${updates.join(', ')} WHERE id = ?`)
      .run(...values, id)
    checkpoint()
    return result.changes > 0
  }

  listReverseYesOrderLegs(signalId: number) {
    this.ensureTables()
    return getDatabase()
      .prepare('SELECT * FROM weather_shadow_reverse_yes_orders WHERE signal_id = ? ORDER BY id ASC')
      .all(signalId) as WeatherShadowReverseYesOrderRow[]
  }

  getTodayExecutedNotional() {
    this.ensureTables()
    const row = getDatabase()
      .prepare(
        `SELECT COALESCE(SUM(notional_usd), 0) AS total
         FROM weather_shadow_orders
         WHERE status IN ('pending', 'submitted')
           AND attempted_at >= datetime('now', 'start of day')`,
      )
      .get() as { total: number | null }
    return row.total ?? 0
  }

  listOrders(options: { limit?: number; signalId?: number } = {}) {
    this.ensureTables()
    const limit = Math.max(1, Math.min(options.limit ?? 100, 500))
    const filters: string[] = []
    const params: unknown[] = []
    if (options.signalId) {
      filters.push('signal_id = ?')
      params.push(options.signalId)
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
    return getDatabase()
      .prepare(`SELECT * FROM weather_shadow_orders ${where} ORDER BY attempted_at DESC LIMIT ?`)
      .all(...params, limit) as WeatherShadowOrderRow[]
  }

  listSignals(options: { limit?: number; label?: WeatherShadowManualLabel | 'unlabeled'; cityName?: string; signalType?: string; excludeSignalType?: string } = {}) {
    this.ensureTables()
    const limit = Math.max(1, Math.min(options.limit ?? 100, 500))
    const filters: string[] = []
    const params: unknown[] = []

    if (options.label === 'unlabeled') {
      filters.push('manual_label IS NULL')
    } else if (options.label) {
      filters.push('manual_label = ?')
      params.push(options.label)
    }

    if (options.cityName) {
      filters.push('city_name = ?')
      params.push(options.cityName)
    }

    if (options.signalType) {
      filters.push(`EXISTS (
        SELECT 1 FROM json_each(weather_shadow_signals.reasons_json)
        WHERE value = ?
      )`)
      params.push(`signal_type=${options.signalType}`)
    }

    if (options.excludeSignalType) {
      filters.push(`NOT EXISTS (
        SELECT 1 FROM json_each(weather_shadow_signals.reasons_json)
        WHERE value = ?
      )`)
      params.push(`signal_type=${options.excludeSignalType}`)
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
    return getDatabase()
      .prepare(`SELECT * FROM weather_shadow_signals ${where} ORDER BY triggered_at DESC LIMIT ?`)
      .all(...params, limit) as WeatherShadowSignalRow[]
  }

  getSignal(id: number) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_shadow_signals WHERE id = ?`).get(id) as WeatherShadowSignalRow | undefined
  }

  listRejected(options: { limit?: number; cityName?: string } = {}) {
    this.ensureTables()
    const limit = Math.max(1, Math.min(options.limit ?? 100, 500))
    const filters: string[] = []
    const params: unknown[] = []

    if (options.cityName) {
      filters.push('city_name = ?')
      params.push(options.cityName)
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
    return getDatabase()
      .prepare(`SELECT * FROM weather_shadow_rejected ${where} ORDER BY rejected_at DESC LIMIT ?`)
      .all(...params, limit) as WeatherShadowRejectedRow[]
  }

  listFollowups(signalId: number) {
    this.ensureTables()
    return getDatabase()
      .prepare(`SELECT * FROM weather_shadow_followups WHERE signal_id = ? ORDER BY seconds_after ASC`)
      .all(signalId) as WeatherShadowFollowupRow[]
  }

  labelSignal(id: number, label: WeatherShadowManualLabel, note?: string | null) {
    this.ensureTables()
    const result = getDatabase()
      .prepare(
        `UPDATE weather_shadow_signals
         SET manual_label = ?, manual_note = ?, updated_at = datetime('now')
         WHERE id = ?`,
      )
      .run(label, note ?? null, id)
    checkpoint()
    return result.changes > 0
  }

  getReport() {
    this.ensureTables()
    const db = getDatabase()
    const totals = db.prepare(`
      SELECT
        COUNT(*) AS total,
        AVG(score) AS avg_score,
        SUM(CASE WHEN manual_label = 'true_switch' THEN 1 ELSE 0 END) AS true_switch_count,
        SUM(CASE WHEN manual_label = 'fake_switch' THEN 1 ELSE 0 END) AS fake_switch_count,
        SUM(CASE WHEN manual_label IS NULL THEN 1 ELSE 0 END) AS unlabeled_count
      FROM weather_shadow_signals
    `).get() as {
      total: number
      avg_score: number | null
      true_switch_count: number
      fake_switch_count: number
      unlabeled_count: number
    }

    const followups = db.prepare(`
      SELECT
        seconds_after,
        COUNT(*) AS total,
        AVG(paper_pnl) AS avg_pnl,
        SUM(CASE WHEN paper_pnl > 0 THEN 1 ELSE 0 END) AS win_count
      FROM weather_shadow_followups
      GROUP BY seconds_after
      ORDER BY seconds_after ASC
    `).all() as Array<{ seconds_after: number; total: number; avg_pnl: number | null; win_count: number }>

    return { totals, followups }
  }
}

export const weatherShadowRepository = new WeatherShadowRepository()
