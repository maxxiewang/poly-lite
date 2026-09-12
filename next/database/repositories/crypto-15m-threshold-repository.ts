import getDatabase from '../db'

export type CryptoFifteenMinuteOrderStatus = 'claimed' | 'submitted' | 'rejected'
export type CryptoFifteenMinuteAttemptStatus = CryptoFifteenMinuteOrderStatus | 'suppressed_duplicate' | 'suppressed_opposite' | 'uncertain'

export type ClaimCryptoFifteenMinuteOrderInput = {
  asset: 'BTC' | 'ETH'
  strategyKey: string
  conditionId: string
  eventSlug: string
  tokenId: string
  outcome: 'UP' | 'DOWN'
  windowStartAt: string
  windowEndAt: string
  snapshots: unknown
  entry: unknown
  requestedShares: number
  requestedNotionalUsd: number
  maxSpendUsd: number
  /** Signed BUY cap; absent only for pre-existing historical records. */
  executionMaxPrice?: number
  /** Immutable signal threshold. */
  maxPrice: number
}

export type ClaimCryptoFifteenMinuteAttemptInput = ClaimCryptoFifteenMinuteOrderInput & {
  /** Stable per-crossing identity: permits same-direction re-entry, not duplicate submission. */
  attemptKey: string
  monitorKey: string
  checkpointMinute: number
}

