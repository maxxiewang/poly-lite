import assert from 'node:assert/strict'
import test from 'node:test'

import { CryptoFifteenMinuteThresholdService, isDefinitiveCLOBRejection, isRetryAskInRange } from '../services/crypto-15m/crypto-15m-threshold-service'
import { CryptoFifteenMinuteAdditiveThresholdEngine, CryptoFifteenMinuteSingleEntryHoldEngine, CryptoFifteenMinuteThresholdEngine, type FifteenMinuteThresholdEntry } from '../services/crypto-15m/threshold-engine'
import { cryptoFifteenMinuteThresholdRepository as repository } from '../database/repositories/crypto-15m-threshold-repository'
import { CryptoFifteenMinuteReversalController } from '../services/crypto-15m/reversal-position-controller'
import { strategyRuntimeControlRepository } from '../database/repositories/strategy-runtime-control-repository'

const noMatch = () => Object.assign(new Error('no orders found to match with FAK order.'), { name: 'RequestRejectedError', status: 400 })

test('15m retry accepts only definite CLOB rejections and a 50-80c fresh ask', () => {
  assert.equal(isDefinitiveCLOBRejection(noMatch()), true)
  assert.equal(isDefinitiveCLOBRejection({ name: 'RequestRejectedError', message: noMatch().message }), true)
  for (const status of [400, 408, 422, 429]) assert.equal(isDefinitiveCLOBRejection({ status }), false)
  assert.equal(isDefinitiveCLOBRejection({ status: 500 }), false)
  assert.equal(isDefinitiveCLOBRejection(new Error('timeout')), false)
  assert.equal(isRetryAskInRange(.50, .50, .80), true)
  assert.equal(isRetryAskInRange(.80, .50, .80), true)
  assert.equal(isRetryAskInRange(.499, .50, .80), false)
  assert.equal(isRetryAskInRange(.801, .50, .80), false)
  assert.equal(isRetryAskInRange(null, .50, .80), false)
})

