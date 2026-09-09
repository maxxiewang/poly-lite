import getDatabase from '../db'

export type CryptoFifteenMinuteOrderStatus = 'claimed' | 'submitted' | 'rejected'

export type ClaimCryptoFifteenMinuteOrderInput = {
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
  maxPrice: number
}

let initialized = false
const json = (value: unknown) => JSON.stringify(value ?? null)

class CryptoFifteenMinuteThresholdRepository {
  ensureTable() {
    if (initialized) return
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS crypto_15m_eth_threshold_orders (
        condition_id TEXT PRIMARY KEY,
        asset TEXT NOT NULL CHECK (asset = 'ETH'),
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
        status TEXT NOT NULL CHECK (status IN ('claimed','submitted','rejected')),
        exchange_order_id TEXT UNIQUE,
        response_json TEXT,
        error TEXT,
        claimed_at TEXT NOT NULL,
        submitted_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_crypto_15m_eth_threshold_orders_window
        ON crypto_15m_eth_threshold_orders(window_start_at);
    `)
    initialized = true
  }

  claim(input: ClaimCryptoFifteenMinuteOrderInput) {
    this.ensureTable()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`INSERT INTO crypto_15m_eth_threshold_orders (
      condition_id, asset, event_slug, token_id, outcome, window_start_at, window_end_at,
      snapshots_json, entry_json, requested_shares, requested_notional_usd, max_spend_usd,
      max_price, status, claimed_at, updated_at
    ) VALUES (?, 'ETH', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'claimed', ?, ?)
    ON CONFLICT(condition_id) DO NOTHING`).run(
      input.conditionId, input.eventSlug, input.tokenId, input.outcome, input.windowStartAt, input.windowEndAt,
      json(input.snapshots), json(input.entry), input.requestedShares, input.requestedNotionalUsd,
      input.maxSpendUsd, input.maxPrice, now, now,
    )
    return { claimed: result.changes === 1 }
  }

  markSubmitted(conditionId: string, response: unknown, exchangeOrderId: string | null) {
    this.ensureTable()
    const now = new Date().toISOString()
    return getDatabase().prepare(`UPDATE crypto_15m_eth_threshold_orders
      SET status='submitted', exchange_order_id=?, response_json=?, error=NULL, submitted_at=?, updated_at=?
      WHERE condition_id=? AND status='claimed'`).run(exchangeOrderId, json(response), now, now, conditionId).changes === 1
  }

  markRejected(conditionId: string, error: string) {
    this.ensureTable()
    return getDatabase().prepare(`UPDATE crypto_15m_eth_threshold_orders
      SET status='rejected', error=?, updated_at=? WHERE condition_id=? AND status='claimed'`)
      .run(error, new Date().toISOString(), conditionId).changes === 1
  }
}

export const cryptoFifteenMinuteThresholdRepository = new CryptoFifteenMinuteThresholdRepository()
