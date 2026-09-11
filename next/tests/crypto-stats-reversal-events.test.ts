import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import Database from 'better-sqlite3'

type StatsPayload = {
  success: boolean
  summary?: { execution: { submitted: number } }
  trades?: Array<{ conditionId: string }>
  reversalEvents?: Array<{ conditionId: string; eventType: string; shares: number | null; price: number | null; minPrice: number | null }>
}

function createFixtureDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crypto-stats-reversal-'))
  const dbPath = path.join(dir, 'test.db')
  const database = new Database(dbPath)
  database.exec(`
    CREATE TABLE crypto_15m_threshold_order_attempts (
      attempt_key TEXT PRIMARY KEY, strategy_key TEXT NOT NULL, condition_id TEXT NOT NULL,
      asset TEXT NOT NULL, event_slug TEXT NOT NULL, token_id TEXT NOT NULL, outcome TEXT NOT NULL,
      requested_notional_usd REAL NOT NULL, max_price REAL NOT NULL, status TEXT NOT NULL,
      exchange_order_id TEXT, claimed_at TEXT NOT NULL, submitted_at TEXT
    );
    CREATE TABLE crypto_15m_reversal_events (
      id INTEGER PRIMARY KEY, condition_id TEXT NOT NULL, asset TEXT NOT NULL, strategy_key TEXT NOT NULL,
      event_slug TEXT NOT NULL, token_id TEXT NOT NULL, outcome TEXT NOT NULL, event_type TEXT NOT NULL,
      exchange_order_id TEXT, exchange_trade_id TEXT, shares REAL, price REAL, min_price REAL,
      error TEXT, created_at TEXT NOT NULL
    );
  `)
  database.prepare(`INSERT INTO crypto_15m_threshold_order_attempts (
    attempt_key, strategy_key, condition_id, asset, event_slug, token_id, outcome,
    requested_notional_usd, max_price, status, claimed_at, submitted_at
  ) VALUES ('entry-1', 'crypto_15m_btc_65c_v3_final_reversal', 'market-1', 'BTC',
    'btc-updown-15m-1783698300', 'up-token', 'UP', 1.1, .65, 'submitted',
    '2026-09-11T10:00:00.000Z', '2026-09-11T10:00:00.000Z')`).run()
  const insert = database.prepare(`INSERT INTO crypto_15m_reversal_events (
    condition_id, asset, strategy_key, event_slug, token_id, outcome, event_type,
    exchange_order_id, exchange_trade_id, shares, price, min_price, error, created_at
  ) VALUES (?, 'BTC', 'crypto_15m_btc_65c_v3_final_reversal', 'btc-updown-15m-1783698300',
    'up-token', 'UP', ?, ?, ?, ?, ?, ?, ?)`)
  insert.run('market-1', 'reverse_armed', null, null, null, null, null, '2026-09-11T10:01:00.000Z')
  insert.run('market-1', 'sell_submitted', 'sell-1', null, 1.5, null, .44, '2026-09-11T10:01:01.000Z')
  insert.run('market-1', 'sell_fill', 'sell-1', 'trade-1', 1.25, .61, null, '2026-09-11T10:01:02.000Z')
  insert.run('market-1', 'sell_terminal', 'sell-1', null, 1.25, null, null, '2026-09-11T10:01:03.000Z')
  // A reversal for a market outside this entries page must not make the API
  // response unbounded or appear under the wrong market.
  insert.run('other-market', 'sell_fill', 'sell-other', 'trade-other', 2, .60, null, '2026-09-11T10:02:00.000Z')
  database.close()
  return { dir, dbPath }
}

test('stats returns reverse-liquidation audit beside its visible entry market without changing entry totals', async () => {
  const { dir, dbPath } = createFixtureDatabase()
  process.env.DB_PATH = dbPath
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
  try {
    const { GET } = await import('../app/api/crypto-strategies/stats/route')
    const body = await (await GET(new Request('http://localhost/api/crypto-strategies/stats?page=1&pageSize=50'))).json() as StatsPayload
    assert.equal(body.success, true)
    assert.equal(body.summary?.execution.submitted, 1)
    assert.deepEqual(body.trades?.map((trade) => trade.conditionId), ['market-1'])
    assert.deepEqual(body.reversalEvents?.map((event) => event.eventType), ['reverse_armed', 'sell_submitted', 'sell_fill', 'sell_terminal'])
    const fill = body.reversalEvents?.find((event) => event.eventType === 'sell_fill')
    assert.equal(fill?.conditionId, 'market-1')
    assert.equal(fill?.shares, 1.25)
    assert.equal(fill?.price, .61)
    assert.equal(fill?.minPrice, null)
  } finally {
    globalThis.fetch = originalFetch
    delete process.env.DB_PATH
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
