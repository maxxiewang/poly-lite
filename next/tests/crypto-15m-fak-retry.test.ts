import assert from 'node:assert/strict'
import test from 'node:test'

import { CryptoFifteenMinuteThresholdService, isDefinitiveCLOBRejection, isRetryAskInRange } from '../services/crypto-15m/crypto-15m-threshold-service'
import { CryptoFifteenMinuteAdditiveThresholdEngine, CryptoFifteenMinuteThresholdEngine, type FifteenMinuteThresholdEntry } from '../services/crypto-15m/threshold-engine'
import { cryptoFifteenMinuteThresholdRepository as repository } from '../database/repositories/crypto-15m-threshold-repository'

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

test('service uses fresh retry price and enforces retry boundaries', async t => {
  for (const scenario of ['success', 'retry-rejected', 'out-of-range', 'expired', 'timeout', 'disabled', 'audit-failed', 'quote-failed']) {
    await t.test(scenario, async t => {
      const market = { asset: 'BTC' as const, eventSlug: 'test', conditionId: 'test', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
      const engine = new CryptoFifteenMinuteThresholdEngine(market, { takeoverMinutes: [10, 11, 12, 13, 14], targetPrice: .65, maxSnapshotDelayMs: 5000, maxSnapshotQuoteAgeMs: 5000 })
      engine.updateAsk('UP', .60, 600_000)
      engine.updateAsk('DOWN', .40, 600_000)
      engine.advance(600_000)
      engine.updateAsk('UP', .66, 700_000)
      assert.ok(engine.advance(700_000))
      const entry: FifteenMinuteThresholdEntry = { asset: 'BTC', eventSlug: 'test', conditionId: 'test', tokenId: 'up', outcome: 'UP', targetPrice: .65, observedAsk: .66, crossedAtMs: 700_000, takeoverMinute: 10 }
      const session = { engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: new Set<number>(), lockedOutcome: null, pendingEntries: [], processingEntries: false }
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
  const engine = new CryptoFifteenMinuteThresholdEngine(market, { takeoverMinutes: [10, 11, 12, 13, 14], targetPrice: .65, maxSnapshotDelayMs: 5000, maxSnapshotQuoteAgeMs: 5000 })
  engine.updateAsk('UP', .60, 600_000)
  engine.updateAsk('DOWN', .40, 600_000)
  engine.advance(600_000)
  engine.updateAsk('UP', .65, 700_000)
  const entry = engine.advance(700_000)
  assert.ok(entry)
  const session = { engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: new Set<number>(), lockedOutcome: null, pendingEntries: [], processingEntries: false }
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

test('an additive event may add only to its first claimed direction', async t => {
  const market = { asset: 'ETH' as const, eventSlug: 'test', conditionId: 'direction-lock', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000 }
  const engine = new CryptoFifteenMinuteAdditiveThresholdEngine(market, {
    takeoverMinutes: [10, 11, 12, 13, 14], additiveTakeoverMinutes: [11, 12, 13, 14],
    targetPrice: .75, maxSnapshotDelayMs: 5_000, maxSnapshotQuoteAgeMs: 5_000,
  })
  const session = { engine, lastError: null, lastEntry: null, refreshedCheckpointAtMs: new Set<number>(), lockedOutcome: null, pendingEntries: [], processingEntries: false }
  const submissions: unknown[] = []; const suppressed: unknown[] = []
  t.mock.method(repository, 'claimAttempt', () => ({ claimed: true }))
  t.mock.method(repository, 'markAttemptSubmitted', () => true)
  t.mock.method(repository, 'recordSuppressedAttempt', (input: unknown) => { suppressed.push(input); return true })
  const service = new CryptoFifteenMinuteThresholdService({ asset: 'ETH', targetPrice: .75, realOrdersEnabled: true }, {
    now: () => 700_000, onStatus: () => {}, isTradingAllowed: async () => true,
    submitOrder: async input => { submissions.push(input); return { orderId: 'submitted' } },
  })

  engine.updateAsk('UP', .70, 600_000); engine.updateAsk('DOWN', .30, 600_000); engine.advance(600_000)
  engine.updateAsk('UP', .75, 600_100)
  const up = engine.advance(600_100)[0]!
  await (service as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(session, up)
  assert.equal(session.lockedOutcome, 'UP')
  assert.equal(submissions.length, 1)

  engine.updateAsk('UP', .30, 660_000); engine.updateAsk('DOWN', .70, 660_000); engine.advance(660_000)
  engine.updateAsk('DOWN', .75, 660_100)
  const down = engine.advance(660_100).find((entry) => entry.outcome === 'DOWN')!
  await (service as unknown as { handleEntry: (session: unknown, entry: unknown) => Promise<void> }).handleEntry(session, down)
  assert.equal(submissions.length, 1)
  assert.equal(suppressed.length, 1)
})
