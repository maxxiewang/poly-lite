import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import settings from '../sports-arbitrage/trial.json'
import { createTrial } from '../sports-arbitrage/trial'
import { priceMarket, coverageOf, type Snapshot } from '../sports-arbitrage/scan'

const config = {
  ...settings,
  maxPerGame: 3,
  maxRolling24h: 6,
  gameCooldownMs: 300000,
  globalCooldownMs: 30000,
  maxTotalUsd: 5,
  minRoiPercent: 5.12,
  minWaitMs: 3000,
  maxBookAgeMs: 2000,
  maxSkewMs: 500,
}
const feed = {
  connected: 1,
  connections: 1,
  target: 1,
  books: 1,
  updates: 1,
  retries: 0,
  last: 1,
  failures: 0,
}
function snapshot(
  at: number,
  price = 0.43,
  slug = 'nba-sas-cle-2026-12-15',
  polyAt = at,
  depth = 200,
): Snapshot {
  const row = priceMarket(
    {
      id: 1,
      slug,
      conditionId: 'id',
      matched: true,
      linked: true,
      question: 'O/U 225.5',
      kind: '大小分',
      tokens: ['u', 'o'],
      labels: ['Under', 'Over'],
      polyFees: { rate: 0.05, exponent: 1 },
      bps: 200,
    },
    { book: { marketId: 1, asks: [[price, depth]], bids: [] }, at },
    new Map([
      [
        'o',
        { at: polyAt, book: { min_order_size: '5', asset_id: 'o', asks: [{ price: '0.5', size: '200' }] } },
      ],
    ]),
    at,
    true,
  )
  return {
    at,
    rows: [row],
    duration: 0,
    errors: {},
    calls: { Predict: 1, CLOB: 1, Gamma: 1 },
    coverage: { ...coverageOf([row]), complete: true, pages: 1, fetched: 1, excluded: 0, duplicates: 0 },
    live: { predict: feed, poly: feed, catalogAt: at, calculations: 1 },
  }
}
test('five dollar cap uses net shares and a new market can qualify after the same-game cooldown', () => {
  const db = new Database(':memory:')
  try {
    const a = createTrial(db, config)
    assert.equal(a(snapshot(1000)).pending, 1)
    assert.equal(a(snapshot(3000)).recent.length, 0)
    const r = a(snapshot(5000)).recent[0]
    assert.equal(r.confirmed.quote.q, 5)
    assert.equal(r.confirmed.quote.total.toFixed(5), '4.75638')
    assert.equal(r.confirmed.quote.pnl.toFixed(5), '0.24362')
    const b = createTrial(db, config)
    assert.deepEqual(b(snapshot(6000)).recent, [r])
    const other = (at: number) => {
      const s = snapshot(at)
      s.rows[0].conditionId = 'other'
      return s
    }
    assert.equal(b(other(304999)).pending, 0)
    assert.equal(b(snapshot(305000)).pending, 0)
    assert.equal(b(other(305000)).pending, 1)
    b(other(307000))
    const confirmed = b(other(309000))
    assert.equal(confirmed.recent.length, 2)
    assert.equal(confirmed.games[0].count, 2)
  } finally {
    db.close()
  }
})
test('raising the budget selects a larger eligible quote but never scales beyond book depth', () => {
  const db = new Database(':memory:')
  try {
    const a = createTrial(db, { ...config, maxTotalUsd: 10 })
    assert.equal(a(snapshot(1000)).pending, 2)
    a(snapshot(3000))
    const q = a(snapshot(5000)).recent[0].confirmed.quote
    assert.equal(q.q, 10)
    assert.ok(q.total <= 10)
  } finally {
    db.close()
  }
})
test('paper trial rejects rounded-up ROI, stale or missing confirmations and invalid limits', () => {
  const db = new Database(':memory:')
  try {
    assert.throws(() => createTrial(db, { ...config, mode: 'live' }))
    assert.throws(() => createTrial(db, { ...config, maxTotalUsd: 0 }))
    assert.equal(createTrial(db, { ...config, maxTotalUsd: 4.75 })(snapshot(1000)).pending, 0)
    const a = createTrial(db, config)
    assert.equal(a(snapshot(1000, 0.43003)).pending, 0)
    assert.equal(a(snapshot(3000)).pending, 1)
    assert.equal(a(snapshot(5000, 0.43, undefined, 3000)).pending, 0)
    assert.equal(a(snapshot(7000)).recent.length, 0)
    const delayed = snapshot(9000)
    delayed.rows[0].delay = 6000
    a(delayed)
    delayed.at = 11000
    assert.equal(a(delayed).recent.length, 0)
    assert.equal(a({ ...snapshot(13000), errors: { Predict: 'gap' } }).pending, 0)
    assert.equal(a(snapshot(15000)).recent.length, 0)
  } finally {
    db.close()
  }
})

test('thin Predict depth after fee withholding excludes the larger size at confirmation', () => {
  const db = new Database(':memory:')
  try {
    const run = createTrial(db, { ...config, maxTotalUsd: 10 })
    assert.equal(run(snapshot(1000)).pending, 2)
    run(snapshot(3000))
    const result = run(snapshot(5000, 0.43, undefined, 5000, 10))
    assert.equal(result.recent.length, 1)
    assert.equal(result.recent[0].confirmed.quote.q, 5)
  } finally {
    db.close()
  }
})

test('when several lines qualify at once only the largest rechecked profit consumes a slot', () => {
  const db = new Database(':memory:')
  try {
    const run = createTrial(db, config)
    const lines = (at: number) => {
      const s = snapshot(at)
      s.rows.push({ ...snapshot(at, 0.42).rows[0], id: 2, conditionId: 'second', question: 'O/U 226.5' })
      return s
    }
    assert.equal(run(lines(1000)).pending, 2)
    run(lines(3000))
    const result = run(lines(5000))
    assert.equal(result.recent.length, 1)
    assert.equal(result.recent[0].confirmed.condition, 'second')
    assert.equal(run(lines(7000)).pending, 0)
  } finally {
    db.close()
  }
})
