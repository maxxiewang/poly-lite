import assert from 'node:assert/strict'
import test from 'node:test'

import { tafHighForLocalDate } from '@/services/aviation-taf-forecast-service'
import {
  higherYesGatePassed,
  noLimitAllowed,
  noOrderShares,
  roundHalfUp,
  roundedTargetForBucket,
  shouldSweepNoAsk,
  wuTafAgreement,
} from '@/services/model-agreement-trader/model-agreement-trader-worker'

test('WU is converted with METAR integer rounding and must equal TAF', () => {
  assert.deepEqual(wuTafAgreement(95, 35), {
    wuTemperatureC: 35, wuRoundedC: 35, agreementTemperatureC: 35, targetTemperatureC: 34,
  })
  assert.equal(wuTafAgreement(95, 36), null)
  assert.equal(wuTafAgreement(null, 35), null)
})

test('TAF with multiple TX groups selects only the target local date', () => {
  const raw = 'TAF ZHHH 190000Z 1900/2024 TX35/1907Z TX37/2007Z'
  assert.deepEqual(tafHighForLocalDate(raw, '2026-08-19T00:00:00Z', '2026-08-19', 'Asia/Shanghai'), {
    temperatureC: 35, atUtc: '2026-08-19T07:00:00.000Z',
  })
  assert.deepEqual(tafHighForLocalDate(raw, '2026-08-19T00:00:00Z', '2026-08-20', 'Asia/Shanghai'), {
    temperatureC: 37, atUtc: '2026-08-20T07:00:00.000Z',
  })
})

test('market targets use half-up rounding in the market unit', () => {
  assert.equal(roundHalfUp(32.49), 32)
  assert.equal(roundHalfUp(32.5), 33)
  assert.equal(roundHalfUp(-2.5), -3)
  assert.equal(roundedTargetForBucket(32, 'F'), 90)
  assert.equal(roundedTargetForBucket(32.49, 'C'), 32)
  assert.equal(roundedTargetForBucket(32.5, 'C'), 33)
})

test('NO order sizing keeps five shares unless they cost less than one dollar', () => {
  assert.equal(noOrderShares(0.25), 5)
  assert.equal(noOrderShares(0.20), 5)
  assert.equal(noOrderShares(0.06), 16.67)
  assert.ok(noOrderShares(0.06) * 0.06 >= 1)
})

test('NO execution has no floor and must remain strictly below 95c', () => {
  assert.equal(noLimitAllowed(0), false)
  assert.equal(noLimitAllowed(0.01), true)
  assert.equal(noLimitAllowed(0.949), true)
  assert.equal(noLimitAllowed(0.95), false)
})

test('both next higher temperature YES bids must be strictly above 30c', () => {
  assert.equal(higherYesGatePassed([0.31, 0.35]), true)
  assert.equal(higherYesGatePassed([0.30, 0.35]), false)
  assert.equal(higherYesGatePassed([0.31, 0.30]), false)
  assert.equal(higherYesGatePassed([0.31, null]), false)
})

test('NO ask is swept only after two cancellations and at most a 10c spread', () => {
  assert.equal(shouldSweepNoAsk(1, 0.04), false)
  assert.equal(shouldSweepNoAsk(2, 0.10), true)
  assert.equal(shouldSweepNoAsk(3, 0.10), true)
  assert.equal(shouldSweepNoAsk(2, 0.101), false)
  assert.equal(shouldSweepNoAsk(2, null), false)
})
