import assert from 'node:assert/strict'
import test from 'node:test'

import { CryptoFifteenMinuteThresholdEngine, type CryptoFifteenMinuteMarket } from '../services/crypto-15m/threshold-engine'
import { selectCryptoFifteenMinuteMarket } from '../services/crypto-15m/crypto-15m-threshold-service'

const START = Date.UTC(2026, 8, 8, 14, 0, 0)
const MINUTE = 60_000
const market = (): CryptoFifteenMinuteMarket => ({
  asset: 'ETH', eventSlug: 'ethereum-up-or-down-example', conditionId: '0xexample',
  windowStartMs: START, windowEndMs: START + 15 * MINUTE,
  upTokenId: 'up-token', downTokenId: 'down-token', minOrderSize: 5,
})
const engine = () => new CryptoFifteenMinuteThresholdEngine(market(), {
  takeoverMinutes: [10, 11, 12, 13, 14], targetPrice: .75, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
})

test('a below-75c 10m checkpoint owns the market and blocks later fallback checkpoints', () => {
  const subject = engine()
  subject.updateAsk('UP', .7, START + 10 * MINUTE)
  subject.updateAsk('DOWN', .3, START + 10 * MINUTE)
  assert.equal(subject.advance(START + 10 * MINUTE), null)
  assert.equal(subject.currentStatus, 'armed')
  subject.updateAsk('UP', .74, START + 11 * MINUTE)
  subject.updateAsk('DOWN', .76, START + 11 * MINUTE)
  const entry = subject.advance(START + 11 * MINUTE)
  assert.equal(entry?.takeoverMinute, 10)
  assert.equal(entry?.outcome, 'DOWN')
  assert.equal(subject.advance(START + 12 * MINUTE), null)
})

test('11m can own only after the 10m checkpoint was skipped', () => {
  const subject = engine()
  subject.updateAsk('UP', .76, START + 10 * MINUTE)
  subject.updateAsk('DOWN', .24, START + 10 * MINUTE)
  subject.advance(START + 10 * MINUTE)
  subject.updateAsk('UP', .7, START + 11 * MINUTE)
  subject.updateAsk('DOWN', .3, START + 11 * MINUTE)
  subject.advance(START + 11 * MINUTE)
  subject.updateAsk('UP', .75, START + 11 * MINUTE + 100)
  const entry = subject.advance(START + 11 * MINUTE + 100)
  assert.equal(entry?.takeoverMinute, 11)
  assert.equal(entry?.outcome, 'UP')
})

test('a late or stale takeover quote fails closed', () => {
  const subject = engine()
  subject.updateAsk('UP', .7, START + 9 * MINUTE)
  subject.updateAsk('DOWN', .3, START + 9 * MINUTE)
  subject.advance(START + 10 * MINUTE + 5_001)
  assert.equal(subject.currentStatus, 'snapshot_data_missing')
})

test('ETH discovery accepts only the exact live 15-minute window', () => {
  const selected = selectCryptoFifteenMinuteMarket('ETH', [{
    slug: 'ethereum-up-or-down-example', active: true, closed: false,
    markets: [{ conditionId: '0xexample', active: true, closed: false, acceptingOrders: true,
      endDate: new Date(START + 15 * MINUTE).toISOString(), outcomes: '["Up","Down"]',
      clobTokenIds: '["up-token","down-token"]', orderMinSize: '5' }],
  }], START)
  assert.deepEqual(selected, market())
  const btcSelected = selectCryptoFifteenMinuteMarket('BTC', [{
    slug: 'bitcoin-up-or-down-example', active: true, markets: [{ conditionId: '0xbtc', acceptingOrders: true,
      endDate: new Date(START + 15 * MINUTE).toISOString(), outcomes: '["Up","Down"]', clobTokenIds: '["btc-up","btc-down"]' }],
  }], START)
  assert.equal(btcSelected?.asset, 'BTC')
  assert.equal(btcSelected?.upTokenId, 'btc-up')
  assert.equal(selectCryptoFifteenMinuteMarket('ETH', [{
    slug: 'wrong-window', active: true, markets: [{ conditionId: '0xwrong', acceptingOrders: true,
      endDate: new Date(START + 30 * MINUTE).toISOString(), outcomes: '["Up","Down"]', clobTokenIds: '["up","down"]' }],
  }], START), null)
})

test('the shared engine preserves BTC identity and the 65c cap', () => {
  const subject = new CryptoFifteenMinuteThresholdEngine({ ...market(), asset: 'BTC' }, {
    takeoverMinutes: [10, 11, 12, 13, 14], targetPrice: .65, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .6, START + 10 * MINUTE)
  subject.updateAsk('DOWN', .4, START + 10 * MINUTE)
  subject.advance(START + 10 * MINUTE)
  subject.updateAsk('UP', .65, START + 10 * MINUTE + 100)
  const entry = subject.advance(START + 10 * MINUTE + 100)
  assert.equal(entry?.asset, 'BTC')
  assert.equal(entry?.targetPrice, .65)
})
