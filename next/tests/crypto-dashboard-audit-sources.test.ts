import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import Database from 'better-sqlite3'

// Regression: the dashboard's newest-order audit must show every strategy, not
// only Hourly. It used to filter the 15m tables by one hardcoded strategy key,
// so any row written under a different key (v1/v2/v3) vanished.
function createFixtureDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crypto-dashboard-audit-'))
  const dbPath = path.join(dir, 'test.db')
  const database = new Database(dbPath)
  database.exec(`
    CREATE TABLE crypto_hourly_threshold_order_attempts (
      attempt_key TEXT PRIMARY KEY, strategy_key TEXT NOT NULL, condition_id TEXT NOT NULL, asset TEXT NOT NULL,
      event_slug TEXT NOT NULL, token_id TEXT NOT NULL, outcome TEXT NOT NULL, window_start_at TEXT NOT NULL,
      window_end_at TEXT NOT NULL, snapshot_json TEXT NOT NULL, entry_json TEXT NOT NULL,
      requested_notional_usd REAL NOT NULL, max_spend_usd REAL NOT NULL, max_price REAL NOT NULL,
      status TEXT NOT NULL, exchange_order_id TEXT, response_json TEXT, error TEXT,
      claimed_at TEXT NOT NULL, submitted_at TEXT, updated_at TEXT NOT NULL
    );
    CREATE TABLE crypto_15m_threshold_order_attempts (
      attempt_key TEXT PRIMARY KEY, condition_id TEXT NOT NULL, asset TEXT NOT NULL, strategy_key TEXT NOT NULL,
      event_slug TEXT NOT NULL, monitor_key TEXT NOT NULL, checkpoint_minute INTEGER NOT NULL, token_id TEXT NOT NULL,
      outcome TEXT NOT NULL, window_start_at TEXT NOT NULL, window_end_at TEXT NOT NULL, snapshots_json TEXT NOT NULL,
      entry_json TEXT NOT NULL, requested_shares REAL NOT NULL, requested_notional_usd REAL NOT NULL,
      max_spend_usd REAL NOT NULL, max_price REAL NOT NULL, status TEXT NOT NULL, exchange_order_id TEXT,
      response_json TEXT, error TEXT, claimed_at TEXT NOT NULL, submitted_at TEXT, updated_at TEXT NOT NULL
    );
    CREATE TABLE crypto_15m_threshold_orders (
      condition_id TEXT PRIMARY KEY, asset TEXT NOT NULL, strategy_key TEXT NOT NULL, event_slug TEXT NOT NULL,
      token_id TEXT NOT NULL, outcome TEXT NOT NULL, window_start_at TEXT NOT NULL, window_end_at TEXT NOT NULL,
      snapshots_json TEXT NOT NULL, entry_json TEXT NOT NULL, requested_shares REAL NOT NULL,
      requested_notional_usd REAL NOT NULL, max_spend_usd REAL NOT NULL, max_price REAL NOT NULL,
      status TEXT NOT NULL, exchange_order_id TEXT, response_json TEXT, error TEXT,
      claimed_at TEXT NOT NULL, submitted_at TEXT, updated_at TEXT NOT NULL
    );
    CREATE TABLE crypto_hourly_threshold_orders (
      condition_id TEXT PRIMARY KEY, asset TEXT NOT NULL, event_slug TEXT NOT NULL, token_id TEXT NOT NULL,
      outcome TEXT NOT NULL, window_start_at TEXT NOT NULL, window_end_at TEXT NOT NULL,
      snapshot_json TEXT NOT NULL, entry_json TEXT NOT NULL, requested_notional_usd REAL NOT NULL,
      max_spend_usd REAL NOT NULL, max_price REAL NOT NULL, status TEXT NOT NULL, exchange_order_id TEXT,
      response_json TEXT, error TEXT, claimed_at TEXT NOT NULL, submitted_at TEXT, updated_at TEXT NOT NULL,
      retry_price REAL
    );
  `)
  database.prepare(`INSERT INTO crypto_hourly_threshold_order_attempts
    (attempt_key, strategy_key, condition_id, asset, event_slug, token_id, outcome, window_start_at, window_end_at,
     snapshot_json, entry_json, requested_notional_usd, max_spend_usd, max_price, status, claimed_at, updated_at)
    VALUES ('h1','btc_53m_80c','c-h','BTC','slug-h','t','UP','w','w','{}','{}',1.1,1.1,0.8,'submitted','2026-09-10T14:00:00.000Z','2026-09-10T14:00:00.000Z')`).run()
  const insertAttempt = database.prepare(`INSERT INTO crypto_15m_threshold_order_attempts
    (attempt_key, condition_id, asset, strategy_key, event_slug, monitor_key, checkpoint_minute, token_id, outcome,
     window_start_at, window_end_at, snapshots_json, entry_json, requested_shares, requested_notional_usd,
     max_spend_usd, max_price, status, claimed_at, updated_at)
    VALUES (?,?,?,?,?,?,11,'t','UP','w','w','{}','{}',1.5,1.1,1.1,?,?,?,?)`)
  // A legacy-key attempt and the current-key attempt for the same asset must both surface.
  insertAttempt.run('a-eth-v2', 'c-eth-v2', 'ETH', 'crypto_15m_eth_75c_v2_additive', 'slug-eth-v2', 'monitor', 0.75, 'submitted', '2026-09-10T15:00:00.000Z', '2026-09-10T15:00:00.000Z')
  insertAttempt.run('a-btc-12m70', 'c-btc-12m70', 'BTC', 'crypto_15m_btc_12m_70c_bidirectional_v1', 'slug-btc-12m70', 'bidirectional_reversal_12m', 0.70, 'submitted', '2026-09-10T15:05:00.000Z', '2026-09-10T15:05:00.000Z')
  // Legacy `orders` table row (pre-additive) for ETH.
  database.prepare(`INSERT INTO crypto_15m_threshold_orders
    (condition_id, asset, strategy_key, event_slug, token_id, outcome, window_start_at, window_end_at,
     snapshots_json, entry_json, requested_shares, requested_notional_usd, max_spend_usd, max_price,
     status, claimed_at, updated_at)
    VALUES ('c-eth-legacy','ETH','crypto_15m_eth_75c_v1','slug-eth-legacy','t','UP','w','w','{}','{}',1.4,1.1,1.1,0.75,'submitted','2026-09-10T14:30:00.000Z','2026-09-10T14:30:00.000Z')`).run()
  // Legacy v1 hourly ledger: no strategy_key column at all.
  database.prepare(`INSERT INTO crypto_hourly_threshold_orders
    (condition_id, asset, event_slug, token_id, outcome, window_start_at, window_end_at,
     snapshot_json, entry_json, requested_notional_usd, max_spend_usd, max_price,
     status, claimed_at, submitted_at, updated_at)
    VALUES ('c-hourly-legacy','BTC','slug-hourly-legacy','t','UP','w','w','{}','{}',1.1,1.1,0.8,'submitted','2026-09-10T13:50:00.000Z','2026-09-10T13:50:00.000Z','2026-09-10T13:50:00.000Z')`).run()
  database.close()
  return { dir, dbPath }
}

