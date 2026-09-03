import getDatabase from '../db'

export type ModelFuseReverseYesSignalStatus =
  | 'armed'
  | 'entry_submitting'
  | 'entry_live'
  | 'entry_filled'
  | 'exit_submitting'
  | 'exit_live'
  | 'completed'
  | 'blocked'
  | 'expired'
  | 'failed'
  | 'shadow'

export type ModelFuseReverseYesOrderStatus = 'pending' | 'live' | 'filled' | 'cancelled' | 'failed'

export type ModelFuseReverseYesSignalRow = {
  id: number
  fuse_exit_id: number
  source_signal_id: number | null
  event_id: number
  event_slug: string
  station_icao: string
  city_name: string
  local_date: string | null
  bucket_label: string
  yes_asset_id: string
  no_asset_id: string
  entry_model_prediction_c: number
  entry_model_rounded_c: number
  trigger_model_prediction_c: number
  trigger_model_rounded_c: number
  model_prediction_route: string | null
  trigger_snapshot_json: string
  entry_ask_cap: number
  base_shares: number
  min_notional_usd: number
  exit_multiplier: number
  market_expires_at: string
  status: ModelFuseReverseYesSignalStatus
  entry_attempts: number
  filled_shares: number
  entry_average_price: number | null
  exit_target_price: number | null
  reason: string | null
  error: string | null
  next_action_at: string | null
  lease_owner: string | null
  lease_until: string | null
  created_at: string
  updated_at: string
}

export type ModelFuseReverseYesOrderRow = {
  id: number
  reverse_signal_id: number
  parent_order_id: number | null
  leg: 'entry_buy' | 'exit_sell'
  stage: 'GTD' | 'TAKER'
  attempt: number
  side: 'BUY' | 'SELL'
  token_id: string
  exchange_order_id: string | null
  status: ModelFuseReverseYesOrderStatus
  best_bid: number | null
  best_ask: number | null
  limit_price: number
  requested_shares: number
  filled_shares: number
  average_fill_price: number | null
  remaining_shares: number
  expiration_at: string | null
  cancel_requested_at: string | null
  response_json: string
  error: string | null
  created_at: string
  updated_at: string
}

export type ArmModelFuseReverseYesInput = {
  fuseExitId: number
  sourceSignalId: number | null
  eventId: number
  eventSlug: string
  stationIcao: string
  cityName: string
  localDate: string | null
  bucketLabel: string
  yesAssetId: string
  noAssetId: string
  entryModelPredictionC: number
  entryModelRoundedC: number
  triggerModelPredictionC: number
  triggerModelRoundedC: number
  modelPredictionRoute: string | null
  triggerSnapshot: unknown
  entryAskCap: number
  baseShares: number
  minNotionalUsd: number
  exitMultiplier: number
  marketExpiresAt: string
  shadow: boolean
  reason: string
}

type CreateOrderInput = {
  signalId: number
  parentOrderId?: number | null
  leg: ModelFuseReverseYesOrderRow['leg']
  stage: ModelFuseReverseYesOrderRow['stage']
  attempt: number
  side: ModelFuseReverseYesOrderRow['side']
  tokenId: string
  bestBid: number | null
  bestAsk: number | null
  limitPrice: number
  requestedShares: number
  expirationAt?: string | null
}

type UpdateOrderInput = Partial<Pick<ModelFuseReverseYesOrderRow,
  'exchange_order_id' | 'status' | 'filled_shares' | 'average_fill_price' | 'remaining_shares'
  | 'cancel_requested_at' | 'response_json' | 'error'>>

const json = (value: unknown) => JSON.stringify(value ?? null)
let initialized = false

