import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveSportsMiddleCandidate, type GammaSettlementMarket } from '../sports-middle/settlement'

const candidate = { pairId: 'nba-game:spread:home:9.5:11.5', eventSlug: 'nba-sac-lal-2026-10-08',
  kind: 'spread', middle: 10.5, middleRange: [10, 11] as [number, number],
  legs: ['Lakers -9.5', 'Kings +11.5'] as [string, string],
  marketIds: ['5424765', '5435823'] as [string, string],
  prices: [0.55, 0.45] as [number, number], cappedAllInCost: 1.0248 }

const first: GammaSettlementMarket = { id: '5424765', slug: 'nba-sac-lal-2026-10-08-spread-home-9pt5',
  sportsMarketType: 'spreads', line: -9.5, outcomes: '["Lakers","Kings"]',
  outcomePrices: '["0","1"]', closed: true, umaResolutionStatus: 'resolved' }
const second: GammaSettlementMarket = { id: '5435823', slug: 'nba-sac-lal-2026-10-08-spread-home-11pt5',
  sportsMarketType: 'spreads', line: -11.5, outcomes: '["Lakers","Kings"]',
  outcomePrices: '["0","1"]', closed: true, umaResolutionStatus: 'resolved' }

test('grades the archived selected outcomes from two resolved market IDs', () => {
  assert.deepEqual(resolveSportsMiddleCandidate(candidate, [first, second]),
    { status: 'resolved', legPayouts: [0, 1] })
  assert.deepEqual(resolveSportsMiddleCandidate(candidate, [{ ...first, outcomePrices: '["1","0"]' }, second]),
    { status: 'resolved', legPayouts: [1, 1] })
})

test('does not grade open, mismatched, or malformed settlement data', () => {
  assert.equal(resolveSportsMiddleCandidate(candidate, [{ ...first, closed: false }, second]).status, 'pending')
  assert.equal(resolveSportsMiddleCandidate(candidate, [{ ...first, id: 'wrong' }, second]).status, 'pending')
  assert.equal(resolveSportsMiddleCandidate(candidate, [first, { ...second, outcomes: '["Kings","Lakers"]' }]).status, 'pending')
  assert.equal(resolveSportsMiddleCandidate(candidate, [first, { ...second, outcomePrices: '["0.4","0.4"]' }]).status, 'pending')
})

test('estimates an older NBA spread only with a matching final score', () => {
  const event = { slug: candidate.eventSlug, ended: true, live: false, score: '100-111',
    teams: [{ name: 'Kings', abbreviation: 'sac', ordering: 'away' },
      { name: 'Lakers', abbreviation: 'lal', ordering: 'home' }] }
  const openMarkets: [GammaSettlementMarket, GammaSettlementMarket] =
    [{ ...first, closed: false }, { ...second, closed: false }]
  assert.deepEqual(resolveSportsMiddleCandidate(candidate, openMarkets, event, '2026-10-09'),
    { status: 'estimated', legPayouts: [1, 1], reason: '终场比分 Kings 100–111 Lakers' })
  assert.equal(resolveSportsMiddleCandidate(candidate, openMarkets, event, '2026-10-08').status, 'pending')
  assert.equal(resolveSportsMiddleCandidate(candidate, openMarkets,
    { ...event, ended: false }, '2026-10-09').status, 'pending')
  assert.deepEqual(resolveSportsMiddleCandidate(candidate, [first, second], event, '2026-10-09'),
    { status: 'resolved', legPayouts: [0, 1] })

  const total = { ...candidate, kind: 'total', legs: ['Over 210.5', 'Under 211.5'] as [string, string] }
  const totals = openMarkets.map((market, index) => ({ ...market, sportsMarketType: 'totals',
    slug: `${candidate.eventSlug}-total-${210 + index}pt5`, line: 210.5 + index, outcomes: '["Over","Under"]' }))
  assert.deepEqual(resolveSportsMiddleCandidate(total, [totals[0], totals[1]], event, '2026-10-09'),
    { status: 'estimated', legPayouts: [1, 1], reason: '终场比分 Kings 100–111 Lakers' })
})