test('a paused in-memory strategy gate suppresses the crossing before claim or submit', async (t) => {
  const market = { asset: 'BTC' as const, eventSlug: 'paused-test', conditionId: 'paused-condition', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
  const engine = new CryptoFifteenMinuteAdditiveThresholdEngine(market, {
    takeoverMinutes: [10, 11, 12, 13], targetPrice: .65, finalMinuteTargetPrice: .60,
    maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  engine.updateAsk('UP', .60, 600_000); engine.updateAsk('DOWN', .40, 600_000); engine.advance(600_000)
  engine.updateAsk('UP', .65, 600_100)
  const entry = engine.advance(600_100)[0]!
  const session = { engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: new Set<number>(), pendingEntries: [], processingEntries: false }
  let claims = 0
  let submissions = 0
  let suppressions = 0
  t.mock.method(repository, 'claimAttempt', () => { claims += 1; return { claimed: true } })
  t.mock.method(strategyRuntimeControlRepository, 'recordSuppression', () => { suppressions += 1; return true })
  const service = new CryptoFifteenMinuteThresholdService({ asset: 'BTC', targetPrice: .65, realOrdersEnabled: true }, {
    onStatus: () => {}, isTradingAllowed: async () => true, isStrategyRunning: () => false,
    submitOrder: async () => { submissions += 1; return { orderId: 'should-not-submit' } },
  })
  await (service as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(session, entry)
  assert.equal(claims, 0)
  assert.equal(submissions, 0)
  assert.equal(suppressions, 1)
  assert.equal(engine.currentStatus, 'control_suppressed')
})

test('live startup persists ready acknowledgement before the first pulse can trade', async (t) => {
  const events: string[] = []
  const service = new CryptoFifteenMinuteThresholdService({ asset: 'BTC', realOrdersEnabled: true, pulseIntervalMs: 60_000 }, {
    resolveUserWsCredentials: async () => {
      events.push('credentials')
      return { apiKey: 'key', secret: 'secret', passphrase: 'passphrase' }
    },
    isTradingAllowed: async () => true,
    onReadyToTrade: () => { events.push('ready') },
    onStatus: () => {},
  })
  t.mock.method(service, 'pulse', async () => { events.push('pulse') })
  await service.start()
  service.stop()
  assert.deepEqual(events, ['credentials', 'ready', 'pulse'])
})

test('service uses fresh retry price and enforces retry boundaries', async t => {
  for (const scenario of ['success', 'retry-rejected', 'out-of-range', 'expired', 'timeout', 'disabled', 'audit-failed', 'quote-failed']) {
    await t.test(scenario, async t => {
      const market = { asset: 'BTC' as const, eventSlug: 'test', conditionId: 'test', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
      const engine = new CryptoFifteenMinuteThresholdEngine(market, { takeoverMinute: 10, targetPrice: .65, maxSnapshotDelayMs: 5000, maxSnapshotQuoteAgeMs: 5000 })
      engine.updateAsk('UP', .60, 600_000)
      engine.updateAsk('DOWN', .40, 600_000)
      engine.advance(600_000)
      engine.updateAsk('UP', .66, 700_000)
      assert.ok(engine.advance(700_000))
      const entry: FifteenMinuteThresholdEntry = { asset: 'BTC', eventSlug: 'test', conditionId: 'test', tokenId: 'up', outcome: 'UP', targetPrice: .65, observedAsk: .66, crossedAtMs: 700_000, takeoverMinute: 10 }
      const session = { engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: new Set<number>(), pendingEntries: [], processingEntries: false }
      let now = 700_000
      const calls: { tokenId: string; amount: number; maxSpend: number; maxPrice: number }[] = []
      const caps: number[] = []
      const submitted: unknown[] = []
      t.mock.method(repository, 'claimAttempt', () => ({ claimed: true }))
      t.mock.method(repository, 'recordAttemptRetry', (_id: string, cap: number) => { caps.push(cap); return scenario !== 'audit-failed' })
      t.mock.method(repository, 'markAttemptSubmitted', (_id: string, response: unknown) => { submitted.push(response); return true })
      t.mock.method(repository, 'markAttemptRejected', () => true)
      t.mock.method(repository, 'markAttemptUncertain', () => true)
      const service = new CryptoFifteenMinuteThresholdService({ asset: 'BTC', targetPrice: .65, orderAmountUsd: 3.25, maxSpendUsd: 3.35, realOrdersEnabled: true, retryOnRejectedEnabled: scenario !== 'disabled' }, {
        now: () => now, onStatus: () => {}, isTradingAllowed: async () => true,
        fetchImpl: async () => {
          if (scenario === 'quote-failed') throw new Error('book unavailable')
          if (scenario === 'expired') now = market.windowEndMs
          return new Response(JSON.stringify({ asks: [{ price: scenario === 'out-of-range' ? '.81' : '.66' }] }))
        },
        submitOrder: async input => {
          calls.push(input)
          if (scenario === 'timeout') throw new Error('timeout')
          if (calls.length === 1 || scenario === 'retry-rejected') throw noMatch()
          return { orderId: 'accepted', status: 'matched', sizeMatched: 2 }
        },
      })
      await (service as unknown as { handleEntry: (session: unknown, entry: FifteenMinuteThresholdEntry) => Promise<void> }).handleEntry(session, entry)
      assert.equal(calls.length, ['success', 'retry-rejected'].includes(scenario) ? 2 : 1)
      assert.deepEqual(calls[0], { tokenId: 'up', amount: 3.25, maxSpend: 3.35, maxPrice: .65 })
      if (calls.length === 2) {
        assert.deepEqual(calls[1], { ...calls[0], maxPrice: .66 })
        assert.deepEqual(caps, [.66])
      }
      assert.equal(submitted.length, scenario === 'success' ? 1 : 0)
      if (scenario === 'retry-rejected') assert.match(String(session.lastError), /maxPrice=0.66/)
    })
  }
})

test('fixed $1.10 budget reaches the FAK submitter without a local share-minimum rejection', async t => {
  const market = { asset: 'BTC' as const, eventSlug: 'test', conditionId: 'small-budget', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
  const engine = new CryptoFifteenMinuteThresholdEngine(market, { takeoverMinute: 10, targetPrice: .65, maxSnapshotDelayMs: 5000, maxSnapshotQuoteAgeMs: 5000 })
  engine.updateAsk('UP', .60, 600_000)
  engine.updateAsk('DOWN', .40, 600_000)
  engine.advance(600_000)
  engine.updateAsk('UP', .65, 700_000)
  const entry = engine.advance(700_000)
  assert.ok(entry)
  const session = { engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: new Set<number>(), pendingEntries: [], processingEntries: false }
  const claims: unknown[] = []
  const submissions: unknown[] = []
  t.mock.method(repository, 'claimAttempt', (input: unknown) => { claims.push(input); return { claimed: true } })
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  const service = new CryptoFifteenMinuteThresholdService({ asset: 'BTC', targetPrice: .65, orderAmountUsd: 1.10, maxSpendUsd: 1.10, realOrdersEnabled: true }, {
    now: () => 700_000, onStatus: () => {}, isTradingAllowed: async () => true,
    submitOrder: async input => { submissions.push(input); return { orderId: 'submitted' } },
  })
  await (service as unknown as { handleEntry: (session: unknown, entry: FifteenMinuteThresholdEntry) => Promise<void> }).handleEntry(session, entry)
  assert.equal(claims.length, 1)
  assert.deepEqual(submissions, [{ tokenId: 'up', amount: 1.10, maxSpend: 1.10, maxPrice: .65 }])
  assert.equal(session.lastError, null)
})

test('an additive event submits a later opposite-direction threshold signal', async t => {
  const market = { asset: 'ETH' as const, eventSlug: 'test', conditionId: 'direction-lock', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
  const engine = new CryptoFifteenMinuteAdditiveThresholdEngine(market, {
    takeoverMinutes: [10, 11, 12, 13], targetPrice: .75, finalMinuteTargetPrice: .60,
    maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  const session = { engine, lastError: null, lastEntry: null, refreshedCheckpointAtMs: new Set<number>(), pendingEntries: [], processingEntries: false }
  const submissions: unknown[] = []
  t.mock.method(repository, 'claimAttempt', () => ({ claimed: true }))
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  const service = new CryptoFifteenMinuteThresholdService({ asset: 'ETH', targetPrice: .75, realOrdersEnabled: true }, {
    now: () => 700_000, onStatus: () => {}, isTradingAllowed: async () => true,
    submitOrder: async input => { submissions.push(input); return { orderId: 'submitted' } },
  })

  engine.updateAsk('UP', .70, 600_000); engine.updateAsk('DOWN', .30, 600_000); engine.advance(600_000)
  engine.updateAsk('UP', .75, 600_100)
  const up = engine.advance(600_100)[0]!
  await (service as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(session, up)
  assert.equal(submissions.length, 1)

  engine.updateAsk('UP', .30, 660_000); engine.updateAsk('DOWN', .70, 660_000); engine.advance(660_000)
  engine.updateAsk('DOWN', .75, 660_100)
  const down = engine.advance(660_100).find((entry) => entry.outcome === 'DOWN')!
  await (service as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(session, down)
  assert.equal(submissions.length, 2)
  assert.deepEqual(submissions, [
    { tokenId: 'up', amount: 1.10, maxSpend: 1.10, maxPrice: .75 },
    { tokenId: 'down', amount: 1.10, maxSpend: 1.10, maxPrice: .75 },
  ])
})

test('the legacy final-minute 60c signal uses its configured 90c signed FAK cap', async t => {
  const market = { asset: 'BTC' as const, eventSlug: 'final-reversal', conditionId: 'final-reversal', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
  const engine = new CryptoFifteenMinuteAdditiveThresholdEngine(market, {
    takeoverMinutes: [10, 11, 12, 13], targetPrice: .65, finalMinuteTargetPrice: .60,
    maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  const session = { engine, lastError: null, lastEntry: null, refreshedCheckpointAtMs: new Set<number>(), pendingEntries: [], processingEntries: false }
  const submissions: unknown[] = []
  t.mock.method(repository, 'claimAttempt', () => ({ claimed: true }))
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  const service = new CryptoFifteenMinuteThresholdService({ asset: 'BTC', targetPrice: .65, finalMinuteTargetPrice: .60, buyMaxPrice: .90, realOrdersEnabled: true }, {
    now: () => 840_100, onStatus: () => {}, isTradingAllowed: async () => true,
    submitOrder: async input => { submissions.push(input); return { orderId: 'submitted' } },
  })

  engine.updateAsk('UP', .59, 840_000); engine.updateAsk('DOWN', .41, 840_000); engine.advance(840_000)
  engine.updateAsk('UP', .60, 840_100)
  const entry = engine.advance(840_100)[0]!
  assert.equal(entry.monitorKey, 'final_reversal_14m')
  await (service as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(session, entry)
  assert.deepEqual(submissions, [{ tokenId: 'up', amount: 1.10, maxSpend: 1.10, maxPrice: .90 }])
})

test('the paused-by-default BTC 13m/67c single-entry hold runtime signs only its fixed 5c tolerance', async t => {
  const market = { asset: 'BTC' as const, eventSlug: 'btc-13m-67c', conditionId: 'btc-13m-67c', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
  const engine = new CryptoFifteenMinuteSingleEntryHoldEngine(market, { startMinute: 13, targetPrice: .67, maxSnapshotQuoteAgeMs: 5_000 })
  engine.updateAsk('UP', .66, 780_000); engine.updateAsk('DOWN', .34, 780_000); engine.advance(780_000)
  engine.updateAsk('UP', .67, 780_100)
  const entry = engine.advance(780_100)[0]!
  const session = { engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: new Set<number>(), pendingEntries: [], processingEntries: false }
  const claims: Array<{ attemptKey?: string; maxPrice?: number; executionMaxPrice?: number }> = []
  const submissions: unknown[] = []
  t.mock.method(repository, 'claimSingleEntryHoldAttempt', (input: { attemptKey: string; maxPrice: number; executionMaxPrice: number }) => { claims.push(input); return { claimed: true } })
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  const service = new CryptoFifteenMinuteThresholdService({
    asset: 'BTC', strategyKey: 'crypto_15m_btc_13m_67c_single_entry_hold_v2', strategyMode: 'single_entry_hold', bidirectionalStartMinute: 13,
    takeoverMinutes: [13], targetPrice: .67, buyMaxPrice: .72, orderAmountUsd: 1.10, maxSpendUsd: 1.10, realOrdersEnabled: true,
  }, {
    now: () => 780_100, onStatus: () => {}, isTradingAllowed: async () => true, isStrategyRunning: () => true,
    submitOrder: async input => { submissions.push(input); return { orderId: 'btc-13m-67c-up' } },
  })
  await (service as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(session, entry)
  assert.match(claims[0]?.attemptKey ?? '', /^crypto_15m_btc_13m_67c_single_entry_hold_v2:/)
  assert.equal(claims[0]?.maxPrice, .67)
  assert.equal(claims[0]?.executionMaxPrice, .72)
  assert.deepEqual(submissions, [{ tokenId: 'up', amount: 1.10, maxSpend: 1.10, maxPrice: .72 }])
})

test('the paused-by-default ETH 14m/68c single-entry hold runtime waits for 14m and signs only its fixed 5c tolerance', async t => {
  const market = { asset: 'ETH' as const, eventSlug: 'eth-14m-68c', conditionId: 'eth-14m-68c', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
  const engine = new CryptoFifteenMinuteSingleEntryHoldEngine(market, { startMinute: 14, targetPrice: .68, maxSnapshotQuoteAgeMs: 5_000 })
  engine.updateAsk('DOWN', .67, 840_000); engine.updateAsk('UP', .33, 840_000)
  assert.deepEqual(engine.advance(840_000), [])
  engine.updateAsk('DOWN', .68, 840_100)
  const entry = engine.advance(840_100)[0]!
  const session = { engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: new Set<number>(), pendingEntries: [], processingEntries: false }
  const submissions: unknown[] = []
  t.mock.method(repository, 'claimSingleEntryHoldAttempt', () => ({ claimed: true }))
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  const service = new CryptoFifteenMinuteThresholdService({
    asset: 'ETH', strategyKey: 'crypto_15m_eth_14m_68c_single_entry_hold_v3', strategyMode: 'single_entry_hold', bidirectionalStartMinute: 14,
    takeoverMinutes: [14], targetPrice: .68, buyMaxPrice: .73, orderAmountUsd: 1.10, maxSpendUsd: 1.10, realOrdersEnabled: true,
  }, {
    now: () => 840_100, onStatus: () => {}, isTradingAllowed: async () => true, isStrategyRunning: () => true,
    submitOrder: async input => { submissions.push(input); return { orderId: 'eth-14m-68c-down' } },
  })
  await (service as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(session, entry)
  assert.deepEqual(submissions, [{ tokenId: 'down', amount: 1.10, maxSpend: 1.10, maxPrice: .73 }])
})

test('a single-entry hold BUY never invokes the reversal SELL controller', async t => {
  const market = { asset: 'BTC' as const, eventSlug: 'no-reverse', conditionId: 'no-reverse', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
  const engine = new CryptoFifteenMinuteSingleEntryHoldEngine(market, { startMinute: 13, targetPrice: .67, maxSnapshotQuoteAgeMs: 5_000 })
  engine.updateAsk('UP', .66, 780_000); engine.updateAsk('DOWN', .34, 780_000); engine.advance(780_000)
  engine.updateAsk('UP', .67, 780_100)
  const entry = engine.advance(780_100)[0]!
  let reverseCalls = 0
  const session = {
    engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: new Set<number>(), pendingEntries: [], processingEntries: false,
    bestBids: { UP: .66, DOWN: .34 },
    reversal: {
      reverseForEntry: () => { reverseCalls += 1 },
      registerBuyOrder: () => {},
      snapshot: () => [],
    },
  }
  t.mock.method(repository, 'claimSingleEntryHoldAttempt', () => ({ claimed: true }))
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  const service = new CryptoFifteenMinuteThresholdService({
    asset: 'BTC', strategyKey: 'crypto_15m_btc_13m_67c_single_entry_hold_v2', strategyMode: 'single_entry_hold', bidirectionalStartMinute: 13,
    takeoverMinutes: [13], targetPrice: .67, buyMaxPrice: .90, orderAmountUsd: 1.10, maxSpendUsd: 1.10, realOrdersEnabled: true,
  }, {
    now: () => 780_100, onStatus: () => {}, isTradingAllowed: async () => true, isStrategyRunning: () => true,
    submitOrder: async () => ({ orderId: 'single-entry-buy' }),
  })
  await (service as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(session, entry)
  assert.equal(reverseCalls, 0)
})

test('a restarted or duplicate single-entry worker cannot submit a second market entry', async t => {
  const market = { asset: 'BTC' as const, eventSlug: 'durable-single-entry', conditionId: 'durable-single-entry', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
  const makeEngineWithEntry = (outcome: 'UP' | 'DOWN') => {
    const engine = new CryptoFifteenMinuteSingleEntryHoldEngine(market, { startMinute: 13, targetPrice: .67, maxSnapshotQuoteAgeMs: 5_000 })
    engine.updateAsk(outcome, .66, 780_000)
    engine.updateAsk(outcome === 'UP' ? 'DOWN' : 'UP', .34, 780_000)
    engine.advance(780_000)
    engine.updateAsk(outcome, .67, 780_100)
    return { engine, entry: engine.advance(780_100)[0]! }
  }
  const first = makeEngineWithEntry('UP')
  const second = makeEngineWithEntry('DOWN')
  const locks = new Set<string>()
  const submissions: unknown[] = []
  t.mock.method(repository, 'claimSingleEntryHoldAttempt', (input: { strategyKey: string; conditionId: string }) => {
    const key = `${input.strategyKey}:${input.conditionId}`
    if (locks.has(key)) return { claimed: false }
    locks.add(key)
    return { claimed: true }
  })
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  const createService = () => new CryptoFifteenMinuteThresholdService({
    asset: 'BTC', strategyKey: 'crypto_15m_btc_13m_67c_single_entry_hold_v2', strategyMode: 'single_entry_hold', bidirectionalStartMinute: 13,
    takeoverMinutes: [13], targetPrice: .67, buyMaxPrice: .72, orderAmountUsd: 1.10, maxSpendUsd: 1.10, realOrdersEnabled: true,
  }, {
    now: () => 780_100, onStatus: () => {}, isTradingAllowed: async () => true, isStrategyRunning: () => true,
    submitOrder: async input => { submissions.push(input); return { orderId: `buy-${submissions.length}` } },
  })
  const sessionFor = (engine: CryptoFifteenMinuteSingleEntryHoldEngine, entry: FifteenMinuteThresholdEntry) => ({
    engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: new Set<number>(), pendingEntries: [], processingEntries: false,
  })
  const firstService = createService()
  const secondService = createService()
  await (firstService as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(sessionFor(first.engine, first.entry), first.entry)
  await (secondService as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(sessionFor(second.engine, second.entry), second.entry)
  assert.equal(submissions.length, 1)
})

test('the authenticated User WS trade schema credits only a known strategy order', () => {
  const market = { asset: 'BTC' as const, eventSlug: 'user-ws', conditionId: 'user-ws', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
  const engine = new CryptoFifteenMinuteAdditiveThresholdEngine(market, {
    takeoverMinutes: [10, 11, 12, 13], targetPrice: .65, finalMinuteTargetPrice: .60,
    maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  const reversal = new CryptoFifteenMinuteReversalController({
    market, sellSlippage: .20, getBestBid: () => .60,
    submitSell: async () => ({ orderId: 'not-used' }),
  })
  reversal.registerBuyOrder('our-buy', 'up')
  const session = {
    engine, lastError: null, lastEntry: null, refreshedCheckpointAtMs: new Set<number>(), pendingEntries: [], processingEntries: false,
    bestBids: { UP: .60, DOWN: .40 }, reversal,
  }
  const service = new CryptoFifteenMinuteThresholdService({ asset: 'BTC', targetPrice: .65, realOrdersEnabled: false }, { onStatus: () => {} })

  ;(service as unknown as { session: unknown }).session = session
  ;(service as unknown as { handleUserWsMessage: (active: unknown, raw: string) => void }).handleUserWsMessage(session, JSON.stringify({
    event_type: 'trade', market: 'user-ws', asset_id: 'up', side: 'BUY', size: '1.25', price: '.65',
    id: 'trade-1', taker_order_id: 'our-buy',
  }))
  ;(service as unknown as { handleUserWsMessage: (active: unknown, raw: string) => void }).handleUserWsMessage(session, JSON.stringify({
    event_type: 'trade', market: 'user-ws', asset_id: 'up', side: 'BUY', size: '9', price: '.65',
    id: 'someone-else', taker_order_id: 'not-ours',
  }))

  assert.equal(reversal.snapshot().find((position) => position.tokenId === 'up')?.confirmedShares, 1.25)
})
