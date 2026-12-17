import test from 'node:test'
import assert from 'node:assert/strict'
import { matchMarket, scan, type Market, type Gamma } from '../sports-arbitrage/scan'

const market = {
  id: 1,
  isNegRisk: false,
  isYieldBearing: true,
  categorySlug: 'nba-a-b-2026-12-16',
  question: 'A vs B: O/U 227.5',
  description: 'Full game including overtime',
  outcomes: [
    { indexSet: 1, name: 'Over 227.5' },
    { indexSet: 2, name: 'Under 227.5' },
  ],
  marketType: 'SPORTS_TOTALS',
  tradingStatus: 'OPEN',
  feeRateBps: 200,
  feeExponent: 1,
  polymarketConditionIds: ['id'],
}
function mock(mode = ''): typeof fetch {
  return async (url, init) => {
    const host = new URL(String(url)).hostname
    const key = new Headers(init?.headers).get('x-api-key')
    if (host === 'api.predict.fun') {
      assert.equal(key, 'private-test')
      return Response.json({
        data: String(url).includes('orderbooks')
          ? [{ marketId: 1, updateTimestampMs: Date.now(), asks: [[0.52, 100]], bids: [[0.5, 100]] }]
          : [market],
      })
    }
    assert.equal(key, null)
    if (host === 'gamma-api.polymarket.com') {
      if (mode === 'unavailable') return new Response(null, { status: 503 })
      return Response.json([
        {
          ...market,
          conditionId: 'id',
          active: true,
          acceptingOrders: true,
          closed: false,
          description: mode === 'mismatch' ? 'No overtime' : market.description,
          slug: market.categorySlug + '-total-227pt5',
          outcomes: '["Under","Over"]',
          clobTokenIds: '["u","o"]',
          sportsMarketType: 'totals',
          feesEnabled: true,
          feeSchedule: { rate: 0.05, exponent: 1 },
        },
      ])
    }
    assert.equal(host, 'clob.polymarket.com')
    return Response.json(
      ['o', 'u'].map((asset_id) => ({
        asset_id,
        timestamp: Date.now(),
        min_order_size: '5',
        asks: [{ price: asset_id === 'o' ? '.47' : '.55', size: '100' }],
      })),
    )
  }
}

test('quotes opposite tokens in both directions even with reversed Poly order', async () => {
  const s = await scan('private-test', mock())
  assert.deepEqual(s.errors, {})
  assert.equal(JSON.stringify(s).includes('private-test'), false)
  assert.deepEqual(s.rows[0].predictFlags, { isNegRisk: false, isYieldBearing: true })
  const quotes = s.rows[0].quotes.filter((q) => q.q === 5)
  assert.deepEqual(
    quotes.map((q) => [q.i, q.positive]),
    [
      [0, false],
      [1, true],
    ],
  )
})
test('missing key, Gamma outage or mismatched terms do not create candidates', async () => {
  const missing = await scan('', mock())
  assert.ok(missing.errors.Predict)
  for (const mode of ['unavailable', 'mismatch']) {
    const s = await scan('private-test', mock(mode))
    assert.equal(s.calls.CLOB, 0)
    assert.equal(s.rows[0].quotes.length, 0)
    assert.equal(s.rows[0].matched, false)
    assert.equal(s.errors.Gamma, mode === 'unavailable' ? 'HTTP 503' : undefined)
    assert.deepEqual(s.rows[0].prices, [0.52, 0.5])
  }
})

test('cursor traversal covers page four, deduplicates IDs and reports a stuck or failed page', async () => {
  for (const mode of ['complete', 'repeat', 'failed']) {
    let n = 0
    const s = await scan('private-test', async (url, init) => {
      if (String(url).includes('/markets?first=')) {
        n++
        assert.equal(new URL(String(url)).searchParams.get('after'), n === 1 ? null : 'cursor ' + (n - 1))
        if (n === 4 && mode === 'failed') return new Response(null, { status: 429 })
        const data = Array.from({ length: 100 }, (_, i) => ({
          ...market,
          id: 100 * (n - 1) + i,
          polymarketConditionIds: [],
        }))
        if (n === 4) data.push(data[0])
        return Response.json({
          data,
          cursor: n === 4 ? (mode === 'repeat' ? 'cursor 3' : null) : 'cursor ' + n,
        })
      }
      return mock()(url, init)
    })
    assert.equal(n, 4)
    assert.equal(s.rows.length, mode === 'failed' ? 300 : 400)
    assert.equal(s.coverage.duplicates, mode === 'failed' ? 0 : 1)
    assert.equal(s.coverage.complete, mode === 'complete')
    assert.equal(!!s.errors.Predict, mode !== 'complete')
  }
})

