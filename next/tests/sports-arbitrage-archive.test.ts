import { initialFilter, meets, roiLabel } from '../sports-arbitrage/filters'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archivePage, openArchive, latestScan, observations, saveScan } from '../sports-arbitrage/archive'
import type { Snapshot } from '../sports-arbitrage/scan'

function snapshot(at: number, pnl: number | null): Snapshot {
  const quotes =
    pnl === null
      ? []
      : [5, 10, 25, 50, 100, 500].flatMap((q) =>
          [0, 1].map((i) => ({
            i,
            q,
            pnl,
            total: q - pnl,
            positive: pnl > 0,
            predictPrice: 0.5,
            polyPrice: 0.46,
            polyFee: 0.06,
            withheld: 0.1,
          })),
        )
  return {
    at,
    duration: 100,
    calls: { Gamma: 1, CLOB: 1, Predict: 2 },
    errors: {},
    coverage: {
      pages: 1,
      complete: true,
      fetched: 1,
      excluded: 0,
      duplicates: 0,
      books: 1,
      priced: 1,
      both: 1,
      types: [],
      reasons: {},
    },
    rows: [
      {
        id: 123,
        slug: 'nba-home-away',
        conditionId: 'condition',
        tokens: ['a', 'b'],
        polySlug: 'nba-home-away',
        polyFees: { rate: 0.05, exponent: 1 },
        observedAt: at,
        bookTimes: { predict: at, poly: [at, at] },
        exchangeTimes: { predict: at - 20, poly: [at - 30, at - 10] },
        hasBook: true,
        question: 'Home vs Away',
        kind: '胜负',
        labels: ['HA', 'AW'],
        linked: true,
        matched: true,
        delay: 1500,
        bps: 200,
        quotes,
        prices: [0.52, 0.5],
        reason: '',
      },
    ],
  }
}
test('per-direction, per-size archive survives restart, separates gaps and never counts a repeated snapshot twice', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hedge-test-'))
  let db = openArchive(dir)
  try {
    const start = Date.now() - 90000
    for (const [i, pnl] of Array.from([0.1, 0.3, 0.2].entries())) {
      const s = snapshot(start + 10000 * i, pnl)
      saveScan(db, s)
      saveScan(db, s)
    }
    db.close()
    db = openArchive(dir)
    assert.equal(latestScan(db)?.at, start + 20000)
    assert.equal(archivePage(db).total, 12)
    const page = archivePage(db, 1, 'HOME', '胜负', 500)
    assert.equal(page.total, 2)
    const p = page.periods[0]
    assert.equal(p.count, 3)
    assert.deepEqual([p.first.pnl, p.peak, p.last.pnl], [0.1, 0.3, 0.2])
    assert.deepEqual(
      observations(db, p.id, 1).map((o) => o.quote.pnl),
      [0.1, 0.3, 0.2],
    )
    saveScan(db, snapshot(start + 30000, 0))
    assert.equal(archivePage(db).periods[0].state, 'ended')
    saveScan(db, snapshot(start + 40000, 0.1))
    saveScan(db, snapshot(start + 50000, null))
    assert.equal(archivePage(db).periods[0].state, 'gap')
    saveScan(db, snapshot(start + 60000, 0.2))
    assert.equal(archivePage(db).periods[0].state, 'open')
    assert.equal(archivePage(db, 2).periods.length, 16)
    assert.equal(archivePage(db, 1, 'unknown').total, 0)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('thresholds count periods before pagination and apply budget to the selected quote', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arb-profit-'))
  const db = openArchive(dir)
  try {
    const start = Date.now() - 30000
    for (let i = 0; i < 12; i++) {
      saveScan(db, snapshot(start + i * 1000, 1.1554))
      saveScan(db, snapshot(start + i * 1000 + 100, 4))
      saveScan(db, snapshot(start + i * 1000 + 200, 2.5))
      saveScan(db, snapshot(start + i * 1000 + 300, 0))
    }
    const filter = { min: 4, metric: 'usd', budget: 496, basis: 'peak' } as const
    const result = archivePage(db, 2, 'HOME', '胜负', 500, filter)
    assert.deepEqual(result.counts, [24, 24, 24, 24, 0, 0])
    assert.equal(result.total, 24)
    assert.equal(result.periods.length, 4)
    assert.equal(archivePage(db, 1, '', '', 500, { ...filter, budget: 495.99 }).total, 0)
    assert.equal(archivePage(db, 1, '', '', 500, { ...filter, budget: 0, basis: 'first' }).total, 0)
    assert.deepEqual(
      archivePage(db, 1, '', '', 500, { ...filter, budget: 0, basis: 'last' }).counts,
      [24, 24, 0, 0, 0, 0],
    )
    assert.equal(archivePage(db, 1, '', '', 500, { ...filter, metric: 'roi', min: 0.806 }).total, 24)
    assert.equal(archivePage(db, 1, '', '', 500, { ...filter, metric: 'cents', min: 0.806 }).total, 0)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('compare fee-adjusted returns across sizes at the default 4% threshold', () => {
  for (const scale of [1, 0.01]) {
    const quote = { pnl: 21.07698 * scale, total: 478.92302 * scale, q: 500 * scale }
    assert.equal(roiLabel(quote), '+4.40%')
    assert.ok(meets(quote, initialFilter))
    assert.ok(!meets(quote, { ...initialFilter, min: 5 }))
  }
  assert.ok(!meets({ pnl: 4, total: 496, q: 500 }, initialFilter))
})

test('ROI presets count matching periods across all sizes before listing results', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arb-roi-'))
  const db = openArchive(dir)
  try {
    const scan = snapshot(Date.now(), 1)
    for (const quote of scan.rows[0].quotes) {
      quote.pnl = (21.07698 * quote.q) / 500
      quote.total = quote.q - quote.pnl
    }
    saveScan(db, scan)
    for (const basis of ['first', 'peak', 'last'] as const) {
      const filter = { ...initialFilter, basis }
      const result = archivePage(db, 1, '', '', 0, filter)
      assert.deepEqual(result.counts, [12, 12, 12, 12, 0, 0])
      assert.equal(result.periods.length, 12)
      assert.equal(archivePage(db, 1, '', '', 0, { ...filter, min: 5 }).total, 0)
    }
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('legacy observations stay accessible separately and new quotes keep the two source timestamps', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sports-archive-v2-'))
  const db = openArchive(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const now = Date.now()
  saveScan(db, snapshot(now, 0.3))
  const first = archivePage(db, 1, '', '', 100).periods[0]
  const q = observations(db, first.id, 1)[0].quote
  assert.equal(q.predictAt, now - 20)
  assert.equal(q.polyAt, first.first.i === 0 ? now - 10 : now - 30)
  db.prepare("UPDATE periods SET market=json_remove(market,'$.exchangeTimes'),peak=81.46622 WHERE id=?").run(
    first.id,
  )
  assert.equal(archivePage(db, 1, '', '', 100).total, 1)
  const old = archivePage(db, 1, '', '', 100, undefined, true)
  assert.equal(old.total, 1)
  assert.equal(old.periods[0].peak, 81.46622)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM periods').pluck().get(), 12)
})
