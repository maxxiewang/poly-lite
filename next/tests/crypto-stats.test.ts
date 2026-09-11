import assert from 'node:assert/strict'
import test from 'node:test'

import {
  fetchMarketResolutions,
  outcomeResolutionFromMarket,
  parseOutcomePrices,
  parseOutcomes,
} from '../services/polymarket/market-resolution-client'
import {
  combinePerformance,
  summarizePerformance,
  tradeProfitUsd,
  tradeShares,
} from '../services/crypto-strategies/performance'

function near(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${actual} ≈ ${expected}`)
}

test('resolution parser accepts JSON-string and array outcomes/prices', () => {
  assert.deepEqual(parseOutcomes('["Up","Down"]'), ['UP', 'DOWN'])
  assert.deepEqual(parseOutcomes(['Up', 'Down']), ['UP', 'DOWN'])
  assert.deepEqual(parseOutcomePrices('["1","0"]'), [1, 0])
  assert.deepEqual(parseOutcomePrices([0, 1]), [0, 1])
})

test('a resolved market with a unique winner at >= 0.99 returns that outcome', () => {
  const up = outcomeResolutionFromMarket({ outcomes: '["Up","Down"]', outcomePrices: '["1","0"]' })
  assert.equal(up?.resolved, true)
  assert.equal(up?.winningOutcome, 'UP')

  const down = outcomeResolutionFromMarket({ outcomes: ['Up', 'Down'], outcomePrices: [0, 1] })
  assert.equal(down?.resolved, true)
  assert.equal(down?.winningOutcome, 'DOWN')
})

test('an unresolved or ambiguous market returns null', () => {
  assert.equal(outcomeResolutionFromMarket({ outcomes: '["Up","Down"]', outcomePrices: '["0.6","0.4"]' }), null)
  assert.equal(outcomeResolutionFromMarket({ outcomes: '["Up","Down"]', outcomePrices: '["1","1"]' }), null)
  assert.equal(outcomeResolutionFromMarket({ outcomes: '["Up"]', outcomePrices: '["1"]' }), null)
  assert.equal(outcomeResolutionFromMarket(null), null)
})

test('a resolved market is reused without another Gamma request', async () => {
  let requestCount = 0
  const slug = 'cache-test-resolved-market'
  const fetchImpl = (async () => {
    requestCount++
    return new Response(JSON.stringify([
      { slug, markets: [{ outcomes: '["Up","Down"]', outcomePrices: '["1","0"]' }] },
    ]), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch

  const first = await fetchMarketResolutions([slug], { fetchImpl })
  const second = await fetchMarketResolutions([slug], { fetchImpl })

  assert.equal(first.get(slug)?.winningOutcome, 'UP')
  assert.equal(second.get(slug)?.winningOutcome, 'UP')
  assert.equal(requestCount, 1)
})

test('trade shares use the explicit 15m value and fall back to notional / price for hourly', () => {
  near(tradeShares(5, 3.25, 0.65), 5)
  near(tradeShares(null, 1.10, 0.80), 1.375)
  near(tradeShares(null, 1.10, 0), 0)
})

test('trade profit assumes a fill at threshold price', () => {
  near(tradeProfitUsd(1.375, 1.10, true) as number, 0.275)
  near(tradeProfitUsd(1.375, 1.10, false) as number, -1.10)
  assert.equal(tradeProfitUsd(1.375, 1.10, null), null)
})

test('summarizePerformance aggregates win rate and paper profit', () => {
  const summary = summarizePerformance([
    { won: true, profitUsd: 0.37, submittedAt: '2026-09-01T00:00:00Z' },
    { won: false, profitUsd: -1.10, submittedAt: '2026-09-02T00:00:00Z' },
    { won: true, profitUsd: 0.20, submittedAt: '2026-09-03T00:00:00Z' },
    { won: null, profitUsd: null, submittedAt: '2026-09-04T00:00:00Z' },
  ])

  assert.equal(summary.settled, 3)
  assert.equal(summary.wins, 2)
  assert.equal(summary.losses, 1)
  assert.equal(summary.unresolved, 1)
  near(summary.winRate as number, 2 / 3)
  near(summary.totalProfitUsd, -0.53)
  near(summary.avgProfitUsd as number, -0.53 / 3)
  near(summary.profitPerDayUsd as number, -0.53 / 3)
})

test('combinePerformance sums settled, wins, losses and profit across legs', () => {
  const combined = combinePerformance([
    summarizePerformance([{ won: true, profitUsd: 0.40, submittedAt: '2026-09-01T00:00:00Z' }]),
    summarizePerformance([{ won: false, profitUsd: -1.10, submittedAt: '2026-09-02T00:00:00Z' }]),
  ])

  assert.equal(combined.settled, 2)
  assert.equal(combined.wins, 1)
  assert.equal(combined.losses, 1)
  near(combined.winRate as number, 0.5)
  near(combined.totalProfitUsd, -0.70)
})
