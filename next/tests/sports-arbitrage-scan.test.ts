import test from 'node:test'
import assert from 'node:assert/strict'
import { scan } from '../sports-arbitrage/scan'

const market = {
  id: 1,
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
          ? [{ marketId: 1, asks: [[0.52, 100]], bids: [[0.5, 100]] }]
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
