import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import Database from 'better-sqlite3'

// Regression: the legacy hourly ledger (crypto_hourly_threshold_orders) has no
// `strategy_key`, so the stats query used to skip it entirely and Hourly v1
// history never appeared on the statistics page.
function createLegacyHourlyDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crypto-stats-legacy-'))
  const dbPath = path.join(dir, 'test.db')
  const database = new Database(dbPath)
  database.exec(`
    CREATE TABLE crypto_hourly_threshold_orders (
      condition_id TEXT PRIMARY KEY, asset TEXT NOT NULL, event_slug TEXT NOT NULL, token_id TEXT NOT NULL,
      outcome TEXT NOT NULL, window_start_at TEXT NOT NULL, window_end_at TEXT NOT NULL,
      snapshot_json TEXT NOT NULL, entry_json TEXT NOT NULL, requested_notional_usd REAL NOT NULL,
      max_spend_usd REAL NOT NULL, max_price REAL NOT NULL, status TEXT NOT NULL, exchange_order_id TEXT,
      response_json TEXT, error TEXT, claimed_at TEXT NOT NULL, submitted_at TEXT, updated_at TEXT NOT NULL,
      retry_price REAL
    );
  `)
  const insert = database.prepare(`INSERT INTO crypto_hourly_threshold_orders
    (condition_id, asset, event_slug, token_id, outcome, window_start_at, window_end_at,
     snapshot_json, entry_json, requested_notional_usd, max_spend_usd, max_price, status,
     claimed_at, submitted_at, updated_at)
    VALUES (?,?,?,'t','UP','w','w','{}','{}',1.1,1.1,0.8,'submitted',?,?,?)`)
  insert.run('hc-1', 'BTC', 'legacy-hslug-1', '2025-12-01T00:00:00.000Z', '2025-12-01T00:00:00.000Z', '2025-12-01T00:00:00.000Z')
  insert.run('hc-2', 'ETH', 'legacy-hslug-2', '2025-12-02T00:00:00.000Z', '2025-12-02T00:00:00.000Z', '2025-12-02T00:00:00.000Z')
  database.close()
  return { dir, dbPath }
}

test('stats includes the legacy hourly ledger without a strategy_key column', async () => {
  const { dir, dbPath } = createLegacyHourlyDatabase()
  process.env.DB_PATH = dbPath
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(String(input))
    const slugs = (url.searchParams.get('slug') ?? '').split(',').filter(Boolean)
    return new Response(JSON.stringify(slugs.map((slug) => ({ slug, markets: [{ outcomes: '["Up","Down"]', outcomePrices: '["1","0"]' }] }))), { status: 200 })
  }) as typeof fetch
  try {
    const { GET } = await import('../app/api/crypto-strategies/stats/route')
    const body = await (await GET(new Request('http://localhost/api/crypto-strategies/stats?page=1&pageSize=50'))).json() as {
      legs: Array<{ strategyKey: string; strategyId: string | null; asset: string; execution: { submitted: number } }>
      strategies: Array<{ id: string; execution: { submitted: number } }>
      summary: { execution: { submitted: number } }
      trades: Array<{ strategyKey: string }>
    }
    const legacy = body.legs.find((leg) => leg.strategyKey === 'hourly_v1')
    assert.ok(legacy, `expected an hourly_v1 leg, got ${JSON.stringify(body.legs.map((leg) => leg.strategyKey))}`)
    assert.equal(legacy?.strategyId, 'hourly')
    assert.equal(legacy?.execution.submitted, 2)
    assert.equal(body.strategies.find((group) => group.id === 'hourly')?.execution.submitted, 2)
    assert.equal(body.summary.execution.submitted, 2)
    assert.equal(body.trades.filter((trade) => trade.strategyKey === 'hourly_v1').length, 2)
  } finally {
    globalThis.fetch = originalFetch
    delete process.env.DB_PATH
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
