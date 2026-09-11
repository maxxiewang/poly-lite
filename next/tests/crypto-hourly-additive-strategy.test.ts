import assert from 'node:assert/strict'
import test from 'node:test'

import {
  cryptoHourlyThresholdRepository as repository,
  type ClaimCryptoHourlyThresholdAttemptInput,
} from '../database/repositories/crypto-hourly-threshold-repository'
import { CRYPTO_HOURLY_STRATEGY_LEGS } from '../services/crypto-hourly/crypto-hourly-threshold-service'
import { CryptoHourlyThresholdEngine, type CryptoHourlyMarket } from '../services/crypto-hourly/threshold-engine'

const START = Date.UTC(2026, 8, 8, 14, 0, 0)

const market: CryptoHourlyMarket = {
  asset: 'BTC',
  eventSlug: 'bitcoin-up-or-down-example',
  conditionId: '0xadditive',
  windowStartMs: START,
  windowEndMs: START + 60 * 60_000,
  upTokenId: 'up-token',
  downTokenId: 'down-token',
}

function attempt(strategyKey: string): ClaimCryptoHourlyThresholdAttemptInput {
  return {
    attemptKey: `${market.conditionId}:${strategyKey}`,
    strategyKey,
    conditionId: market.conditionId,
    asset: market.asset,
    eventSlug: market.eventSlug,
    tokenId: market.upTokenId,
    outcome: 'UP',
    windowStartAt: new Date(market.windowStartMs).toISOString(),
    windowEndAt: new Date(market.windowEndMs).toISOString(),
    snapshot: { favouriteAsk: .79 },
    entry: { outcome: 'UP' },
    requestedNotionalUsd: 1.10,
    maxSpendUsd: 1.10,
    maxPrice: .80,
  }
}

test('hourly production matrix contains baseline and late-fallback independent legs', () => {
  assert.deepEqual(CRYPTO_HOURLY_STRATEGY_LEGS, [
    { assets: ['BTC'], strategyKey: 'btc_50m_80c', prewarmMinute: 45, snapshotMinute: 50, targetPrice: .80 },
    { assets: ['BTC'], strategyKey: 'btc_53m_80c', prewarmMinute: 45, snapshotMinute: 53, targetPrice: .80 },
    { assets: ['BTC'], strategyKey: 'btc_55m_80c_fallback', prewarmMinute: 45, snapshotMinute: 55, targetPrice: .80 },
    { assets: ['ETH'], strategyKey: 'eth_47m_80c', prewarmMinute: 45, snapshotMinute: 47, targetPrice: .80 },
    { assets: ['ETH'], strategyKey: 'eth_53m_80c', prewarmMinute: 45, snapshotMinute: 53, targetPrice: .80 },
    { assets: ['ETH'], strategyKey: 'eth_56m_70c_fallback', prewarmMinute: 45, snapshotMinute: 56, targetPrice: .70 },
  ])
})

test('two additive legs can both enter the same market and direction', () => {
  const first = new CryptoHourlyThresholdEngine(market, { snapshotMinute: 50, targetPrice: .80 })
  const second = new CryptoHourlyThresholdEngine(market, { snapshotMinute: 53, targetPrice: .80 })
  const firstSnapshot = START + 50 * 60_000
  const secondSnapshot = START + 53 * 60_000

  for (const engine of [first, second]) {
    engine.updateAsk('UP', .79, firstSnapshot)
    engine.updateAsk('DOWN', .21, firstSnapshot)
  }
  assert.equal(first.advance(firstSnapshot), null)
  assert.equal(second.advance(secondSnapshot), null)

  for (const engine of [first, second]) engine.updateAsk('UP', .80, secondSnapshot + 1)
  assert.equal(first.advance(secondSnapshot + 1)?.outcome, 'UP')
  assert.equal(second.advance(secondSnapshot + 1)?.outcome, 'UP')
})

test('attempt ledger idempotency is per leg, not per market', () => {
  const first = attempt('test_btc_50m_80c')
  const second = attempt('test_btc_53m_80c')

  assert.equal(repository.claimAttempt(first).claimed, true)
  assert.equal(repository.claimAttempt(second).claimed, true)
  assert.equal(repository.claimAttempt(first).claimed, false)
})
