import getDatabase from '../db'

export type CryptoHourlyThresholdOrderStatus = 'claimed' | 'submitted' | 'rejected'

export type CryptoHourlyThresholdOrderRow = {
  condition_id: string
  asset: 'BTC' | 'ETH'
  event_slug: string
  token_id: string
  outcome: 'UP' | 'DOWN'
  window_start_at: string
  window_end_at: string
  snapshot_json: string
  entry_json: string
  requested_notional_usd: number
  max_spend_usd: number
  max_price: number
  status: CryptoHourlyThresholdOrderStatus
  exchange_order_id: string | null
  response_json: string | null
  error: string | null
  claimed_at: string
  submitted_at: string | null
  updated_at: string
}

export type ClaimCryptoHourlyThresholdOrderInput = {
  conditionId: string
  asset: 'BTC' | 'ETH'
  eventSlug: string
  tokenId: string
  outcome: 'UP' | 'DOWN'
  windowStartAt: string
  windowEndAt: string
  snapshot: unknown
  entry: unknown
  requestedNotionalUsd: number
  maxSpendUsd: number
  maxPrice: number
}

export type ClaimCryptoHourlyThresholdAttemptInput = Omit<ClaimCryptoHourlyThresholdOrderInput, 'conditionId'> & {
  attemptKey: string
  conditionId: string
  strategyKey: string
}

export type RecordCryptoHourlyReversalEventInput = {
  asset: 'BTC' | 'ETH'
  strategyKey: string
  conditionId: string
  eventSlug: string
  tokenId: string
  outcome: 'UP' | 'DOWN'
  eventType: string
  orderId?: string | null
  tradeId?: string | null
  shares?: number | null
  price?: number | null
  minPrice?: number | null
  error?: string | null
}

let initialized = false

function json(value: unknown) {
  return JSON.stringify(value ?? null)
}

class CryptoHourlyThresholdRepository {
  ensureTable() {
    if (initialized) return
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS crypto_hourly_threshold_orders (
        condition_id TEXT PRIMARY KEY,
        asset TEXT NOT NULL CHECK (asset IN ('BTC','ETH')),
        event_slug TEXT NOT NULL,
        token_id TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('UP','DOWN')),
        window_start_at TEXT NOT NULL,
        window_end_at TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        entry_json TEXT NOT NULL,
        requested_notional_usd REAL NOT NULL,
        max_spend_usd REAL NOT NULL,
        max_price REAL NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('claimed','submitted','rejected')),
        exchange_order_id TEXT UNIQUE,
        response_json TEXT,
        error TEXT,
        claimed_at TEXT NOT NULL,
        submitted_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_crypto_hourly_threshold_orders_window
        ON crypto_hourly_threshold_orders(window_start_at, asset);
      CREATE INDEX IF NOT EXISTS idx_crypto_hourly_threshold_orders_status
        ON crypto_hourly_threshold_orders(status, updated_at);

