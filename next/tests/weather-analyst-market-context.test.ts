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
    threshold: 0.93,
    maxPrice: 0.98,
    maxSpreadCents: 30,
    now,
    fetchBook: async () => book,
    fetchHistory: async () => points,
  })
  const leader = context.buckets[0]
  assert.equal(leader.label, '27°C')
  assert.equal(leader.book?.bestBidCents, 80)
  assert.equal(leader.book?.bestAskCents, 90)
  assert.equal(leader.book?.spreadCents, 10)
  assert.equal(leader.history60m?.samples, 60)
  assert.equal(leader.history60m?.minimumCents, 60)
  assert.equal(leader.history60m?.lastBelowFloor?.priceCents, 60)
  assert.equal(leader.history60m?.trajectory?.at30m?.priceCents, 80)
  assert.equal(leader.history60m?.trajectory?.directionChanges, 1)
  assert.equal(leader.history60m?.trajectory?.range30m?.rangeCents, 20)
  assert.equal(leader.aboveFloorRun8h?.lastDipBelowFloor?.priceCents, 60)
  assert.equal(leader.aboveFloorRun8h?.currentRun?.recoveredAfterDip, true)
  assert.equal(leader.aboveFloorRun8h?.currentRun?.lowestCents, 80)
  assert.equal(leader.aboveFloorRun8h?.definition.includes('不代表平台质量'), true)
  assert.equal(leader.gates?.find((gate) => gate.name.startsWith('①'))?.state, 'fail')
  assert.equal(leader.gates?.find((gate) => gate.name.startsWith('②'))?.state, 'fail')
  assert.equal(leader.gates?.find((gate) => gate.name.startsWith('③'))?.state, 'pass')
  assert.equal(leader.gates?.find((gate) => gate.name.startsWith('④'))?.state, 'pass')
  assert.equal(leader.gates?.find((gate) => gate.name.startsWith('⑤'))?.state, 'pass')
  assert.equal(context.leaderTimeline?.length, 1)
  assert.equal(context.gaps.length, 0)
})

test('五闸按原程序确定性计算，不因低于65℃把盘口误判为unknown', async () => {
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
    threshold: 0.9,
    maxPrice: 0.98,
    maxSpreadCents: 30,
    now,
    fetchBook: async () => lowBook,
    fetchHistory: async () => lowPoints,
  })
  const gates = context.buckets[0].gates ?? []
  assert.deepEqual(gates.map((gate) => gate.state), ['fail', 'fail', 'pass', 'fail', 'pass'])
})

test('缺少token时显式记为缺口而不是推断无信号', async () => {
  const context = await buildMarketContext({
    markets: [{ label: '27°C', yesPrice: 0.445, yesTokenId: null }],
    timezone: 'Africa/Johannesburg',
    threshold: 0.93,
    now,
    fetchBook: async () => book,
    fetchHistory: async () => points,
  })
  assert.equal(context.buckets[0].book, null)
  assert.equal(context.buckets[0].history60m, null)
  assert.deepEqual(context.gaps.map((gap) => gap.priority), ['P1'])
})
