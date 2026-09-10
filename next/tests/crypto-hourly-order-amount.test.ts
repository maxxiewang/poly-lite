import assert from 'node:assert/strict'
import test from 'node:test'

import { cryptoHourlyThresholdRepository as repository } from '../database/repositories/crypto-hourly-threshold-repository'
import { CryptoHourlyThresholdService } from '../services/crypto-hourly/crypto-hourly-threshold-service'
import { CryptoHourlyThresholdEngine } from '../services/crypto-hourly/threshold-engine'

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
