import assert from 'node:assert/strict'
import test from 'node:test'

import { cryptoHourlyThresholdRepository as repository } from '../database/repositories/crypto-hourly-threshold-repository'
import { CryptoFifteenMinuteReversalController } from '../services/crypto-15m/reversal-position-controller'
import { CryptoHourlyThresholdService } from '../services/crypto-hourly/crypto-hourly-threshold-service'
import { CryptoHourlyThresholdEngine } from '../services/crypto-hourly/threshold-engine'

const noMatch = () => Object.assign(
  new Error('no orders found to match with FAK order.'),
  { name: 'RequestRejectedError', status: 400 },
)

test('Hourly forwards a $1.10 FAK without a local minimum-share rejection', async (t) => {
  const market = {
    asset: 'BTC' as const, eventSlug: 'test', conditionId: 'hourly-small-budget',
    upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 3_600_000,
  }
  const engine = new CryptoHourlyThresholdEngine(market, { snapshotMinute: 48, targetPrice: .60 })
  engine.updateAsk('UP', .55, 2_880_000); engine.updateAsk('DOWN', .45, 2_880_000)
  engine.advance(2_880_000)
  engine.updateAsk('UP', .60, 2_880_100)
  const entry = engine.advance(2_880_100)
  assert.ok(entry)
  const legSession = {
    leg: { assets: ['BTC'] as const, strategyKey: 'test_48m_60c', prewarmMinute: 45, snapshotMinute: 48, targetPrice: .60 },
    engine, lastError: null, lastEntry: entry,
  }
  const session = { market, legs: new Map([[legSession.leg.strategyKey, legSession]]) }
  const submitted: unknown[] = []
  t.mock.method(repository, 'claimAttempt', () => ({ claimed: true }))
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  const service = new CryptoHourlyThresholdService({
    strategyKey: 'test_48m_60c',
    realOrdersEnabled: true,
    orderAmountUsd: 1.10,
    maxSpendUsd: 1.10,
  }, {
    now: () => 2_880_100, onStatus: () => {}, isTradingAllowed: async () => true,
    submitOrder: async (input) => { submitted.push(input); return { orderId: 'submitted' } },
  })
  await (service as unknown as { handleEntry: (session: unknown, legSession: unknown, entry: unknown) => Promise<void> }).handleEntry(session, legSession, entry)
  assert.deepEqual(submitted, [{ tokenId: 'up', amount: 1.10, maxSpend: 1.10, maxPrice: .60 }])
  assert.equal(legSession.lastError, null)
})

test('Hourly retries exactly one confirmed zero-match FAK at the fresh in-range ask', async (t) => {
  const market = {
    asset: 'ETH' as const, eventSlug: 'retry-test', conditionId: 'hourly-retry-test',
    upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 3_600_000,
  }
  const engine = new CryptoHourlyThresholdEngine(market, { snapshotMinute: 47, targetPrice: .80 })
  engine.updateAsk('UP', .70, 2_820_000); engine.updateAsk('DOWN', .30, 2_820_000)
  engine.advance(2_820_000)
  engine.updateAsk('UP', .80, 2_820_100)
  const entry = engine.advance(2_820_100)
  assert.ok(entry)
  const legSession = {
    leg: { assets: ['ETH'] as const, strategyKey: 'eth_47m_80c', prewarmMinute: 45, snapshotMinute: 47, targetPrice: .80 },
    engine, lastError: null, lastEntry: entry,
  }
  const session = { market, legs: new Map([[legSession.leg.strategyKey, legSession]]) }
  const submissions: Array<{ tokenId: string; amount: number; maxSpend: number; maxPrice: number }> = []
  const retryPrices: number[] = []
  t.mock.method(repository, 'claimAttempt', () => ({ claimed: true }))
  t.mock.method(repository, 'recordAttemptRetry', (_attemptKey: string, retryPrice: number) => {
    retryPrices.push(retryPrice)
    return true
  })
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  t.mock.method(repository, 'markAttemptRejected', () => true)
  const service = new CryptoHourlyThresholdService({
    strategyKey: 'eth_47m_80c', realOrdersEnabled: true, orderAmountUsd: 1.10, maxSpendUsd: 1.10,
    retryOnRejectedEnabled: true, retryMinPrice: .50, retryMaxPrice: .80,
  }, {
    now: () => 2_820_100,
    onStatus: () => {},
    isTradingAllowed: async () => true,
    fetchImpl: async () => new Response(JSON.stringify({ asks: [{ price: '.78' }] })),
    submitOrder: async (input) => {
      submissions.push(input)
      if (submissions.length === 1) throw noMatch()
      return { orderId: 'retry-accepted' }
    },
  })

  await (service as unknown as {
    handleEntry: (session: unknown, legSession: unknown, entry: unknown) => Promise<void>
  }).handleEntry(session, legSession, entry)

  assert.deepEqual(submissions, [
    { tokenId: 'up', amount: 1.10, maxSpend: 1.10, maxPrice: .80 },
    { tokenId: 'up', amount: 1.10, maxSpend: 1.10, maxPrice: .78 },
  ])
  assert.deepEqual(retryPrices, [.78])
  assert.equal(legSession.lastError, null)
})