test('dashboard newest-order audit includes every 15m key and both 15m tables', async () => {
  const { dir, dbPath } = createFixtureDatabase()
  process.env.DB_PATH = dbPath
  const originalLogDir = process.env.LOG_DIR
  process.env.LOG_DIR = dir
  try {
    const { GET } = await import('../app/api/crypto-strategies/dashboard/route')
    const body = await (await GET()).json() as {
      orders: Array<{ auditKey: string; strategyId: string; strategyKey: string | null; strategyName: string; strategyRule: string; asset: string }>
      strategies: Array<{ id: string; summary: { submitted: number } }>
    }
    const byKey = new Map(body.orders.map((order) => [order.auditKey, order]))

    // Every source is represented, newest first.
    assert.deepEqual(body.orders.map((order) => order.strategyId), ['btc_15m', 'eth_15m', 'eth_15m', 'hourly', 'hourly'])
    assert.equal(byKey.get('crypto_15m_threshold_order_attempts:a-eth-v2')?.strategyId, 'eth_15m')
    assert.equal(byKey.get('crypto_15m_threshold_order_attempts:a-eth-v2')?.asset, 'ETH')
    assert.equal(byKey.get('crypto_15m_threshold_order_attempts:a-btc-12m70')?.strategyId, 'btc_15m')
    assert.equal(byKey.get('crypto_15m_threshold_order_attempts:a-btc-12m70')?.strategyKey, 'crypto_15m_btc_12m_70c_bidirectional_v1')
    assert.equal(byKey.get('crypto_15m_threshold_order_attempts:a-btc-12m70')?.strategyName, 'BTC 15m 12m/70c reversal')
    assert.match(byKey.get('crypto_15m_threshold_order_attempts:a-btc-12m70')?.strategyRule ?? '', /12:00 起 \/ 70¢/)
    assert.equal(byKey.get('crypto_15m_threshold_orders:c-eth-legacy')?.strategyId, 'eth_15m')
    assert.equal(byKey.get('crypto_hourly_threshold_order_attempts:h1')?.strategyId, 'hourly')
    assert.equal(byKey.get('crypto_hourly_threshold_orders:c-hourly-legacy')?.strategyId, 'hourly')

    // Per-strategy summary also reflects the full asset-scoped set.
    assert.equal(body.strategies.find((strategy) => strategy.id === 'eth_15m')?.summary.submitted, 2)
    assert.equal(body.strategies.find((strategy) => strategy.id === 'btc_15m')?.summary.submitted, 1)
    assert.equal(body.strategies.find((strategy) => strategy.id === 'hourly')?.summary.submitted, 2)
  } finally {
    if (originalLogDir === undefined) delete process.env.LOG_DIR; else process.env.LOG_DIR = originalLogDir
    delete process.env.DB_PATH
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
