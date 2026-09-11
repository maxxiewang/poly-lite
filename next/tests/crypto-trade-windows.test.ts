import assert from 'node:assert/strict'
import test from 'node:test'

import { buildTradeWindows, marketLabel, marketWindowStart } from '../services/crypto-strategies/trade-windows'

type TestTrade = {
  eventSlug: string
  asset: string
  outcome: 'UP' | 'DOWN'
  submittedAt: string | null
  claimedAt: string | null
  settlement: { won: boolean | null; profitUsd: number | null }
}

function trade(partial: Partial<TestTrade> & Pick<TestTrade, 'eventSlug' | 'outcome'>): TestTrade {
  return {
    asset: 'BTC',
    submittedAt: null,
    claimedAt: null,
    settlement: { won: null, profitUsd: null },
    ...partial,
  }
}

// A word-dated hourly slug and a unix-stamped 15m slug, as produced by
// Polymarket. The hourly slug embeds no timestamp at all.
const HOURLY_SLUG = 'bitcoin-up-or-down-august-1-2026-10am-et'
const FIFTEEN_SLUG = 'btc-updown-15m-1783698300'

test('windows are ordered by order placement time, not by slug timestamp', () => {
  const windows = buildTradeWindows([
    trade({ eventSlug: FIFTEEN_SLUG, outcome: 'UP', submittedAt: '2026-08-01T15:10:00.000Z' }),
    trade({ eventSlug: HOURLY_SLUG, outcome: 'UP', submittedAt: '2026-08-01T15:50:00.000Z' }),
  ])

  // The hourly window is newer and must come first even though its slug has no
  // unix timestamp (which previously sorted it to the bottom).
  assert.deepEqual(windows.map((window) => window.eventSlug), [HOURLY_SLUG, FIFTEEN_SLUG])
  assert.equal(windows[0]!.orderTimeMs, Date.parse('2026-08-01T15:50:00.000Z'))
  assert.equal(windows[1]!.orderTimeMs, Date.parse('2026-08-01T15:10:00.000Z'))
  assert.equal(windows[0]!.orderTimeMs > windows[1]!.orderTimeMs, true)
})

test('a window is anchored by its earliest order and sorted ascending inside', () => {
  const windows = buildTradeWindows([
    trade({ eventSlug: HOURLY_SLUG, outcome: 'DOWN', submittedAt: '2026-08-01T15:55:00.000Z' }),
    trade({ eventSlug: HOURLY_SLUG, outcome: 'UP', submittedAt: '2026-08-01T15:50:00.000Z' }),
    trade({ eventSlug: HOURLY_SLUG, outcome: 'UP', submittedAt: '2026-08-01T15:52:00.000Z' }),
  ])

  assert.equal(windows.length, 1)
  const window = windows[0]!
  assert.equal(window.orderTimeMs, Date.parse('2026-08-01T15:50:00.000Z'))
  assert.deepEqual(window.trades.map((item) => item.outcome), ['UP', 'UP', 'DOWN'])
  assert.deepEqual(window.trades.map((item) => item.role), ['first', 'same', 'reverse'])
  assert.equal(window.summary.count, 3)
})

test('a trade falls back to claimedAt when submittedAt is missing', () => {
  const windows = buildTradeWindows([
    trade({ eventSlug: HOURLY_SLUG, outcome: 'UP', submittedAt: null, claimedAt: '2026-08-01T15:49:00.000Z' }),
  ])
  assert.equal(windows[0]!.orderTimeMs, Date.parse('2026-08-01T15:49:00.000Z'))
})

test('labels recognise both slug shapes', () => {
  assert.equal(marketLabel(HOURLY_SLUG), 'BTC 1h')
  assert.equal(marketLabel('ethereum-up-or-down-august-1-2026-10am-et'), 'ETH 1h')
  assert.equal(marketLabel(FIFTEEN_SLUG), 'BTC 15min')
  assert.equal(marketWindowStart(HOURLY_SLUG), null)
  assert.equal(typeof marketWindowStart(FIFTEEN_SLUG), 'string')
})