const game = {
  ...market,
  question: 'Spread: Raptors (-1.5)',
  marketType: 'SPORTS_SPREADS',
  outcomes: [
    { indexSet: 2, name: 'SAS', variantData: { team: { name: 'Spurs' } } },
    { indexSet: 1, name: 'TOR', variantData: { team: { name: 'Raptors' } } },
  ],
}
const polyGame: Gamma = {
  conditionId: 'id',
  question: game.question,
  description: game.description,
  slug: market.categorySlug + '-spread-home-1pt5',
  sportsMarketType: 'spreads',
  active: true,
  closed: false,
  acceptingOrders: true,
  version: 'v1',
  line: -1.5,
  outcomes: '["Spurs","Raptors"]',
  clobTokenIds: '["sas","tor"]',
  feeSchedule: { rate: 0.05, exponent: 1 },
}
async function paired(m: Market, g: Gamma) {
  const s = await scan('test', async (url) => {
    const path = String(url)
    if (path.includes('gamma-api')) return Response.json([g])
    if (path.includes('orderbooks'))
      return Response.json({
        data: [{ marketId: m.id, updateTimestampMs: Date.now(), asks: [[0.47, 100]], bids: [[0.45, 100]] }],
      })
    if (path.includes('predict.fun')) return Response.json({ data: [m] })
    return Response.json(
      ['tor', 'sas'].map((asset_id) => ({
        market: 'id',
        asset_id,
        min_order_size: '5',
        timestamp: String(Date.now()),
        asks: [{ price: asset_id === 'tor' ? '.57' : '.44', size: '100' }],
      })),
    )
  })
  return s.rows[0]
}
test('spread pairs Raptors -1.5 with Spurs +1.5 even when both APIs reverse array order', async () => {
  const row = await paired(game, polyGame)
  assert.deepEqual(row.directions, ['Raptors -1.5', 'Spurs +1.5'])
  assert.deepEqual(row.tokens, ['tor', 'sas'])
  assert.deepEqual(
    row.quotes.filter((q) => q.q === 5).map((q) => [q.i, Number(q.polyPrice.toFixed(8)), q.positive]),
    [
      [0, 0.44, true],
      [1, 0.57, false],
    ],
  )
  assert.equal(matchMarket(game, { ...polyGame, line: 1.5 }), null)
  assert.equal(matchMarket(game, { ...polyGame, question: 'Spread: Spurs (-1.5)' }), null)
  assert.equal(matchMarket(game, { ...polyGame, line: -2.5 }), null)
  assert.equal(matchMarket(game, { ...polyGame, clobTokenIds: '["tor","tor"]' }), null)
})
test('moneyline matches team identity, not abbreviation or array order, including V2 position IDs', async () => {
  const m = { ...game, marketType: 'SPORTS_MONEYLINE', question: 'Spurs vs. Raptors' }
  const g = {
    ...polyGame,
    version: 'v2',
    positionIds: ['sas', 'tor'],
    clobTokenIds: '["old1","old2"]',
    question: m.question,
    sportsMarketType: 'moneyline',
  }
  const row = await paired(m, g)
  assert.deepEqual(row.directions, ['Raptors', 'Spurs'])
  assert.deepEqual(row.tokens, ['tor', 'sas'])
  assert.deepEqual(
    row.quotes
      .filter((q) => q.q === 5)
      .map((q) => [row.directions?.[q.i], row.directions?.[1 - q.i], Number(q.polyPrice.toFixed(8))]),
    [
      ['Raptors', 'Spurs', 0.44],
      ['Spurs', 'Raptors', 0.57],
    ],
  )
  assert.equal(matchMarket(m, { ...g, outcomes: '["Spurs","Spurs"]' }), null)
  assert.equal(matchMarket({ ...m, outcomes: [m.outcomes[0], m.outcomes[0]] }, g), null)
  assert.equal(matchMarket(m, { ...g, slug: m.categorySlug + '0' }), null)
})
test('totals must have exactly one over and one under on the same half-point line', async () => {
  const m = {
    ...market,
    id: 5260467,
    question: 'Nuggets vs. Trail Blazers: O/U 230.5',
    outcomes: [
      { indexSet: 1, name: 'Over 230.5' },
      { indexSet: 2, name: 'Under 230.5' },
    ],
  }
  const g = {
    ...polyGame,
    question: m.question,
    line: 230.5,
    sportsMarketType: 'totals',
    outcomes: '["Over","Under"]',
    clobTokenIds: '["over","under"]',
  }
  assert.deepEqual(matchMarket(m, g), ['over', 'under'])
  assert.equal(matchMarket(m, { ...g, line: 231.5 }), null)
  assert.equal(
    matchMarket({ ...m, outcomes: [m.outcomes[0], { indexSet: 2, name: 'Under 229.5' }] }, g),
    null,
  )
  assert.equal(matchMarket({ ...m, outcomes: [m.outcomes[0], { indexSet: 2, name: 'Over 230.5' }] }, g), null)
})
