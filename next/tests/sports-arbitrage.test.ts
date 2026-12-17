import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateHedge, predictNoAsks } from '../sports-arbitrage/quote'

const sample = {
  netShares: 100, polyAsks: [[.47, 100]], polyFees: { rate: .05, exponent: 1 },
  polyMinShares: 5, predictAsks: [[.5, 110]], predictBps: 200, extraUsd: 0,
  payouts: [[.5, .5]],
} as const

test('opposite asks use YES bids and preserve depth', () => {
  assert.deepEqual(predictNoAsks([[.4, 10], [.48, 5]]), [[.52, 5], [.6, 10]])
})

test('gross up the Predict leg without double-counting its fee', () => {
  const result = estimateHedge(sample)!
  assert.equal(result.positive, true)
  assert.ok(Math.abs(result.predict.gross - 100 / .98) < 1e-9)
  assert.ok(Math.abs(result.worstUsd - .73409184) < 1e-7)
  assert.equal(estimateHedge({ ...sample, polyAsks: [[.48, 100]] })?.positive, false)
  assert.equal(estimateHedge({ ...sample, extraUsd: .74 })?.positive, false)
})

test('insufficient net depth, missing scenarios and invalid fees fail closed', () => {
  assert.equal(estimateHedge({ ...sample, predictAsks: [[.5, 100]] }), null)
  assert.equal(estimateHedge({ ...sample, polyAsks: [[.47, 99]] }), null)
  assert.equal(estimateHedge({ ...sample, payouts: [] }), null)
  assert.equal(estimateHedge({ ...sample, predictBps: NaN }), null)
})

test('walk both books and account for asymmetric void risk', () => {
  const result = estimateHedge({ ...sample, polyAsks: [[.46, 60], [.47, 40]],
    predictAsks: [[.49, 20], [.55, 90]], payouts: [[.5, 0]] })!
  assert.ok(Math.abs(result.predict.net - 100) < 1e-9)
  assert.ok(result.predict.gross < 100 / .98)
  assert.equal(result.worstUsd, 50 - result.totalUsd)
  assert.equal(result.positive, false)
})