      -- v2 preserves the v1 one-entry ledger for historical audit while
      -- allowing independently configured hourly legs in one market.
      CREATE TABLE IF NOT EXISTS crypto_hourly_threshold_order_attempts (
        attempt_key TEXT PRIMARY KEY,
        strategy_key TEXT NOT NULL,
        condition_id TEXT NOT NULL,
        asset TEXT NOT NULL CHECK (asset IN ('BTC','ETH')),
        event_slug TEXT NOT NULL,
        token_id TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('UP','DOWN')),
        window_start_at TEXT NOT NULL,
        window_end_at TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        entry_json TEXT NOT NULL,
        requested_notional_usd REAL NOT NULL,
        max_spend_usd REAL NOT NULL,
        max_price REAL NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('claimed','submitted','rejected')),
        exchange_order_id TEXT UNIQUE,
        response_json TEXT,
        error TEXT,
        claimed_at TEXT NOT NULL,
        submitted_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(condition_id, strategy_key)
      );
      CREATE INDEX IF NOT EXISTS idx_crypto_hourly_threshold_attempts_window
        ON crypto_hourly_threshold_order_attempts(window_start_at, asset, strategy_key);
      CREATE INDEX IF NOT EXISTS idx_crypto_hourly_threshold_attempts_status
        ON crypto_hourly_threshold_order_attempts(status, updated_at);

      -- Execution evidence for reverse liquidation. Entry attempts remain in
      -- their own immutable ledger because an entry may fill in pieces and
      -- then be sold over one or more FAKs.
      CREATE TABLE IF NOT EXISTS crypto_hourly_reversal_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        condition_id TEXT NOT NULL,
        asset TEXT NOT NULL CHECK (asset IN ('BTC','ETH')),
        strategy_key TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        token_id TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('UP','DOWN')),
        event_type TEXT NOT NULL,
        exchange_order_id TEXT,
        exchange_trade_id TEXT,
        shares REAL,
        price REAL,
        min_price REAL,
        error TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_crypto_hourly_reversal_events_market
        ON crypto_hourly_reversal_events(condition_id, strategy_key, created_at);
      CREATE INDEX IF NOT EXISTS idx_crypto_hourly_reversal_events_order
        ON crypto_hourly_reversal_events(exchange_order_id, created_at);
    `)
    const orderColumns = getDatabase().prepare('PRAGMA table_info(crypto_hourly_threshold_orders)').all() as Array<{ name?: string }>
    if (!orderColumns.some((column) => column.name === 'retry_price')) {
      getDatabase().exec('ALTER TABLE crypto_hourly_threshold_orders ADD COLUMN retry_price REAL')
    }
    const attemptColumns = getDatabase().prepare('PRAGMA table_info(crypto_hourly_threshold_order_attempts)').all() as Array<{ name?: string }>
    if (!attemptColumns.some((column) => column.name === 'retry_price')) {
      getDatabase().exec('ALTER TABLE crypto_hourly_threshold_order_attempts ADD COLUMN retry_price REAL')
    }
    initialized = true
  }

  /** Atomic, durable one-entry claim for a market condition. Never reclaims after a restart. */
  claim(input: ClaimCryptoHourlyThresholdOrderInput) {
    this.ensureTable()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`INSERT INTO crypto_hourly_threshold_orders (
      condition_id, asset, event_slug, token_id, outcome, window_start_at, window_end_at,
      snapshot_json, entry_json, requested_notional_usd, max_spend_usd, max_price,
      status, claimed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'claimed', ?, ?)
    ON CONFLICT(condition_id) DO NOTHING`)
      .run(
        input.conditionId, input.asset, input.eventSlug, input.tokenId, input.outcome,
        input.windowStartAt, input.windowEndAt, json(input.snapshot), json(input.entry),
        input.requestedNotionalUsd, input.maxSpendUsd, input.maxPrice, now, now,
      )
    return { claimed: result.changes === 1, row: this.get(input.conditionId) }
  }

  markSubmitted(conditionId: string, response: unknown, exchangeOrderId: string | null) {
    this.ensureTable()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`UPDATE crypto_hourly_threshold_orders
      SET status='submitted', exchange_order_id=?, response_json=?, error=NULL,
        submitted_at=?, updated_at=?
      WHERE condition_id=? AND status='claimed'`)
      .run(exchangeOrderId, json(response), now, now, conditionId)
    return result.changes === 1
  }

  markRejected(conditionId: string, error: string, response?: unknown) {
    this.ensureTable()
    const result = getDatabase().prepare(`UPDATE crypto_hourly_threshold_orders
      SET status='rejected', error=?, response_json=COALESCE(?, response_json), updated_at=?
      WHERE condition_id=? AND status='claimed'`)
      .run(error, response === undefined ? null : json(response), new Date().toISOString(), conditionId)
    return result.changes === 1
  }

  get(conditionId: string) {
    this.ensureTable()
    return getDatabase().prepare('SELECT * FROM crypto_hourly_threshold_orders WHERE condition_id=?')
      .get(conditionId) as CryptoHourlyThresholdOrderRow | undefined
  }

  /** Durable idempotency for one configured additive leg, not the whole market. */
  claimAttempt(input: ClaimCryptoHourlyThresholdAttemptInput) {
    this.ensureTable()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`INSERT INTO crypto_hourly_threshold_order_attempts (
      attempt_key, strategy_key, condition_id, asset, event_slug, token_id, outcome,
      window_start_at, window_end_at, snapshot_json, entry_json,
      requested_notional_usd, max_spend_usd, max_price, status, claimed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'claimed', ?, ?)
    ON CONFLICT(condition_id, strategy_key) DO NOTHING`)
      .run(
        input.attemptKey, input.strategyKey, input.conditionId, input.asset, input.eventSlug, input.tokenId, input.outcome,
        input.windowStartAt, input.windowEndAt, json(input.snapshot), json(input.entry),
        input.requestedNotionalUsd, input.maxSpendUsd, input.maxPrice, now, now,
      )
    return { claimed: result.changes === 1, row: this.getAttempt(input.attemptKey) }
  }

  markAttemptSubmitted(attemptKey: string, response: unknown, exchangeOrderId: string | null) {
    this.ensureTable()
    const now = new Date().toISOString()
    return getDatabase().prepare(`UPDATE crypto_hourly_threshold_order_attempts
      SET status='submitted', exchange_order_id=?, response_json=?, error=NULL, submitted_at=?, updated_at=?
      WHERE attempt_key=? AND status='claimed'`)
      .run(exchangeOrderId, json(response), now, now, attemptKey).changes === 1
  }

  /** Preserve the signal cap in max_price; record only the fresh retry cap here. */
  recordAttemptRetry(attemptKey: string, retryPrice: number) {
    this.ensureTable()
    return getDatabase().prepare(`UPDATE crypto_hourly_threshold_order_attempts
      SET retry_price=?, updated_at=? WHERE attempt_key=? AND status='claimed'`)
      .run(retryPrice, new Date().toISOString(), attemptKey).changes === 1
  }

  recordReversalEvent(input: RecordCryptoHourlyReversalEventInput) {
    this.ensureTable()
    return getDatabase().prepare(`INSERT INTO crypto_hourly_reversal_events (
      condition_id, asset, strategy_key, event_slug, token_id, outcome, event_type,
      exchange_order_id, exchange_trade_id, shares, price, min_price, error, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        input.conditionId, input.asset, input.strategyKey, input.eventSlug, input.tokenId, input.outcome, input.eventType,
        input.orderId ?? null, input.tradeId ?? null, input.shares ?? null, input.price ?? null,
        input.minPrice ?? null, input.error ?? null, new Date().toISOString(),
      ).changes === 1
  }

  markAttemptRejected(attemptKey: string, error: string, response?: unknown) {
    this.ensureTable()
    return getDatabase().prepare(`UPDATE crypto_hourly_threshold_order_attempts
      SET status='rejected', error=?, response_json=COALESCE(?, response_json), updated_at=?
      WHERE attempt_key=? AND status='claimed'`)
      .run(error, response === undefined ? null : json(response), new Date().toISOString(), attemptKey).changes === 1
  }

  getAttempt(attemptKey: string) {
    this.ensureTable()
    return getDatabase().prepare('SELECT * FROM crypto_hourly_threshold_order_attempts WHERE attempt_key=?')
      .get(attemptKey)
  }
}

export const cryptoHourlyThresholdRepository = new CryptoHourlyThresholdRepository()
