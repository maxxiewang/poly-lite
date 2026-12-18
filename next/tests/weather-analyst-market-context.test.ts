import assert from 'node:assert/strict'
import test from 'node:test'
import { buildMarketContext, readStandardGate } from '../weather-analysts/market-context'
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
  assert.equal(leader.dshHistory30m.state, 'fail')
  assert.equal(leader.dshHistory30m.coveredMinutes, 30)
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

test('同档复核补读排名外候选，不用其他档的报价，也不改变前五档行情', async () => {
  const settings = {
    now, timezone: 'Asia/Shanghai',
    markets: Array.from({ length: 6 }, (_, i) => ({ label: (6+i)+'°C', yesPrice: .9 - i/10, yesTokenId: String(i+1) })),
    gateCandidate: { label: '11°C', spreadCapCents: 30 },
    fetchBook: async (token: string) => token === '6' ? { ...book, bestBid: {price:.58,size:1} } : book,
    fetchHistory: async () => points.map(p => ({ ...p, p: .815 })),
  }
  const result = await buildMarketContext(settings)
  assert.equal(result.buckets.length, 5)
  assert.ok(!result.buckets.some(b => b.label === '11°C'))
  const review = result.gateRecheck
  assert.ok(review && 'conditions' in review)
  assert.equal(review.coveredMinutes, 30)
  assert.match(review.conditions[0].rule, /前30分钟全部 > 65¢/)
  assert.equal(review.minimumCents, 81.5)
  assert.deepEqual(review.conditions.map(c => c.state), ['pass', 'fail', 'fail'])
  const partial = (await buildMarketContext({ ...settings, fetchHistory: async () => points.slice(-1),
    fetchBook: async () => ({ ...book, bookTimestampUtc: new Date(now-40_000).toISOString() }) })).gateRecheck
  assert.ok(partial && 'conditions' in partial)
  assert.deepEqual(partial.conditions.map(c => c.state), ['unknown','unknown','unknown'])
  assert.match(partial.bookIssue ?? '', /过期/)
  const ambiguous = await buildMarketContext({ ...settings, markets:[...settings.markets, settings.markets[5]] })
  assert.match(ambiguous.gateRecheck && 'issue' in ambiguous.gateRecheck ? ambiguous.gateRecheck.issue : '', /唯一匹配/)
})

test('DSH 上送保留 Closeout 当时的候选、缓存时间和缺数原因', async () => {
  const closest = { label:'11°C', ask:.91, samples:60, minimum:.815, historyFetchedAt:now-121_000,
    bookCheck:{ bid:.58, ask:.91, fetchedAt:now-31_000 } }
  const gate = await readStandardGate({ cityId:6, date:'2026-11-30', origin:'http://localhost', now,
    fetcher:async () => Response.json({ state:'ready', asOf:new Date(now).toISOString(),
      status:{phase:'running', connected:true, maxPrice:.98, maxSpreadCents:30, markets:[
        {cityId:6, day:'2026-11-30', accepting:true, threshold:.90, closest, bucketProgress:[closest]},
      ]} }) })
  assert.ok(gate.available)
  assert.equal(gate.candidate, '11°C')
  assert.equal(gate.candidateEvidence?.minimumCents, 81.5)
  assert.deepEqual(gate.unknownConditions, ['② 历史底线','④ 买一底线','⑤ 买卖价差'])
  assert.match(gate.conditions[1].detail, /超过120秒/)
  assert.match(gate.conditions[3].detail, /超过30秒/)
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
