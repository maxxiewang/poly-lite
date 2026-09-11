import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import Database from 'better-sqlite3'

const ORDER_COUNT = 260 // > the old 200-slug cap, so the cap cannot silently truncate
const PAGE_SIZE = 50

type StatsPayload = {
  success: boolean
  pagination?: { page: number; pageSize: number; total: number; totalPages: number }
  resolution?: { requestedSlugs: number; resolvedSlugs: number; unresolvedSlugs: number; scopeTradeCount: number }
  summary?: { execution: { submitted: number }; performance: { settled: number; wins: number; losses: number; totalProfitUsd: number } }
  legs?: Array<{ strategyKey: string; performance: { settled: number } }>
  trades?: Array<{ conditionId: string; outcome: string }>
}

function createFixtureDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crypto-stats-pagination-'))
  const dbPath = path.join(dir, 'test.db')
  const database = new Database(dbPath)
  database.exec(`
    CREATE TABLE crypto_hourly_threshold_order_attempts (
      attempt_key TEXT PRIMARY KEY,
      strategy_key TEXT NOT NULL,
      condition_id TEXT NOT NULL,
      asset TEXT NOT NULL,
      event_slug TEXT NOT NULL,
      token_id TEXT NOT NULL,
      outcome TEXT NOT NULL,
      requested_notional_usd REAL NOT NULL,
      max_price REAL NOT NULL,
      status TEXT NOT NULL,
      exchange_order_id TEXT,
      claimed_at TEXT NOT NULL,
      submitted_at TEXT
    )
  `)
  const insert = database.prepare(`
    INSERT INTO crypto_hourly_threshold_order_attempts
      (attempt_key, strategy_key, condition_id, asset, event_slug, token_id, outcome,
       requested_notional_usd, max_price, status, exchange_order_id, claimed_at, submitted_at)
    VALUES (?, 'btc_53m_80c', ?, 'BTC', ?, 'token', 'UP', 1.0, 0.8, 'submitted', NULL, ?, ?)
  `)
  for (let index = 0; index < ORDER_COUNT; index++) {
    const won = index % 2 === 0
    const slug = `slug-${won ? 'up' : 'down'}-${index}`
    const submittedAt = new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString()
    insert.run(`attempt-${index}`, `condition-${index}`, slug, submittedAt, submittedAt)
  }
  database.close()
  return { dir, dbPath }
}

function mockResolutionFetch() {
  const requestedSlugs = new Set<string>()
  let requestCount = 0
  const fetchImpl = (async (input: Parameters<typeof fetch>[0]) => {
    requestCount++
    const url = new URL(String(input))
    const slugs = (url.searchParams.get('slug') ?? '').split(',').filter(Boolean)
    const events = slugs.map((slug) => {
      requestedSlugs.add(slug)
      const upWins = slug.includes('-up-')
      return {
        slug,
        markets: [{ outcomes: '["Up","Down"]', outcomePrices: upWins ? '["1","0"]' : '["0","1"]' }],
      }
    })
    return new Response(JSON.stringify(events), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  return { fetchImpl, requestedSlugs, requestCount: () => requestCount }
}

async function callStats(page: number) {
  const { GET } = await import('../app/api/crypto-strategies/stats/route')
  const request = new Request(`http://localhost/api/crypto-strategies/stats?page=${page}&pageSize=${PAGE_SIZE}`)
  const response = await GET(request)
  assert.equal(response.status, 200)
  return (await response.json()) as StatsPayload
}

test('stats route paginates the trade list while keeping the summary global', async () => {
  const { dir, dbPath } = createFixtureDatabase()
  process.env.DB_PATH = dbPath
  const originalFetch = globalThis.fetch
  const { fetchImpl, requestedSlugs, requestCount } = mockResolutionFetch()
  globalThis.fetch = fetchImpl
  try {
    const page1 = await callStats(1)
    assert.equal(page1.success, true)

    // The trade list (成交明细) is paginated at 50 per page.
    assert.deepEqual(page1.pagination, { page: 1, pageSize: PAGE_SIZE, total: ORDER_COUNT, totalPages: 6 })
    assert.equal(page1.trades?.length, PAGE_SIZE)

    // Summary and strategy legs stay global; a later page must not shrink them.
    assert.equal(page1.summary?.performance.settled, ORDER_COUNT)
    assert.equal(page1.summary?.performance.wins, ORDER_COUNT / 2)
    assert.equal(page1.summary?.performance.losses, ORDER_COUNT / 2)
    assert.equal(page1.summary?.execution.submitted, ORDER_COUNT)
    assert.equal(page1.legs?.length, 1)
    assert.equal(page1.legs?.[0]?.performance.settled, ORDER_COUNT)

    // Every distinct slug is resolved; the old 200-slug cap must not truncate.
    assert.equal(page1.resolution?.requestedSlugs, ORDER_COUNT)
    assert.equal(page1.resolution?.resolvedSlugs, ORDER_COUNT)
    assert.equal(page1.resolution?.unresolvedSlugs, 0)
    assert.equal(page1.resolution?.scopeTradeCount, ORDER_COUNT)
    assert.equal(requestedSlugs.size, ORDER_COUNT)
    const requestsAfterFirstPage = requestCount()
    assert.ok(requestsAfterFirstPage > 0)

    const page3 = await callStats(3)
    assert.equal(page3.pagination?.page, 3)
    assert.equal(page3.trades?.length, PAGE_SIZE)
    assert.equal(page3.summary?.performance.settled, ORDER_COUNT)
    assert.equal(requestCount(), requestsAfterFirstPage)

    const lastPage = await callStats(6)
    assert.equal(lastPage.trades?.length, ORDER_COUNT - PAGE_SIZE * 5)
    assert.equal(lastPage.summary?.performance.settled, ORDER_COUNT)

    // An out-of-range page clamps instead of returning an empty list.
    const clamped = await callStats(99)
    assert.equal(clamped.pagination?.page, 6)
    assert.equal(clamped.trades?.length, ORDER_COUNT - PAGE_SIZE * 5)
  } finally {
    globalThis.fetch = originalFetch
    fs.rmSync(dir, { recursive: true, force: true })
    delete process.env.DB_PATH
  }
})
