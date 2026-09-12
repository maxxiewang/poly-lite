import assert from 'node:assert/strict'
import test from 'node:test'

import { CryptoFifteenMinuteAdditiveThresholdEngine, CryptoFifteenMinuteBidirectionalReversalEngine, CryptoFifteenMinuteFinalMinuteReversalEngine, CryptoFifteenMinuteSingleEntryHoldEngine, CryptoFifteenMinuteThresholdEngine, type CryptoFifteenMinuteMarket } from '../services/crypto-15m/threshold-engine'
import { selectCryptoFifteenMinuteMarket } from '../services/crypto-15m/crypto-15m-threshold-service'

const START = Date.UTC(2026, 8, 8, 14, 0, 0)
const MINUTE = 60_000
const market = (): CryptoFifteenMinuteMarket => ({
  asset: 'ETH', eventSlug: 'ethereum-up-or-down-example', conditionId: '0xexample',
  windowStartMs: START, windowEndMs: START + 15 * MINUTE,
  upTokenId: 'up-token', downTokenId: 'down-token',
})
const engine = () => new CryptoFifteenMinuteThresholdEngine(market(), {
  takeoverMinute: 10, targetPrice: .75, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
})

test('an armed 10m checkpoint emits its first subsequent threshold crossing', () => {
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

test('an 11m checkpoint is an independent monitor', () => {
  const subject = new CryptoFifteenMinuteThresholdEngine(market(), {
    takeoverMinute: 11, targetPrice: .75, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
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
    takeoverMinute: 10, targetPrice: .65, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .6, START + 10 * MINUTE)
  subject.updateAsk('DOWN', .4, START + 10 * MINUTE)
  subject.advance(START + 10 * MINUTE)
  subject.updateAsk('UP', .65, START + 10 * MINUTE + 100)
  const entry = subject.advance(START + 10 * MINUTE + 100)
  assert.equal(entry?.asset, 'BTC')
  assert.equal(entry?.targetPrice, .65)
})

test('independent 10--13m monitors permit later same-direction entries but collapse an identical crossing', () => {
  const subject = new CryptoFifteenMinuteAdditiveThresholdEngine(market(), {
    takeoverMinutes: [10, 11, 12, 13], targetPrice: .75, finalMinuteTargetPrice: .60,
    maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .70, START + 10 * MINUTE)
  subject.updateAsk('DOWN', .30, START + 10 * MINUTE)
  assert.deepEqual(subject.advance(START + 10 * MINUTE), [])
  // At 11m the independent 10m and 11m monitors are armed. Their single
  // shared 75c crossing must yield one signal.
  subject.updateAsk('UP', .70, START + 11 * MINUTE)
  subject.updateAsk('DOWN', .30, START + 11 * MINUTE)
  assert.deepEqual(subject.advance(START + 11 * MINUTE), [])
  subject.updateAsk('UP', .75, START + 11 * MINUTE + 100)
  const first = subject.advance(START + 11 * MINUTE + 100)
  assert.equal(first.length, 1)
  assert.equal(first[0]?.outcome, 'UP')
  subject.completeEntry(first[0]!, 'order_submitted')

  // A later 12m checkpoint that is independently below H can trigger a
  // distinct same-direction add even though earlier monitors completed.
  subject.updateAsk('UP', .70, START + 12 * MINUTE)
  subject.updateAsk('DOWN', .30, START + 12 * MINUTE)
  assert.deepEqual(subject.advance(START + 12 * MINUTE), [])
  subject.updateAsk('UP', .75, START + 12 * MINUTE + 100)
  const second = subject.advance(START + 12 * MINUTE + 100)
  assert.equal(second.length, 1)
  assert.equal(second[0]?.monitorKey, 'checkpoint_12m')
  assert.equal(second[0]?.outcome, 'UP')
})

test('the final-minute reversal leg arms below 60c and enters on its later up-cross', () => {
  const subject = new CryptoFifteenMinuteFinalMinuteReversalEngine(market(), {
    targetPrice: .60, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .70, START + 13 * MINUTE + 59_000)
  subject.updateAsk('DOWN', .30, START + 13 * MINUTE + 59_000)
  assert.equal(subject.advance(START + 14 * MINUTE), null)
  subject.updateAsk('UP', .59, START + 14 * MINUTE + 10_000)
  assert.equal(subject.advance(START + 14 * MINUTE + 10_000), null)
  subject.updateAsk('UP', .60, START + 14 * MINUTE + 20_000)
  const entry = subject.advance(START + 14 * MINUTE + 20_000)
  assert.equal(entry?.takeoverMinute, 14)
  assert.equal(entry?.targetPrice, .60)
  assert.equal(entry?.outcome, 'UP')
})

test('the final-minute reversal leg accepts an exact 60c touch at 14:00', () => {
  const subject = new CryptoFifteenMinuteFinalMinuteReversalEngine(market(), {
    targetPrice: .60, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .60, START + 14 * MINUTE)
  subject.updateAsk('DOWN', .40, START + 14 * MINUTE)
  const entry = subject.advance(START + 14 * MINUTE)
  assert.equal(entry?.outcome, 'UP')
  assert.equal(entry?.targetPrice, .60)
})

test('the final-minute reversal leg enters once even if the other outcome reverses later', () => {
  const subject = new CryptoFifteenMinuteFinalMinuteReversalEngine(market(), {
    targetPrice: .60, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .59, START + 14 * MINUTE)
  subject.updateAsk('DOWN', .41, START + 14 * MINUTE)
  subject.advance(START + 14 * MINUTE)
  subject.updateAsk('UP', .60, START + 14 * MINUTE + 1_000)
  assert.equal(subject.advance(START + 14 * MINUTE + 1_000)?.outcome, 'UP')
  subject.completeEntry('order_submitted')
  subject.updateAsk('DOWN', .59, START + 14 * MINUTE + 2_000)
  subject.updateAsk('DOWN', .60, START + 14 * MINUTE + 3_000)
  assert.equal(subject.advance(START + 14 * MINUTE + 3_000), null)
})

test('the additive strategy exposes the final leg as a distinct 60c monitor, not checkpoint_14m', () => {
  const subject = new CryptoFifteenMinuteAdditiveThresholdEngine(market(), {
    takeoverMinutes: [10, 11, 12, 13], targetPrice: .75, finalMinuteTargetPrice: .60,
    maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .59, START + 14 * MINUTE)
  subject.updateAsk('DOWN', .41, START + 14 * MINUTE)
  assert.deepEqual(subject.advance(START + 14 * MINUTE), [])
  subject.updateAsk('UP', .60, START + 14 * MINUTE + 100)
  const entries = subject.advance(START + 14 * MINUTE + 100)
  assert.equal(entries.length, 1)
  assert.equal(entries[0]?.monitorKey, 'final_reversal_14m')
  assert.equal(entries[0]?.targetPrice, .60)
  assert.throws(() => new CryptoFifteenMinuteAdditiveThresholdEngine(market(), {
    takeoverMinutes: [10, 11, 12, 13, 14], targetPrice: .75, finalMinuteTargetPrice: .60,
    maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  }), /between 1 and 13/)
})

test('the 12m bidirectional leg independently consumes UP and DOWN, without allowing a second UP', () => {
  const subject = new CryptoFifteenMinuteBidirectionalReversalEngine({ ...market(), asset: 'BTC' }, {
    startMinute: 12, targetPrice: .70, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .69, START + 12 * MINUTE)
  subject.updateAsk('DOWN', .31, START + 12 * MINUTE)
  assert.deepEqual(subject.advance(START + 12 * MINUTE), [])

  subject.updateAsk('UP', .70, START + 12 * MINUTE + 100)
  const up = subject.advance(START + 12 * MINUTE + 100)
  assert.equal(up.length, 1)
  assert.equal(up[0]?.outcome, 'UP')
  assert.equal(up[0]?.monitorKey, 'bidirectional_reversal_12m')
  subject.completeEntry(up[0]!, 'order_submitted')

  subject.updateAsk('UP', .65, START + 12 * MINUTE + 200)
  subject.advance(START + 12 * MINUTE + 200)
  subject.updateAsk('UP', .70, START + 12 * MINUTE + 300)
  assert.deepEqual(subject.advance(START + 12 * MINUTE + 300), [])

  subject.updateAsk('DOWN', .69, START + 12 * MINUTE + 400)
  subject.advance(START + 12 * MINUTE + 400)
  subject.updateAsk('DOWN', .70, START + 12 * MINUTE + 500)
  const down = subject.advance(START + 12 * MINUTE + 500)
  assert.equal(down.length, 1)
  assert.equal(down[0]?.outcome, 'DOWN')
})

test('the 12m bidirectional leg fails closed for a coalesced two-direction crossing', () => {
  const subject = new CryptoFifteenMinuteBidirectionalReversalEngine(market(), {
    startMinute: 12, targetPrice: .70, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .69, START + 12 * MINUTE)
  subject.updateAsk('DOWN', .69, START + 12 * MINUTE)
  subject.advance(START + 12 * MINUTE)
  subject.updateAsk('UP', .70, START + 12 * MINUTE + 100)
  subject.updateAsk('DOWN', .70, START + 12 * MINUTE + 100)
  assert.deepEqual(subject.advance(START + 12 * MINUTE + 100), [])
})

test('a single-entry hold locks the market after the first ordered crossing and never reverses', () => {
  const subject = new CryptoFifteenMinuteSingleEntryHoldEngine({ ...market(), asset: 'BTC' }, {
    startMinute: 13, targetPrice: .67, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .66, START + 13 * MINUTE)
  subject.updateAsk('DOWN', .34, START + 13 * MINUTE)
  assert.deepEqual(subject.advance(START + 13 * MINUTE), [])

  subject.updateAsk('UP', .67, START + 13 * MINUTE + 100)
  const first = subject.advance(START + 13 * MINUTE + 100)
  assert.equal(first.length, 1)
  assert.equal(first[0]?.outcome, 'UP')
  assert.equal(first[0]?.monitorKey, 'single_entry_hold_13m')
  subject.completeEntry(first[0]!, 'order_submitted')

  subject.updateAsk('DOWN', .66, START + 13 * MINUTE + 200)
  subject.advance(START + 13 * MINUTE + 200)
  subject.updateAsk('DOWN', .67, START + 13 * MINUTE + 300)
  assert.deepEqual(subject.advance(START + 13 * MINUTE + 300), [])
  assert.equal(subject.currentStatus, 'order_submitted')
})

test('a suppressed single-entry hold remains locked rather than replaying a later side', () => {
  const subject = new CryptoFifteenMinuteSingleEntryHoldEngine(market(), {
    startMinute: 14, targetPrice: .68, maxSnapshotQuoteAgeMs: 5_000,
  })
  subject.updateAsk('UP', .67, START + 14 * MINUTE)
  subject.updateAsk('DOWN', .33, START + 14 * MINUTE)
  subject.advance(START + 14 * MINUTE)
  subject.updateAsk('UP', .68, START + 14 * MINUTE + 100)
  const first = subject.advance(START + 14 * MINUTE + 100)[0]!
  subject.completeEntry(first, 'control_suppressed')
  subject.updateAsk('DOWN', .67, START + 14 * MINUTE + 200)
  subject.updateAsk('DOWN', .68, START + 14 * MINUTE + 300)
  assert.deepEqual(subject.advance(START + 14 * MINUTE + 300), [])
  assert.equal(subject.currentStatus, 'control_suppressed')
})
