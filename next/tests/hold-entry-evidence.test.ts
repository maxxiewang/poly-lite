import assert from 'node:assert/strict'
import test from 'node:test'
import { holdEntryEvidence } from '../services/crypto-strategies/hold-entry-evidence'
import { settlePositionLots } from '../services/crypto-strategies/position-performance'
import { summarizePerformance } from '../services/crypto-strategies/performance'

for (const strategyKey of ['crypto_15m_btc_13m_67c_single_entry_hold_v2', 'crypto_15m_eth_14m_68c_single_entry_hold_v3']) {
  const order = { strategyKey, recordId: 'entry', conditionId: 'condition', exchangeOrderId: 'order', outcome: 'UP' as const }
  const fill = { strategyKey, conditionId: 'condition', exchangeOrderId: 'order', exchangeTradeId: 'trade', outcome: 'UP' as const, side: 'BUY' as const, shares: .5, price: .70, createdAt: '2026-09-13T00:00:00Z' }
  test(`${strategyKey}: missing fills never create holdings or settled performance`, () => {
    for (const fills of [[], [{ ...fill, exchangeOrderId: 'other' }], [{ ...fill, strategyKey: 'other' }], [{ ...fill, conditionId: 'other' }], [{ ...fill, side: 'SELL' as const }]]) {
      const evidence = holdEntryEvidence(order, fills)!
      assert.equal(evidence.shares, null)
      assert.equal(evidence.basis, 'missing_fills')
      const profitUsd = settlePositionLots(evidence.lots, [], 'UP').get(order.recordId)?.profitUsd ?? null
      assert.equal(profitUsd, null)
      const summary = summarizePerformance([{ profitUsd, won: null, submittedAt: fill.createdAt }])
      assert.equal(summary.settled, 0)
      assert.equal(summary.wins, 0)
      assert.equal(summary.losses, 0)
    }
    assert.equal(holdEntryEvidence({ ...order, exchangeOrderId: null }, [fill])?.shares, null)
  })
  test(`${strategyKey}: partial fills use recorded quantities and prices, deduplicated by trade id`, () => {
    const evidence = holdEntryEvidence(order, [fill, { ...fill }, { ...fill, exchangeTradeId: 'second', shares: .25, price: .72 }])!
    assert.equal(evidence.shares, .75)
    assert.equal(evidence.lots.length, 2)
    assert.equal(evidence.basis, 'recorded_fills')
    const win = settlePositionLots(evidence.lots, [], 'UP').get(order.recordId)!.profitUsd!
    const loss = settlePositionLots(evidence.lots, [], 'DOWN').get(order.recordId)!.profitUsd!
    assert.ok(Math.abs(win - .22) < 1e-9)
    assert.ok(Math.abs(loss + .53) < 1e-9)
    assert.equal(settlePositionLots(evidence.lots, [], null).get(order.recordId)?.profitUsd, null)
  })
  test(`${strategyKey}: incomplete or conflicting evidence never substitutes a signal price`, () => {
    for (const price of [null, NaN, Infinity, 0, -1, 1, 2]) {
      const evidence = holdEntryEvidence(order, [fill, { ...fill, exchangeTradeId: 'missing-price', price }])!
      assert.equal(evidence.basis, 'incomplete_fills')
      assert.equal(evidence.shares, 1)
      assert.deepEqual(evidence.lots, [])
    }
    for (const bad of [{ ...fill, shares: null }, { ...fill, shares: -1 }, { ...fill, shares: NaN }, { ...fill, exchangeTradeId: null }, { ...fill, outcome: 'DOWN' as const }]) {
      const evidence = holdEntryEvidence(order, [bad])!
      assert.equal(evidence.shares, null)
      assert.deepEqual(evidence.lots, [])
    }
    assert.equal(holdEntryEvidence(order, [fill, { ...fill, price: .71 }])?.basis, 'incomplete_fills')
  })
}

test('legacy and hourly strategies retain their separate accounting path', () => {
  for (const strategyKey of ['btc_50m_80c', 'eth_47m_80c', 'crypto_15m_btc_65c_v3_final_reversal']) {
    assert.equal(holdEntryEvidence({ strategyKey, recordId: 'old', conditionId: 'condition', exchangeOrderId: 'order', outcome: 'UP' }, []), null)
  }
})
