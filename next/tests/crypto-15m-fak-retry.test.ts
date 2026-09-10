import assert from 'node:assert/strict'
import test from 'node:test'

import { CryptoFifteenMinuteThresholdService, isDefinitiveCLOBRejection, isRetryAskInRange } from '../services/crypto-15m/crypto-15m-threshold-service'
import { CryptoFifteenMinuteThresholdEngine, type FifteenMinuteThresholdEntry } from '../services/crypto-15m/threshold-engine'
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
      const market = { asset: 'BTC' as const, eventSlug: 'test', conditionId: 'test', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000, minOrderSize: 5 }
      const engine = new CryptoFifteenMinuteThresholdEngine(market, { takeoverMinutes: [10, 11, 12, 13, 14], targetPrice: .65, maxSnapshotDelayMs: 5000, maxSnapshotQuoteAgeMs: 5000 })
      engine.updateAsk('UP', .60, 600_000)
      engine.updateAsk('DOWN', .40, 600_000)
      engine.advance(600_000)
      engine.updateAsk('UP', .66, 700_000)
      assert.ok(engine.advance(700_000))
      const entry: FifteenMinuteThresholdEntry = { asset: 'BTC', eventSlug: 'test', conditionId: 'test', tokenId: 'up', outcome: 'UP', targetPrice: .65, observedAsk: .66, crossedAtMs: 700_000, takeoverMinute: 10 }
      const session = { engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: null }
      let now = 700_000
      const calls: { tokenId: string; amount: number; maxSpend: number; maxPrice: number }[] = []
      const caps: number[] = []
      const submitted: unknown[] = []
      t.mock.method(repository, 'claim', () => ({ claimed: true }))
      t.mock.method(repository, 'recordRetry', (_id: string, cap: number) => { caps.push(cap); return scenario !== 'audit-failed' })
      t.mock.method(repository, 'markSubmitted', (_id: string, response: unknown) => { submitted.push(response); return true })
      t.mock.method(repository, 'markRejected', () => true)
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

test('fixed $1.10 budget is audited and skipped when it cannot meet the market minimum', async t => {
  const market = { asset: 'BTC' as const, eventSlug: 'test', conditionId: 'too-small', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900_000, minOrderSize: 5 }
  const engine = new CryptoFifteenMinuteThresholdEngine(market, { takeoverMinutes: [10, 11, 12, 13, 14], targetPrice: .65, maxSnapshotDelayMs: 5000, maxSnapshotQuoteAgeMs: 5000 })
  engine.updateAsk('UP', .60, 600_000)
  engine.updateAsk('DOWN', .40, 600_000)
  engine.advance(600_000)
  engine.updateAsk('UP', .65, 700_000)
  const entry = engine.advance(700_000)
  assert.ok(entry)
  const session = { engine, lastError: null, lastEntry: entry, refreshedCheckpointAtMs: null }
  const claims: unknown[] = []
  const rejections: string[] = []
  let submitted = false
  t.mock.method(repository, 'claim', (input: unknown) => { claims.push(input); return { claimed: true } })
  t.mock.method(repository, 'markRejected', (_id: string, error: string) => { rejections.push(error); return true })
  const service = new CryptoFifteenMinuteThresholdService({ asset: 'BTC', targetPrice: .65, orderAmountUsd: 1.10, maxSpendUsd: 1.10, realOrdersEnabled: true }, {
    now: () => 700_000, onStatus: () => {}, isTradingAllowed: async () => true,
    submitOrder: async () => { submitted = true; return { orderId: 'unexpected' } },
  })
  await (service as unknown as { handleEntry: (session: unknown, entry: FifteenMinuteThresholdEntry) => Promise<void> }).handleEntry(session, entry)
  assert.equal(submitted, false)
  assert.equal(claims.length, 1)
  assert.match(String(session.lastError), /\$1\.10 buy is approximately 1\.69 shares.*minimum 5 shares/)
  assert.equal(rejections.length, 1)
})
