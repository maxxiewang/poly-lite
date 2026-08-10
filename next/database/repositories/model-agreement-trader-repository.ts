import getDatabase, { checkpoint } from '../db'

export type ModelAgreementSignalStatus = 'armed' | 'submitting' | 'fak_submitted' | 'gtd_live' | 'executed' | 'invalidated' | 'expired' | 'failed'
export type ModelAgreementOrderStatus = 'pending' | 'live' | 'filled' | 'cancelled' | 'failed' | 'submitted'

export type ModelAgreementSignalRow = {
  id: number
  signal_key: string
  station_icao: string
  city_id: number
  city_name: string
  local_date: string
  inference_id: number
  fusion_prediction_c: number
  metar_prediction_c: number
  target_temperature_c: number
  event_slug: string
  event_title: string
  bucket_label: string
  yes_asset_id: string
  status: ModelAgreementSignalStatus
  invalid_reason: string | null
  last_yes_bid: number | null
  last_yes_ask: number | null
  expires_at: string
  executed_at: string | null
  created_at: string
  updated_at: string
}

export type ModelAgreementOrderRow = {
  id: number
  signal_id: number
  sequence: number
  order_type: 'FAK' | 'GTD'
  status: ModelAgreementOrderStatus
  exchange_order_id: string | null
  yes_bid: number | null
  yes_ask: number | null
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

let initialized = false

function json(value: unknown) {
  return JSON.stringify(value ?? null)
}

class ModelAgreementTraderRepository {
  ensureTables() {
    if (initialized) return
    initialized = true
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS model_agreement_trade_signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_key TEXT NOT NULL UNIQUE,
        station_icao TEXT NOT NULL,
        city_id INTEGER NOT NULL,
        city_name TEXT NOT NULL,
        local_date TEXT NOT NULL,
        inference_id INTEGER NOT NULL,
        fusion_prediction_c REAL NOT NULL,
        metar_prediction_c REAL NOT NULL,
        target_temperature_c REAL NOT NULL,
        event_slug TEXT NOT NULL,
        event_title TEXT NOT NULL,
        bucket_label TEXT NOT NULL,
        yes_asset_id TEXT NOT NULL,
        status TEXT NOT NULL,
        invalid_reason TEXT,
        last_yes_bid REAL,
        last_yes_ask REAL,
        expires_at TEXT NOT NULL,
        executed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_model_agreement_trade_signals_open
        ON model_agreement_trade_signals(station_icao, local_date, status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS model_agreement_trade_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        signal_id INTEGER NOT NULL,
        sequence INTEGER NOT NULL,
        order_type TEXT NOT NULL,
        status TEXT NOT NULL,
        exchange_order_id TEXT,
        yes_bid REAL,
        yes_ask REAL,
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
    `)
  }

  createSignal(input: Omit<ModelAgreementSignalRow, 'id' | 'status' | 'invalid_reason' | 'last_yes_bid' | 'last_yes_ask' | 'executed_at' | 'created_at' | 'updated_at'>) {
    this.ensureTables()
    getDatabase().prepare(`INSERT OR IGNORE INTO model_agreement_trade_signals (
      signal_key, station_icao, city_id, city_name, local_date, inference_id,
      fusion_prediction_c, metar_prediction_c, target_temperature_c,
      event_slug, event_title, bucket_label, yes_asset_id, status, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'armed', ?)`)
      .run(input.signal_key, input.station_icao, input.city_id, input.city_name, input.local_date, input.inference_id,
        input.fusion_prediction_c, input.metar_prediction_c, input.target_temperature_c,
        input.event_slug, input.event_title, input.bucket_label, input.yes_asset_id, input.expires_at)
    checkpoint()
    return this.getSignalByKey(input.signal_key)
  }

  getSignalByKey(signalKey: string) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_signals WHERE signal_key=?`).get(signalKey) as ModelAgreementSignalRow | undefined
  }

  getSignalByAssetForDate(stationIcao: string, localDate: string, yesAssetId: string) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_signals
      WHERE station_icao=? AND local_date=? AND yes_asset_id=?
      ORDER BY id DESC LIMIT 1`).get(stationIcao, localDate, yesAssetId) as ModelAgreementSignalRow | undefined
  }

  getSignal(id: number) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_signals WHERE id=?`).get(id) as ModelAgreementSignalRow | undefined
  }

  listOpenSignals() {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM model_agreement_trade_signals
      WHERE status IN ('armed', 'submitting', 'fak_submitted', 'gtd_live') ORDER BY updated_at ASC`).all() as ModelAgreementSignalRow[]
  }

  refreshSignalInput(id: number, input: Omit<ModelAgreementSignalRow, 'id' | 'status' | 'invalid_reason' | 'last_yes_bid' | 'last_yes_ask' | 'executed_at' | 'created_at' | 'updated_at'>) {
    this.ensureTables()
    getDatabase().prepare(`UPDATE model_agreement_trade_signals SET
      city_id=?, city_name=?, inference_id=?, fusion_prediction_c=?, metar_prediction_c=?,
      target_temperature_c=?, event_slug=?, event_title=?, bucket_label=?, yes_asset_id=?,
      expires_at=?, updated_at=datetime('now')
      WHERE id=? AND status IN ('armed', 'fak_submitted', 'gtd_live')`).run(
      input.city_id, input.city_name, input.inference_id, input.fusion_prediction_c,
      input.metar_prediction_c, input.target_temperature_c, input.event_slug,
      input.event_title, input.bucket_label, input.yes_asset_id, input.expires_at, id,
    )
    checkpoint()
    return this.getSignal(id)
  }

  rearmInvalidatedSignal(id: number, input: Omit<ModelAgreementSignalRow, 'id' | 'status' | 'invalid_reason' | 'last_yes_bid' | 'last_yes_ask' | 'executed_at' | 'created_at' | 'updated_at'>) {
    this.ensureTables()
    const filled = getDatabase().prepare(`SELECT COALESCE(MAX(filled_shares), 0) AS filled
      FROM model_agreement_trade_orders WHERE signal_id=?`).get(id) as { filled: number }
    if (filled.filled > 0) return undefined
    const result = getDatabase().prepare(`UPDATE model_agreement_trade_signals SET
      station_icao=?, city_id=?, city_name=?, local_date=?, inference_id=?,
      fusion_prediction_c=?, metar_prediction_c=?, target_temperature_c=?,
      event_slug=?, event_title=?, bucket_label=?, yes_asset_id=?, expires_at=?,
      status='armed', invalid_reason=NULL, last_yes_bid=NULL, last_yes_ask=NULL,
      updated_at=datetime('now')
      WHERE id=? AND status='invalidated'`).run(
      input.station_icao, input.city_id, input.city_name, input.local_date, input.inference_id,
      input.fusion_prediction_c, input.metar_prediction_c, input.target_temperature_c,
      input.event_slug, input.event_title, input.bucket_label, input.yes_asset_id, input.expires_at, id,
    )
    if (!result.changes) return undefined
    checkpoint()
    return this.getSignal(id)
  }

  hasOtherAssetExposure(signalId: number, stationIcao: string, localDate: string, yesAssetId: string) {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT 1 AS found
      FROM model_agreement_trade_signals signal
      LEFT JOIN model_agreement_trade_orders orders ON orders.signal_id=signal.id
      WHERE signal.id<>? AND signal.station_icao=? AND signal.local_date=? AND signal.yes_asset_id=?
        AND (
          signal.status IN ('submitting', 'fak_submitted', 'gtd_live', 'executed')
          OR COALESCE(orders.filled_shares, 0)>0
          OR orders.status IN ('pending', 'submitted', 'live', 'filled')
        )
      LIMIT 1`).get(signalId, stationIcao, localDate, yesAssetId) as { found: number } | undefined
    return Boolean(row)
  }

  claimOrder(input: {
    signalId: number
    orderType: 'FAK' | 'GTD'
    yesBid: number | null
    yesAsk: number | null
    spread: number | null
    limitPrice?: number | null
    requestedNotionalUsd?: number | null
    requestedShares?: number | null
  }) {
    this.ensureTables()
    const db = getDatabase()
    const claim = db.transaction(() => {
      const claimed = db.prepare(`UPDATE model_agreement_trade_signals
        SET status='submitting', updated_at=datetime('now') WHERE id=? AND status='armed'`).run(input.signalId)
      if (!claimed.changes) return undefined
      const next = db.prepare(`SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence
        FROM model_agreement_trade_orders WHERE signal_id=?`).get(input.signalId) as { sequence: number }
      const result = db.prepare(`INSERT INTO model_agreement_trade_orders (
        signal_id, sequence, order_type, status, yes_bid, yes_ask, spread,
        limit_price, requested_notional_usd, requested_shares
      ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`).run(
        input.signalId, next.sequence, input.orderType, input.yesBid, input.yesAsk,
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
    executedAt?: string | null
  }) {
    this.ensureTables()
    const updates: string[] = []
    const values: unknown[] = []
    if (input.status !== undefined) { updates.push('status=?'); values.push(input.status) }
    if (input.invalidReason !== undefined) { updates.push('invalid_reason=?'); values.push(input.invalidReason) }
    if (input.yesBid !== undefined) { updates.push('last_yes_bid=?'); values.push(input.yesBid) }
    if (input.yesAsk !== undefined) { updates.push('last_yes_ask=?'); values.push(input.yesAsk) }
    if (input.executedAt !== undefined) { updates.push('executed_at=?'); values.push(input.executedAt) }
    if (!updates.length) return
    updates.push("updated_at=datetime('now')")
    getDatabase().prepare(`UPDATE model_agreement_trade_signals SET ${updates.join(', ')} WHERE id=?`).run(...values, id)
    checkpoint()
  }

  createOrder(input: {
    signalId: number
    orderType: 'FAK' | 'GTD'
    yesBid: number | null
    yesAsk: number | null
    spread: number | null
    limitPrice?: number | null
    requestedNotionalUsd?: number | null
    requestedShares?: number | null
  }) {
    this.ensureTables()
    const next = getDatabase().prepare(`SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence FROM model_agreement_trade_orders WHERE signal_id=?`)
      .get(input.signalId) as { sequence: number }
    const result = getDatabase().prepare(`INSERT INTO model_agreement_trade_orders (
      signal_id, sequence, order_type, status, yes_bid, yes_ask, spread,
      limit_price, requested_notional_usd, requested_shares
    ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`)
      .run(input.signalId, next.sequence, input.orderType, input.yesBid, input.yesAsk, input.spread,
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
