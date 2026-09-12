import assert from 'node:assert/strict'
import test from 'node:test'

import { settlePositionLots } from '../services/crypto-strategies/position-performance'

function near(actual: number | null | undefined, expected: number) {
  assert.notEqual(actual, null)
  assert.ok(Math.abs((actual as number) - expected) < 1e-9, `expected ${actual} ≈ ${expected}`)
}

test('a confirmed reverse SELL prevents an old winning outcome from redeeming twice', () => {
  const result = settlePositionLots([
    { tradeId: 'up-first', outcome: 'UP', shares: 1, costUsd: 0.75, occurredAt: '2026-09-12T10:20:00Z' },
    { tradeId: 'up-second', outcome: 'UP', shares: 1, costUsd: 0.75, occurredAt: '2026-09-12T10:22:00Z' },
    { tradeId: 'down-reversal', outcome: 'DOWN', shares: 1, costUsd: 0.60, occurredAt: '2026-09-12T10:29:00Z' },
  ], [
    { outcome: 'UP', shares: 2, price: 0.52, occurredAt: '2026-09-12T10:29:01Z' },
  ], 'UP')

  // The old UP shares were sold at 52¢, therefore their final UP resolution
  // cannot add another $1 redemption.  The reverse DOWN also expires at zero.
  near(result.get('up-first')?.profitUsd, -0.23)
  near(result.get('up-second')?.profitUsd, -0.23)
  near(result.get('down-reversal')?.profitUsd, -0.60)
  near(Array.from(result.values()).reduce((sum, item) => sum + (item.profitUsd ?? 0), 0), -1.06)
  near(result.get('up-first')?.remainingShares, 0)
})

test('only the portion that remains after a partial SELL redeems at settlement', () => {
  const result = settlePositionLots([
    { tradeId: 'up', outcome: 'UP', shares: 1, costUsd: 0.75, occurredAt: '2026-09-12T10:20:00Z' },
  ], [
    { outcome: 'UP', shares: 0.4, price: 0.52, occurredAt: '2026-09-12T10:29:01Z' },
  ], 'UP')

  // 0.4 × 0.52 realised plus 0.6 × $1 redeemed, less the original $0.75.
  near(result.get('up')?.profitUsd, 0.058)
  near(result.get('up')?.remainingShares, 0.6)
})

test('an unpriceable or unmatched confirmed SELL leaves PnL unresolved', () => {
  const lots = [{ tradeId: 'up', outcome: 'UP' as const, shares: 1, costUsd: 0.75, occurredAt: '2026-09-12T10:20:00Z' }]
  assert.equal(settlePositionLots(lots, [
    { outcome: 'UP', shares: 1, price: null, occurredAt: '2026-09-12T10:29:01Z' },
  ], 'UP').get('up')?.profitUsd, null)
  assert.equal(settlePositionLots(lots, [
    { outcome: 'UP', shares: 2, price: 0.52, occurredAt: '2026-09-12T10:29:01Z' },
  ], 'UP').get('up')?.profitUsd, null)
})
