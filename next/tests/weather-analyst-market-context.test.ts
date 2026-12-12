import assert from 'node:assert/strict'
import test from 'node:test'
import { buildMarketContext } from '../weather-analysts/market-context'
import type { HistoryPoint } from '../weather-entry/price-history'

const now = Date.UTC(2026, 10, 30, 12, 0, 0)
const points: HistoryPoint[] = Array.from({ length: 70 }, (_, index) => {
  const minutesAgo = index + 1
  return { t: Math.floor((now - minutesAgo * 60_000) / 1000), p: minutesAgo === 25 ? 0.6 : 0.8 }
}).sort((left, right) => left.t - right.t)

const book = {
  source: 'Polymarket CLOB /book' as const,
  tokenId: '111',
  conditionId: '0xabc',
  bookTimestampUtc: new Date(now - 2_000).toISOString(),
  fetchedAtUtc: new Date(now).toISOString(),
  ageMs: 2_000,
  freshness: 'recent' as const,
  maxAgeMs: 15_000,
  priceUnit: 'USD per share',
  sizeUnit: 'shares',
  bestBid: { price: 0.8, size: 120 },
  bestAsk: { price: 0.9, size: 80 },
  bids: [{ price: 0.8, size: 120 }],
  asks: [{ price: 0.9, size: 80 }],
  totalBidLevels: 1,
  totalAskLevels: 1,
  minOrderSize: 5,
  tickSize: 0.01,
}

test('构建可核对盘口、60分钟历史与领先档平台', async () => {
  const context = await buildMarketContext({
    markets: [
      { label: '27°C', yesPrice: 0.445, yesTokenId: '111' },
      { label: '28°C', yesPrice: 0.185, yesTokenId: '222' },
    ],
    timezone: 'Africa/Johannesburg',
    now,
    fetchBook: async () => book,
    fetchHistory: async () => points,
  })
  const leader = context.buckets[0]
  assert.equal(leader.label, '27°C')
  assert.equal(leader.book?.bestBidCents, 80)
  assert.equal(leader.book?.bestAskCents, 90)
  assert.equal(leader.book?.spreadCents, 10)
  assert.equal(leader.history60m?.trajectory?.samples, 60)
  assert.equal(leader.history60m?.trajectory?.minimumCents, 60)
  assert.equal(leader.history60m?.trajectory?.at30m?.priceCents, 80)
  assert.equal(leader.history60m?.trajectory?.directionChanges, 1)
  assert.equal(leader.history60m?.trajectory?.range30m?.rangeCents, 20)
  assert.deepEqual(leader.precedingPath?.slices[19], [60, 80, 80, 5])
  assert.equal(leader.precedingPath?.slices[0], null)
  assert.equal(context.leaderTimeline?.length, 1)
  assert.equal(context.gaps.length, 0)
})

test('前序轨迹保留低于 65¢ 且超过 60 分钟的持续平台', async () => {
  const lowBook = {
    ...book,
    bestBid: { price: 0.314, size: 100 },
    bestAsk: { price: 0.459, size: 100 },
    bids: [{ price: 0.314, size: 100 }],
    asks: [{ price: 0.459, size: 100 }],
  }
  const lowPoints: HistoryPoint[] = Array.from({ length: 70 }, (_, index) => {
    const minutesAgo = index + 1
    return { t: Math.floor((now - minutesAgo * 60_000) / 1000), p: 0.45 }
  }).sort((left, right) => left.t - right.t)
  const context = await buildMarketContext({
    markets: [{ label: '16°C', yesPrice: 0.459, yesTokenId: '333' }],
    timezone: 'Asia/Shanghai',
    now,
    fetchBook: async () => lowBook,
    fetchHistory: async () => lowPoints,
  })
  const path = context.buckets[0].precedingPath
  assert.deepEqual(path?.slices.slice(0, 10), Array(10).fill(null))
  assert.deepEqual(path?.slices.slice(10), Array(14).fill([45, 45, 45, 5]))
})

test('缺少token时显式记为缺口而不是推断无信号', async () => {
  const context = await buildMarketContext({
    markets: [{ label: '27°C', yesPrice: 0.445, yesTokenId: null }],
    timezone: 'Africa/Johannesburg',
    now,
    fetchBook: async () => book,
    fetchHistory: async () => points,
  })
  assert.equal(context.buckets[0].book, null)
  assert.equal(context.buckets[0].history60m, null)
  assert.deepEqual(context.gaps.map((gap) => gap.priority), ['P1'])
})

test('DSH 的 v2 历史只使用已完成的分钟桶，并在请求失败时保留 HTTP 状态', async t => {
  const startOfMinute = now / 1000
  const at = now + 30_000
  let response = Response.json({
    data: [
      { timestamp: startOfMinute - 60, price: .78, resolution_seconds: 60 },
      { timestamp: startOfMinute, price: .40, resolution_seconds: 60 },
      { timestamp: startOfMinute + 20, price: 1, resolution_seconds: 0 },
    ],
    pagination: { has_more: false, next_cursor: null },
  })
  t.mock.method(globalThis, 'fetch', async () => response)
  const settings = { markets: [{ label: '68-69°F', yesPrice: .8, yesTokenId: '123' }],
    timezone: 'America/Chicago', now: at, fetchBook: async () => book }
  const market = await buildMarketContext(settings)
  const trajectory = market.buckets[0].history60m?.trajectory
  assert.equal(trajectory?.samples, 1)
  assert.equal(trajectory?.minimumCents, 78)
  response = new Response(null, { status: 429 })
  const failed = await buildMarketContext(settings)
  assert.equal(failed.buckets[0].history60m, null)
  assert.match(failed.gaps[0].text, /price_history_http_error.*HTTP 429/)
})
