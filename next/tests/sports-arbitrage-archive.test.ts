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