export type RecordCryptoFifteenMinuteReversalEventInput = {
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
const json = (value: unknown) => JSON.stringify(value ?? null)

class CryptoFifteenMinuteThresholdRepository {
  ensureTable() {
    if (initialized) return
    const database = getDatabase()
    database.exec(`
      CREATE TABLE IF NOT EXISTS crypto_15m_threshold_orders (
        condition_id TEXT PRIMARY KEY,
        asset TEXT NOT NULL CHECK (asset IN ('BTC','ETH')),
        strategy_key TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        token_id TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('UP','DOWN')),
        window_start_at TEXT NOT NULL,
        window_end_at TEXT NOT NULL,
        snapshots_json TEXT NOT NULL,
        entry_json TEXT NOT NULL,
        requested_shares REAL NOT NULL,
        requested_notional_usd REAL NOT NULL,
        max_spend_usd REAL NOT NULL,
        max_price REAL NOT NULL,
        execution_max_price REAL,
        status TEXT NOT NULL CHECK (status IN ('claimed','submitted','rejected')),
        exchange_order_id TEXT UNIQUE,
        response_json TEXT,
        error TEXT,
        claimed_at TEXT NOT NULL,
        submitted_at TEXT,
        updated_at TEXT NOT NULL
      );
    `)
    const columns = database.prepare('PRAGMA table_info(crypto_15m_threshold_orders)').all() as Array<{ name?: string }>
    if (!columns.some((column) => column.name === 'strategy_key')) {
      database.exec("ALTER TABLE crypto_15m_threshold_orders ADD COLUMN strategy_key TEXT NOT NULL DEFAULT 'legacy_15m_threshold'")
    }
    if (!columns.some((column) => column.name === 'execution_max_price')) {
      database.exec('ALTER TABLE crypto_15m_threshold_orders ADD COLUMN execution_max_price REAL')
    }
    const legacyTable = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='crypto_15m_eth_threshold_orders'").get() as { name?: string } | undefined
    if (legacyTable?.name) {
      database.exec(`INSERT OR IGNORE INTO crypto_15m_threshold_orders (
        condition_id, asset, strategy_key, event_slug, token_id, outcome, window_start_at, window_end_at,
        snapshots_json, entry_json, requested_shares, requested_notional_usd, max_spend_usd,
        max_price, status, exchange_order_id, response_json, error, claimed_at, submitted_at, updated_at
      ) SELECT condition_id, 'ETH', 'crypto_15m_eth_75c_v1', event_slug, token_id, outcome, window_start_at, window_end_at,
        snapshots_json, entry_json, requested_shares, requested_notional_usd, max_spend_usd,
        max_price, status, exchange_order_id, response_json, error, claimed_at, submitted_at, updated_at
      FROM crypto_15m_eth_threshold_orders`)
    }
    database.exec(`CREATE INDEX IF NOT EXISTS idx_crypto_15m_threshold_orders_strategy_window
      ON crypto_15m_threshold_orders(strategy_key, window_start_at, asset)`)
    // The historical table is deliberately left untouched: condition_id was
    // its primary key and therefore represents the old one-order-per-market
    // strategy.  Additive strategies need one immutable row per signal.
    database.exec(`
      CREATE TABLE IF NOT EXISTS crypto_15m_threshold_order_attempts (
        attempt_key TEXT PRIMARY KEY,
        condition_id TEXT NOT NULL,
        asset TEXT NOT NULL CHECK (asset IN ('BTC','ETH')),
        strategy_key TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        monitor_key TEXT NOT NULL,
        checkpoint_minute INTEGER NOT NULL CHECK (checkpoint_minute BETWEEN 1 AND 14),
        token_id TEXT NOT NULL,
        outcome TEXT NOT NULL CHECK (outcome IN ('UP','DOWN')),
        window_start_at TEXT NOT NULL,
        window_end_at TEXT NOT NULL,
        snapshots_json TEXT NOT NULL,
        entry_json TEXT NOT NULL,
        requested_shares REAL NOT NULL,
        requested_notional_usd REAL NOT NULL,
        max_spend_usd REAL NOT NULL,
        max_price REAL NOT NULL,
        execution_max_price REAL,
        status TEXT NOT NULL CHECK (status IN ('claimed','submitted','rejected','suppressed_duplicate','suppressed_opposite','uncertain')),
        exchange_order_id TEXT UNIQUE,
        response_json TEXT,
        error TEXT,
        claimed_at TEXT NOT NULL,
        submitted_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_crypto_15m_attempts_condition_strategy
        ON crypto_15m_threshold_order_attempts(condition_id, strategy_key, status, claimed_at);
      CREATE INDEX IF NOT EXISTS idx_crypto_15m_attempts_strategy_window
        ON crypto_15m_threshold_order_attempts(strategy_key, window_start_at, asset);

      -- A one-entry-hold strategy has a market-wide budget of exactly one
      -- attempt.  Its normal attempt identity includes outcome and crossing
      -- time, which is correct for additive/reversal legs but cannot protect
      -- this rule across a process restart or duplicate Worker instance.
      CREATE TABLE IF NOT EXISTS crypto_15m_single_entry_hold_claims (
        strategy_key TEXT NOT NULL,
        condition_id TEXT NOT NULL,
        attempt_key TEXT NOT NULL UNIQUE,
        state TEXT NOT NULL CHECK (state IN ('claimed', 'control_suppressed')),
        claimed_at TEXT NOT NULL,
        PRIMARY KEY (strategy_key, condition_id)
      );
    `)
    const attemptColumns = database.prepare('PRAGMA table_info(crypto_15m_threshold_order_attempts)').all() as Array<{ name?: string }>
    if (!attemptColumns.some((column) => column.name === 'execution_max_price')) {
      database.exec('ALTER TABLE crypto_15m_threshold_order_attempts ADD COLUMN execution_max_price REAL')
    }
    if (!attemptColumns.some((column) => column.name === 'retry_price')) {
      database.exec('ALTER TABLE crypto_15m_threshold_order_attempts ADD COLUMN retry_price REAL')
    }
    const orderColumns = database.prepare('PRAGMA table_info(crypto_15m_threshold_orders)').all() as Array<{ name?: string }>
    if (!orderColumns.some((column) => column.name === 'retry_price')) {
      database.exec('ALTER TABLE crypto_15m_threshold_orders ADD COLUMN retry_price REAL')
    }
    // Append-only execution evidence for reverse-liquidation. This table is
    // deliberately separate from entry attempts: an entry can fill in pieces,
    // be reversed, and a SELL FAK can partly fill and be retried.
    database.exec(`
      CREATE TABLE IF NOT EXISTS crypto_15m_reversal_events (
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
      CREATE INDEX IF NOT EXISTS idx_crypto_15m_reversal_events_market
        ON crypto_15m_reversal_events(condition_id, strategy_key, created_at);
      CREATE INDEX IF NOT EXISTS idx_crypto_15m_reversal_events_order
        ON crypto_15m_reversal_events(exchange_order_id, created_at);
    `)
    initialized = true
  }

  claim(input: ClaimCryptoFifteenMinuteOrderInput) {
    this.ensureTable()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`INSERT INTO crypto_15m_threshold_orders (
      condition_id, asset, strategy_key, event_slug, token_id, outcome, window_start_at, window_end_at,
      snapshots_json, entry_json, requested_shares, requested_notional_usd, max_spend_usd,
      max_price, execution_max_price, status, claimed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'claimed', ?, ?)
    ON CONFLICT(condition_id) DO NOTHING`).run(
      input.conditionId, input.asset, input.strategyKey, input.eventSlug, input.tokenId, input.outcome, input.windowStartAt, input.windowEndAt,
      json(input.snapshots), json(input.entry), input.requestedShares, input.requestedNotionalUsd,
      input.maxSpendUsd, input.maxPrice, input.executionMaxPrice ?? input.maxPrice, now, now,
    )
    return { claimed: result.changes === 1 }
  }

  markSubmitted(conditionId: string, response: unknown, exchangeOrderId: string | null) {
    this.ensureTable()
    const now = new Date().toISOString()
    return getDatabase().prepare(`UPDATE crypto_15m_threshold_orders
      SET status='submitted', exchange_order_id=?, response_json=?, error=NULL, submitted_at=?, updated_at=?
      WHERE condition_id=? AND status='claimed'`).run(exchangeOrderId, json(response), now, now, conditionId).changes === 1
  }

  recordRetry(conditionId: string, maxPrice: number) {
    this.ensureTable()
    // max_price and entry_json retain the original signal threshold; the
    // retried execution cap goes to retry_price so retries stay distinguishable.
    return getDatabase().prepare(`UPDATE crypto_15m_threshold_orders
      SET retry_price=?, updated_at=? WHERE condition_id=? AND status='claimed'`)
      .run(maxPrice, new Date().toISOString(), conditionId).changes === 1
  }

  markRejected(conditionId: string, error: string) {
    this.ensureTable()
    return getDatabase().prepare(`UPDATE crypto_15m_threshold_orders
      SET status='rejected', error=?, updated_at=? WHERE condition_id=? AND status='claimed'`)
      .run(error, new Date().toISOString(), conditionId).changes === 1
  }

  claimAttempt(input: ClaimCryptoFifteenMinuteAttemptInput) {
    this.ensureTable()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`INSERT INTO crypto_15m_threshold_order_attempts (
      attempt_key, condition_id, asset, strategy_key, event_slug, monitor_key, checkpoint_minute,
      token_id, outcome, window_start_at, window_end_at, snapshots_json, entry_json,
      requested_shares, requested_notional_usd, max_spend_usd, max_price, execution_max_price, status, claimed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'claimed', ?, ?)
    ON CONFLICT(attempt_key) DO NOTHING`).run(
      input.attemptKey, input.conditionId, input.asset, input.strategyKey, input.eventSlug, input.monitorKey, input.checkpointMinute,
      input.tokenId, input.outcome, input.windowStartAt, input.windowEndAt, json(input.snapshots), json(input.entry),
      input.requestedShares, input.requestedNotionalUsd, input.maxSpendUsd, input.maxPrice, input.executionMaxPrice ?? input.maxPrice, now, now,
    )
    return { claimed: result.changes === 1 }
  }

  /**
   * Atomically consumes a one-entry-hold market budget before creating the
   * ordinary crossing audit row.  Unlike `claimAttempt`, this survives a
   * Worker restart and rejects a later opposite-direction crossing from a
   * duplicate process.
   */
  claimSingleEntryHoldAttempt(input: ClaimCryptoFifteenMinuteAttemptInput) {
    this.ensureTable()
    const database = getDatabase()
    const now = new Date().toISOString()
    const claimed = database.transaction(() => {
      const lock = database.prepare(`INSERT INTO crypto_15m_single_entry_hold_claims (
        strategy_key, condition_id, attempt_key, state, claimed_at
      ) VALUES (?, ?, ?, 'claimed', ?)
      ON CONFLICT(strategy_key, condition_id) DO NOTHING`)
        .run(input.strategyKey, input.conditionId, input.attemptKey, now)
      if (lock.changes !== 1) return false
      const attempt = database.prepare(`INSERT INTO crypto_15m_threshold_order_attempts (
        attempt_key, condition_id, asset, strategy_key, event_slug, monitor_key, checkpoint_minute,
        token_id, outcome, window_start_at, window_end_at, snapshots_json, entry_json,
        requested_shares, requested_notional_usd, max_spend_usd, max_price, execution_max_price, status, claimed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'claimed', ?, ?)
      ON CONFLICT(attempt_key) DO NOTHING`).run(
        input.attemptKey, input.conditionId, input.asset, input.strategyKey, input.eventSlug, input.monitorKey, input.checkpointMinute,
        input.tokenId, input.outcome, input.windowStartAt, input.windowEndAt, json(input.snapshots), json(input.entry),
        input.requestedShares, input.requestedNotionalUsd, input.maxSpendUsd, input.maxPrice, input.executionMaxPrice ?? input.maxPrice, now, now,
      )
      return attempt.changes === 1
    })()
    return { claimed }
  }

  /** A paused first signal must also remain consumed after a Worker restart. */
  sealSingleEntryHoldMarket(input: Pick<ClaimCryptoFifteenMinuteAttemptInput, 'strategyKey' | 'conditionId' | 'attemptKey'>) {
    this.ensureTable()
    const result = getDatabase().prepare(`INSERT INTO crypto_15m_single_entry_hold_claims (
      strategy_key, condition_id, attempt_key, state, claimed_at
    ) VALUES (?, ?, ?, 'control_suppressed', ?)
    ON CONFLICT(strategy_key, condition_id) DO NOTHING`)
      .run(input.strategyKey, input.conditionId, input.attemptKey, new Date().toISOString())
    return { sealed: result.changes === 1 }
  }

  recordSuppressedAttempt(input: ClaimCryptoFifteenMinuteAttemptInput, status: 'suppressed_duplicate' | 'suppressed_opposite', error: string) {
    this.ensureTable()
    const now = new Date().toISOString()
    return getDatabase().prepare(`INSERT INTO crypto_15m_threshold_order_attempts (
      attempt_key, condition_id, asset, strategy_key, event_slug, monitor_key, checkpoint_minute,
      token_id, outcome, window_start_at, window_end_at, snapshots_json, entry_json,
      requested_shares, requested_notional_usd, max_spend_usd, max_price, execution_max_price, status, error, claimed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(attempt_key) DO NOTHING`).run(
      input.attemptKey, input.conditionId, input.asset, input.strategyKey, input.eventSlug, input.monitorKey, input.checkpointMinute,
      input.tokenId, input.outcome, input.windowStartAt, input.windowEndAt, json(input.snapshots), json(input.entry),
      input.requestedShares, input.requestedNotionalUsd, input.maxSpendUsd, input.maxPrice, input.executionMaxPrice ?? input.maxPrice, status, error, now, now,
    ).changes === 1
  }

  markAttemptSubmitted(attemptKey: string, response: unknown, exchangeOrderId: string | null) {
    this.ensureTable()
    const now = new Date().toISOString()
    return getDatabase().prepare(`UPDATE crypto_15m_threshold_order_attempts
      SET status='submitted', exchange_order_id=?, response_json=?, error=NULL, submitted_at=?, updated_at=?
      WHERE attempt_key=? AND status='claimed'`).run(exchangeOrderId, json(response), now, now, attemptKey).changes === 1
  }

  recordAttemptRetry(attemptKey: string, maxPrice: number) {
    this.ensureTable()
    return getDatabase().prepare(`UPDATE crypto_15m_threshold_order_attempts
      SET retry_price=?, updated_at=? WHERE attempt_key=? AND status='claimed'`)
      .run(maxPrice, new Date().toISOString(), attemptKey).changes === 1
  }

  markAttemptRejected(attemptKey: string, error: string) {
    this.ensureTable()
    return getDatabase().prepare(`UPDATE crypto_15m_threshold_order_attempts
      SET status='rejected', error=?, updated_at=? WHERE attempt_key=? AND status='claimed'`)
      .run(error, new Date().toISOString(), attemptKey).changes === 1
  }

  /** Keep the direction lock on an ambiguous transport/exchange outcome. */
  markAttemptUncertain(attemptKey: string, error: string) {
    this.ensureTable()
    return getDatabase().prepare(`UPDATE crypto_15m_threshold_order_attempts
      SET status='uncertain', error=?, updated_at=? WHERE attempt_key=? AND status='claimed'`)
      .run(error, new Date().toISOString(), attemptKey).changes === 1
  }

  recordReversalEvent(input: RecordCryptoFifteenMinuteReversalEventInput) {
    this.ensureTable()
    return getDatabase().prepare(`INSERT INTO crypto_15m_reversal_events (
      condition_id, asset, strategy_key, event_slug, token_id, outcome, event_type,
      exchange_order_id, exchange_trade_id, shares, price, min_price, error, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        input.conditionId, input.asset, input.strategyKey, input.eventSlug, input.tokenId, input.outcome, input.eventType,
        input.orderId ?? null, input.tradeId ?? null, input.shares ?? null, input.price ?? null, input.minPrice ?? null,
        input.error ?? null, new Date().toISOString(),
      ).changes === 1
  }
}

export const cryptoFifteenMinuteThresholdRepository = new CryptoFifteenMinuteThresholdRepository()
