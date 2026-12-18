import assert from 'node:assert/strict'
import test from 'node:test'
import { dshHistoryGate, dshHistoryQueryCoversTime } from '../weather-analysts/history-gate'
import { historicalWindow, type HistoryPoint } from '../weather-entry/price-history'

const at = Date.parse('2026-12-17T22:23:02Z')
const series = (price = .75): HistoryPoint[] => Array.from({ length: 66 }, (_, i) => ({
  t: Math.floor(at / 1000) - (66 - i) * 60, p: price,
}))

test('DSH requires 30 covered minutes strictly above 65 cents; mechanical 60-minute window is unchanged', () => {
  const equal = series(.65)
  assert.equal(dshHistoryGate(equal, at, at).state, 'fail')
  assert.equal(historicalWindow(equal, at, at).samples, 60)
  assert.equal(historicalWindow(equal, at, at).minimum, .65)
  const points = series()
  points[20].p = .325 // outside DSH's 30-minute prehistory, inside the mechanical hour
  assert.equal(dshHistoryGate(points, at, at).state, 'pass')
  assert.equal(historicalWindow(points, at, at).minimum, .325)
  points[40].p = .325 // the KSFO low is within 30 minutes of the recommendation
  const low = dshHistoryGate(points, at, at)
  assert.equal(low.state, 'fail')
  assert.equal(low.coveredMinutes, 30)
  assert.equal(low.minimumCents, 32.5)
})

test('DSH evaluates raw points as well as checkpoints, rejects missing and stale history', () => {
  const points = series(.6501)
  assert.equal(dshHistoryGate(points, at, at).state, 'pass')
  const rawLow = [...points, { t: Math.floor(at / 1000) - 1, p: .65 }]
  assert.equal(dshHistoryGate(rawLow, at, at).state, 'fail')
  assert.equal(dshHistoryGate([...points, { t: Math.floor(at / 1000), p: .1 }], at, at).state, 'pass')
  assert.equal(dshHistoryGate(points.slice(-10), at, at).state, 'unknown')
  assert.equal(dshHistoryGate(points.slice(0, -5), at, at).state, 'unknown')
  assert.equal(dshHistoryGate(points, at, at - 120_001).state, 'unknown')
  assert.equal(dshHistoryGate(null, at, null, '上游失败').state, 'unknown')
})

test('a history query must include every bucket that completed before dispatch', () => {
  const queryAt = Date.parse('2026-12-17T22:51:58Z')
  const end = Math.ceil(queryAt / 1000)
  assert.equal(dshHistoryQueryCoversTime(end, queryAt), true)
  assert.equal(dshHistoryQueryCoversTime(end, queryAt + 1000), true)
  assert.equal(dshHistoryQueryCoversTime(end, queryAt + 1001), false)
  assert.equal(dshHistoryQueryCoversTime(Math.ceil((queryAt + 2000) / 1000), queryAt + 2000), true)
})
