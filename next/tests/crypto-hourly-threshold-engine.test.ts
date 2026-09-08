import assert from 'node:assert/strict'
import test from 'node:test'

import { CryptoHourlyThresholdEngine, type CryptoHourlyMarket } from '../services/crypto-hourly/threshold-engine'

const START = Date.UTC(2026, 8, 8, 14, 0, 0)
const SNAPSHOT = START + 48 * 60_000

function market(): CryptoHourlyMarket {
  return {
    asset: 'BTC',
    eventSlug: 'bitcoin-up-or-down-example',
    conditionId: '0xexample',
    windowStartMs: START,
    windowEndMs: START + 60 * 60_000,
    upTokenId: 'up-token',
    downTokenId: 'down-token',
    minOrderSize: 5,
  }
}

function engine() {
  return new CryptoHourlyThresholdEngine(market(), { snapshotMinute: 48, targetPrice: 0.6 })
}

test('pre-48-minute prices cannot create an entry', () => {
  const subject = engine()
  subject.updateAsk('UP', 0.6, START + 47 * 60_000)
  subject.updateAsk('DOWN', 0.4, START + 47 * 60_000)

  assert.equal(subject.advance(START + 47 * 60_000), null)
  assert.equal(subject.advance(SNAPSHOT), null)
  assert.equal(subject.currentStatus, 'snapshot_skipped')
})

test('48-minute snapshot arms below 60c and lets either outcome win the race', () => {
  const subject = engine()
  subject.updateAsk('UP', 0.55, SNAPSHOT)
  subject.updateAsk('DOWN', 0.45, SNAPSHOT)

  assert.equal(subject.advance(SNAPSHOT), null)
  assert.equal(subject.currentStatus, 'armed')

  subject.updateAsk('DOWN', 0.6, SNAPSHOT + 250)
  assert.deepEqual(subject.advance(SNAPSHOT + 250), {
    asset: 'BTC',
    eventSlug: 'bitcoin-up-or-down-example',
    conditionId: '0xexample',
    outcome: 'DOWN',
    tokenId: 'down-token',
    targetPrice: 0.6,
    observedAsk: 0.6,
    crossedAtMs: SNAPSHOT + 250,
  })
  assert.equal(subject.advance(SNAPSHOT + 500), null)
})

test('a price gap above 60c claims the FAK attempt but does not raise its price cap', () => {
  const subject = engine()
  subject.updateAsk('UP', 0.59, SNAPSHOT)
  subject.updateAsk('DOWN', 0.41, SNAPSHOT)
  subject.advance(SNAPSHOT)

  subject.updateAsk('UP', 0.62, SNAPSHOT + 100)
  const entry = subject.advance(SNAPSHOT + 100)
  assert.equal(entry?.outcome, 'UP')
  assert.equal(entry?.observedAsk, 0.62)
  assert.equal(entry?.targetPrice, 0.6)
})