class ModelFuseReverseYesRepository {
  ensureTables() {
    if (initialized) return
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS model_fuse_reverse_yes_signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fuse_exit_id INTEGER NOT NULL UNIQUE,
        source_signal_id INTEGER,
        event_id INTEGER NOT NULL,
        event_slug TEXT NOT NULL,
        station_icao TEXT NOT NULL,
        city_name TEXT NOT NULL,
        local_date TEXT,
        bucket_label TEXT NOT NULL,
        yes_asset_id TEXT NOT NULL,
        no_asset_id TEXT NOT NULL,
        entry_model_prediction_c REAL NOT NULL,
        entry_model_rounded_c REAL NOT NULL,
        trigger_model_prediction_c REAL NOT NULL,
        trigger_model_rounded_c REAL NOT NULL,
        model_prediction_route TEXT,
        trigger_snapshot_json TEXT NOT NULL DEFAULT '{}',
        entry_ask_cap REAL NOT NULL,
        base_shares REAL NOT NULL,
        min_notional_usd REAL NOT NULL,
        exit_multiplier REAL NOT NULL,
        market_expires_at TEXT NOT NULL,
        status TEXT NOT NULL,
        entry_attempts INTEGER NOT NULL DEFAULT 0,
        filled_shares REAL NOT NULL DEFAULT 0,
        entry_average_price REAL,
        exit_target_price REAL,
        reason TEXT,
        error TEXT,
        next_action_at TEXT,
        lease_owner TEXT,
        lease_until TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY(fuse_exit_id) REFERENCES weather_position_fuse_exits(id),
        FOREIGN KEY(source_signal_id) REFERENCES model_agreement_trade_signals(id)
      );
      CREATE INDEX IF NOT EXISTS idx_model_fuse_reverse_yes_signals_action
        ON model_fuse_reverse_yes_signals(status, next_action_at, updated_at);
      CREATE TABLE IF NOT EXISTS model_fuse_reverse_yes_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reverse_signal_id INTEGER NOT NULL,
        parent_order_id INTEGER,
        leg TEXT NOT NULL CHECK (leg IN ('entry_buy','exit_sell')),
        stage TEXT NOT NULL CHECK (stage IN ('GTD','TAKER')),
        attempt INTEGER NOT NULL,
        side TEXT NOT NULL CHECK (side IN ('BUY','SELL')),
        token_id TEXT NOT NULL,
        exchange_order_id TEXT UNIQUE,
        status TEXT NOT NULL CHECK (status IN ('pending','live','filled','cancelled','failed')),
        best_bid REAL,
        best_ask REAL,
        limit_price REAL NOT NULL,
        requested_shares REAL NOT NULL,
        filled_shares REAL NOT NULL DEFAULT 0,
        average_fill_price REAL,
        remaining_shares REAL NOT NULL,
        expiration_at TEXT,
        cancel_requested_at TEXT,
        response_json TEXT NOT NULL DEFAULT '{}',
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY(reverse_signal_id) REFERENCES model_fuse_reverse_yes_signals(id),
        FOREIGN KEY(parent_order_id) REFERENCES model_fuse_reverse_yes_orders(id)
      );
      CREATE INDEX IF NOT EXISTS idx_model_fuse_reverse_yes_orders_signal
        ON model_fuse_reverse_yes_orders(reverse_signal_id, id);
      CREATE INDEX IF NOT EXISTS idx_model_fuse_reverse_yes_orders_active
        ON model_fuse_reverse_yes_orders(status, updated_at);
    `)
    initialized = true
  }

  arm(input: ArmModelFuseReverseYesInput) {
    this.ensureTables()
    const now = new Date().toISOString()
    getDatabase().prepare(`INSERT OR IGNORE INTO model_fuse_reverse_yes_signals (
      fuse_exit_id, source_signal_id, event_id, event_slug, station_icao, city_name, local_date,
      bucket_label, yes_asset_id, no_asset_id, entry_model_prediction_c, entry_model_rounded_c,
      trigger_model_prediction_c, trigger_model_rounded_c, model_prediction_route,
      trigger_snapshot_json, entry_ask_cap, base_shares, min_notional_usd, exit_multiplier,
      market_expires_at, status, reason, next_action_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        input.fuseExitId, input.sourceSignalId, input.eventId, input.eventSlug, input.stationIcao,
        input.cityName, input.localDate, input.bucketLabel, input.yesAssetId, input.noAssetId,
        input.entryModelPredictionC, input.entryModelRoundedC, input.triggerModelPredictionC,
        input.triggerModelRoundedC, input.modelPredictionRoute, json(input.triggerSnapshot),
        input.entryAskCap, input.baseShares, input.minNotionalUsd, input.exitMultiplier,
        input.marketExpiresAt, input.shadow ? 'shadow' : 'armed', input.reason,
        input.shadow ? null : now, now,
      )
    return this.getByFuseExit(input.fuseExitId)
  }

  get(id: number) {
    this.ensureTables()
    return getDatabase().prepare('SELECT * FROM model_fuse_reverse_yes_signals WHERE id=?')
      .get(id) as ModelFuseReverseYesSignalRow | undefined
  }

  getByFuseExit(fuseExitId: number) {
    this.ensureTables()
    return getDatabase().prepare('SELECT * FROM model_fuse_reverse_yes_signals WHERE fuse_exit_id=?')
      .get(fuseExitId) as ModelFuseReverseYesSignalRow | undefined
  }

  listForFuseExits(exitIds: number[]) {
    this.ensureTables()
    if (!exitIds.length) return [] as ModelFuseReverseYesSignalRow[]
    const placeholders = exitIds.map(() => '?').join(',')
    return getDatabase().prepare(`SELECT * FROM model_fuse_reverse_yes_signals
      WHERE fuse_exit_id IN (${placeholders}) ORDER BY id DESC`).all(...exitIds) as ModelFuseReverseYesSignalRow[]
  }

  claimActionable(workerId: string, limit = 10, leaseSeconds = 45, excludedNoAssetIds: string[] = []) {
    this.ensureTables()
    const db = getDatabase()
    // The common idle path is read-only and must not acquire SQLite's global
    // writer lock every polling interval. Competing processes may read the
    // same candidate, but the conditional UPDATE below is the atomic claim;
    // only one process can change an expired/null lease.
    const excluded = Array.from(new Set(excludedNoAssetIds.map((value) => value.trim()).filter(Boolean)))
    const exclusionSql = excluded.length ? `AND no_asset_id NOT IN (${excluded.map(() => '?').join(', ')})` : ''
    const candidates = db.prepare(`SELECT id FROM model_fuse_reverse_yes_signals
      WHERE status IN ('armed','blocked','entry_submitting','entry_live','entry_filled','exit_submitting','exit_live')
        AND (next_action_at IS NULL OR datetime(next_action_at)<=datetime('now'))
        AND (lease_until IS NULL OR datetime(lease_until)<=datetime('now'))
        ${exclusionSql}
      ORDER BY updated_at ASC, id ASC LIMIT ?`).all(
        ...excluded,
        Math.max(1, Math.min(25, limit)),
      ) as Array<{ id: number }>
    const claimed: ModelFuseReverseYesSignalRow[] = []
    for (const candidate of candidates) {
      const result = db.prepare(`UPDATE model_fuse_reverse_yes_signals
        SET lease_owner=?, lease_until=datetime('now', ?), updated_at=updated_at
        WHERE id=? AND (lease_until IS NULL OR datetime(lease_until)<=datetime('now'))`)
        .run(workerId, `+${Math.max(15, leaseSeconds)} seconds`, candidate.id)
      if (!result.changes) continue
      const row = db.prepare('SELECT * FROM model_fuse_reverse_yes_signals WHERE id=?').get(candidate.id) as ModelFuseReverseYesSignalRow
      claimed.push(row)
    }
    return claimed
  }

  updateSignal(id: number, input: Partial<Pick<ModelFuseReverseYesSignalRow,
    'status' | 'entry_attempts' | 'filled_shares' | 'entry_average_price' | 'exit_target_price'
    | 'reason' | 'error' | 'next_action_at'>>) {
    this.ensureTables()
    const fields: string[] = []
    const values: unknown[] = []
    for (const [key, value] of Object.entries(input)) {
      fields.push(`${key}=?`)
      values.push(value)
    }
    if (!fields.length) return false
    fields.push("updated_at=datetime('now')")
    const result = getDatabase().prepare(`UPDATE model_fuse_reverse_yes_signals SET ${fields.join(',')} WHERE id=?`)
      .run(...values, id)
    return result.changes > 0
  }

  releaseLease(id: number, workerId: string, nextActionAt?: string | null) {
    this.ensureTables()
    const result = getDatabase().prepare(`UPDATE model_fuse_reverse_yes_signals
      SET lease_owner=NULL, lease_until=NULL,
        next_action_at=CASE WHEN ? IS NULL THEN next_action_at ELSE ? END,
        updated_at=datetime('now') WHERE id=? AND lease_owner=?`)
      .run(nextActionAt === undefined ? null : '__set__', nextActionAt ?? null, id, workerId)
    return result.changes > 0
  }

  createOrder(input: CreateOrderInput) {
    this.ensureTables()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`INSERT INTO model_fuse_reverse_yes_orders (
      reverse_signal_id, parent_order_id, leg, stage, attempt, side, token_id, status,
      best_bid, best_ask, limit_price, requested_shares, remaining_shares, expiration_at,
      response_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, '{}', ?)`)
      .run(input.signalId, input.parentOrderId ?? null, input.leg, input.stage, input.attempt,
        input.side, input.tokenId, input.bestBid, input.bestAsk, input.limitPrice,
        input.requestedShares, input.requestedShares, input.expirationAt ?? null, now)
    return Number(result.lastInsertRowid)
  }

  updateOrder(id: number, input: UpdateOrderInput) {
    this.ensureTables()
    const fields: string[] = []
    const values: unknown[] = []
    for (const [key, value] of Object.entries(input)) {
      fields.push(`${key}=?`)
      values.push(key === 'response_json' && typeof value !== 'string' ? json(value) : value)
    }
    if (!fields.length) return false
    fields.push("updated_at=datetime('now')")
    const result = getDatabase().prepare(`UPDATE model_fuse_reverse_yes_orders SET ${fields.join(',')} WHERE id=?`)
      .run(...values, id)
    return result.changes > 0
  }

  latestOrder(signalId: number, leg?: ModelFuseReverseYesOrderRow['leg']) {
    this.ensureTables()
    const query = leg
      ? 'SELECT * FROM model_fuse_reverse_yes_orders WHERE reverse_signal_id=? AND leg=? ORDER BY id DESC LIMIT 1'
      : 'SELECT * FROM model_fuse_reverse_yes_orders WHERE reverse_signal_id=? ORDER BY id DESC LIMIT 1'
    return (leg
      ? getDatabase().prepare(query).get(signalId, leg)
      : getDatabase().prepare(query).get(signalId)) as ModelFuseReverseYesOrderRow | undefined
  }

  listOrdersForSignals(signalIds: number[]) {
    this.ensureTables()
    if (!signalIds.length) return [] as ModelFuseReverseYesOrderRow[]
    const placeholders = signalIds.map(() => '?').join(',')
    return getDatabase().prepare(`SELECT * FROM model_fuse_reverse_yes_orders
      WHERE reverse_signal_id IN (${placeholders}) ORDER BY reverse_signal_id DESC, id ASC`)
      .all(...signalIds) as ModelFuseReverseYesOrderRow[]
  }

  totalExitFilled(signalId: number) {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT COALESCE(SUM(filled_shares),0) AS filled
      FROM model_fuse_reverse_yes_orders WHERE reverse_signal_id=? AND leg='exit_sell'`)
      .get(signalId) as { filled: number }
    return row.filled
  }
}

export const modelFuseReverseYesRepository = new ModelFuseReverseYesRepository()