test('Hourly does not retry a zero-match FAK outside the 50-80c risk envelope', async (t) => {
  const market = {
    asset: 'BTC' as const, eventSlug: 'retry-boundary', conditionId: 'hourly-retry-boundary',
    upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 3_600_000,
  }
  const engine = new CryptoHourlyThresholdEngine(market, { snapshotMinute: 50, targetPrice: .80 })
  engine.updateAsk('UP', .70, 3_000_000); engine.updateAsk('DOWN', .30, 3_000_000)
  engine.advance(3_000_000)
  engine.updateAsk('UP', .80, 3_000_100)
  const entry = engine.advance(3_000_100)
  assert.ok(entry)
  const legSession = {
    leg: { assets: ['BTC'] as const, strategyKey: 'btc_50m_80c', prewarmMinute: 45, snapshotMinute: 50, targetPrice: .80 },
    engine, lastError: null, lastEntry: entry,
  }
  const session = { market, legs: new Map([[legSession.leg.strategyKey, legSession]]) }
  const submissions: unknown[] = []
  t.mock.method(repository, 'claimAttempt', () => ({ claimed: true }))
  t.mock.method(repository, 'recordAttemptRetry', () => { throw new Error('must not record an out-of-range retry') })
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  t.mock.method(repository, 'markAttemptRejected', () => true)
  const service = new CryptoHourlyThresholdService({
    strategyKey: 'btc_50m_80c', realOrdersEnabled: true, retryOnRejectedEnabled: true,
    retryMinPrice: .50, retryMaxPrice: .80,
  }, {
    now: () => 3_000_100,
    onStatus: () => {},
    isTradingAllowed: async () => true,
    fetchImpl: async () => new Response(JSON.stringify({ asks: [{ price: '.81' }] })),
    submitOrder: async (input) => { submissions.push(input); throw noMatch() },
  })

  await (service as unknown as {
    handleEntry: (session: unknown, legSession: unknown, entry: unknown) => Promise<void>
  }).handleEntry(session, legSession, entry)

  assert.equal(submissions.length, 1)
  assert.match(String(legSession.lastError), /outside 50-80c/)
})

test('Hourly User-WS fill makes a later opposite leg sell only the strategy-owned old-side shares', async (t) => {
  const market = {
    asset: 'BTC' as const, eventSlug: 'hourly-reversal', conditionId: 'hourly-reversal',
    upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 3_600_000,
  }
  const firstEngine = new CryptoHourlyThresholdEngine(market, { snapshotMinute: 50, targetPrice: .80 })
  const secondEngine = new CryptoHourlyThresholdEngine(market, { snapshotMinute: 53, targetPrice: .80 })
  firstEngine.updateAsk('UP', .70, 3_000_000); firstEngine.updateAsk('DOWN', .30, 3_000_000)
  firstEngine.advance(3_000_000)
  firstEngine.updateAsk('UP', .80, 3_000_100)
  const firstEntry = firstEngine.advance(3_000_100)
  assert.ok(firstEntry)
  secondEngine.updateAsk('UP', .30, 3_180_000); secondEngine.updateAsk('DOWN', .70, 3_180_000)
  secondEngine.advance(3_180_000)
  secondEngine.updateAsk('DOWN', .80, 3_180_100)
  const secondEntry = secondEngine.advance(3_180_100)
  assert.ok(secondEntry)
  const firstLeg = {
    leg: { assets: ['BTC'] as const, strategyKey: 'btc_50m_80c', prewarmMinute: 45, snapshotMinute: 50, targetPrice: .80 },
    engine: firstEngine, lastError: null, lastEntry: firstEntry,
  }
  const secondLeg = {
    leg: { assets: ['BTC'] as const, strategyKey: 'btc_53m_80c', prewarmMinute: 45, snapshotMinute: 53, targetPrice: .80 },
    engine: secondEngine, lastError: null, lastEntry: secondEntry,
  }
  const sellRequests: Array<{ tokenId: string; shares: number; minPrice: number }> = []
  const reversal = new CryptoFifteenMinuteReversalController({
    market,
    sellSlippage: .20,
    getBestBid: () => .80,
    submitSell: async ({ tokenId, shares, minPrice }) => {
      sellRequests.push({ tokenId, shares, minPrice })
      return { orderId: 'sell-up' }
    },
  })
  const session = {
    market,
    legs: new Map([[firstLeg.leg.strategyKey, firstLeg], [secondLeg.leg.strategyKey, secondLeg]]),
    bestBids: { UP: .80, DOWN: .20 }, reversal, pendingEntries: [], processingEntries: false,
  }
  const buys: unknown[] = []
  t.mock.method(repository, 'claimAttempt', () => ({ claimed: true }))
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  const service = new CryptoHourlyThresholdService({ realOrdersEnabled: true }, {
    now: () => 3_180_000,
    onStatus: () => {},
    isTradingAllowed: async () => true,
    submitOrder: async (input) => {
      buys.push(input)
      return { orderId: buys.length === 1 ? 'buy-up' : 'buy-down' }
    },
    submitSell: async ({ tokenId, shares, minPrice }) => {
      sellRequests.push({ tokenId, shares, minPrice })
      return { orderId: 'sell-up' }
    },
  })
  ;(service as unknown as { sessions: Map<string, unknown> }).sessions.set('BTC', session)
  const invokeEntry = service as unknown as {
    handleEntry: (active: unknown, leg: unknown, entry: unknown) => Promise<void>
    handleUserWsMessage: (raw: string) => void
  }
  await invokeEntry.handleEntry(session, firstLeg, firstEntry)
  invokeEntry.handleUserWsMessage(JSON.stringify({
    event_type: 'trade', market: market.conditionId, asset_id: 'up', side: 'BUY', size: '2',
    id: 'buy-fill', taker_order_id: 'buy-up', price: '.80',
  }))
  assert.equal(reversal.snapshot().find((position) => position.tokenId === 'up')?.confirmedShares, 2)

  await invokeEntry.handleEntry(session, secondLeg, secondEntry)
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.equal(buys.length, 2)
  assert.deepEqual(sellRequests, [{ tokenId: 'up', shares: 2, minPrice: .60 }])
})
