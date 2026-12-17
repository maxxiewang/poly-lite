import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openArchive, type Period, type Opportunity } from '../sports-arbitrage/archive'
import { readReview } from '../app/sports-arbitrage/review'
import { receiptFor, reviewCounts } from '../app/sports-arbitrage/receipt'

test('history matches only the live receipt for the same market, side, size and confirmed time', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sports-review-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const file = join(dir, 'opportunities.sqlite')
  const db = openArchive(dir)
  const period = {
    market: { id: 10, conditionId: 'a' },
    first: { q: 5, i: 0 },
    firstAt: 100,
    lastAt: 120,
    endAt: null,
  } as Period
  assert.equal(readReview(file)?.receipts, null)
  db.exec(`CREATE TABLE sports_execution(at INTEGER,condition TEXT,state TEXT,predictOk INTEGER,polyOk INTEGER,predictEmpty INTEGER,polyEmpty INTEGER,context TEXT);
    CREATE TABLE live_signals(condition TEXT,detail TEXT);
    INSERT INTO sports_execution VALUES(140,'a','verified',1,1,0,0,'private context')`)
  db.prepare('INSERT INTO live_signals VALUES(?,?)').run(
    'a',
    JSON.stringify({ confirmed: { market: 10, at: 110, quote: { i: 0, q: 5 } } }),
  )
  assert.equal(readReview(file)?.receipts?.[0].confirmedAt, 110)
  db.prepare('UPDATE live_signals SET detail=?').run(
    JSON.stringify({ confirmed: { market: 10, observedAt: 110, at: 125, quote: { i: 0, q: 5 } } }),
  )
  db.close()
  const before = readFileSync(file)
  const review = readReview(file)!
  assert.equal(receiptFor(period, review), '双边足额成交')
  assert.equal(receiptFor({ ...period, market: { ...period.market, id: 11 } }, review), null)
  assert.equal(receiptFor({ ...period, market: { ...period.market, conditionId: 'b' } }, review), null)
  assert.equal(receiptFor({ ...period, first: { ...period.first, i: 1 } }, review), null)
  assert.equal(receiptFor({ ...period, first: { ...period.first, q: 10 } }, review), null)
  assert.equal(receiptFor({ ...period, firstAt: 111 }, review), null)
  assert.equal(receiptFor({ ...period, lastAt: 109 }, review), null)
  assert.equal(receiptFor({ ...period, lastAt: 105, endAt: 110 }, review), null)
  assert.equal(receiptFor({ ...period, lastAt: 105, endAt: 111 }, review), '双边足额成交')
  const r = review.receipts![0]
  assert.equal(
    receiptFor(period, { ...review, receipts: [{ ...r, polyOk: 0, polyEmpty: 1, state: 'review' }] }),
    '仅 Predict 成交',
  )
  assert.equal(receiptFor(period, { ...review, receipts: [{ ...r, polyOk: 0 }] }), '成交待核实')
  const otherSize = { ...period, first: { ...period.first, q: 10 } }
  const items = [{ periods: [otherSize, period] }, { periods: [otherSize] }] as Opportunity[]
  assert.deepEqual(reviewCounts(items, review), { checked: 1, filled: 1 })
  assert.deepEqual(reviewCounts(items, { ...review, receipts: [{ ...r, state: 'review', polyOk: 0 }] }), {
    checked: 1,
    filled: 0,
  })
  assert.deepEqual(reviewCounts(items, { ...review, receipts: [] }), { checked: 0, filled: 0 })
  assert.ok(!JSON.stringify(review).includes('private context'))
  assert.deepEqual(readFileSync(file), before)
})
