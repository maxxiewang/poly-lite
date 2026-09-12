import assert from 'node:assert/strict'
import test from 'node:test'

test('retry audit records execution cap while preserving signal threshold and claim ownership', async () => {
  process.env.DB_PATH = ':memory:'
  const { cryptoFifteenMinuteThresholdRepository: repository } = await import('../database/repositories/crypto-15m-threshold-repository')
  const { default: getDatabase } = await import('../database/db')
  const input = { asset: 'BTC' as const, strategyKey: 'test', conditionId: 'test', eventSlug: 'test', tokenId: 'up', outcome: 'UP' as const, windowStartAt: '2026-09-10T00:00:00Z', windowEndAt: '2026-09-10T00:15:00Z', snapshots: [], entry: { targetPrice: .65 }, requestedShares: 5, requestedNotionalUsd: 3.25, maxSpendUsd: 3.35, maxPrice: .65, executionMaxPrice: .90 }
  assert.equal(repository.claim(input).claimed, true)
  assert.equal(repository.recordRetry('missing', .66), false)
  assert.equal(repository.recordRetry('test', .66), true)
  const row = getDatabase().prepare('SELECT max_price, execution_max_price, retry_price, entry_json FROM crypto_15m_threshold_orders WHERE condition_id=?').get('test') as { max_price: number; execution_max_price: number | null; retry_price: number | null; entry_json: string }
  assert.equal(row.max_price, .65)
  assert.equal(row.execution_max_price, .90)
  assert.equal(row.retry_price, .66)
  assert.equal(JSON.parse(row.entry_json).targetPrice, .65)
  assert.equal(repository.claim(input).claimed, false)
  assert.equal(repository.markSubmitted('test', { orderId: 'accepted' }, 'accepted'), true)
  assert.equal(repository.recordRetry('test', .67), false)
})
