import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('strategy controls seed existing production behavior and persist audited changes', async (t) => {
  const dbPath = path.join(tmpdir(), `poly-lite-strategy-control-${randomUUID()}.db`)
  process.env.DB_PATH = dbPath
  const [{ closeDatabase }, { strategyRuntimeControlRepository: repository }, { CRYPTO_STRATEGY_CATALOG }] = await Promise.all([
    import('@/database/db'),
    import('@/database/repositories/strategy-runtime-control-repository'),
    import('@/services/strategy-control/strategy-catalog'),
  ])
  t.after(() => {
    closeDatabase()
    rmSync(dbPath, { force: true })
    rmSync(`${dbPath}-shm`, { force: true })
    rmSync(`${dbPath}-wal`, { force: true })
  })

  repository.ensureTable()
  const seeded = repository.list()
  assert.equal(seeded.length, CRYPTO_STRATEGY_CATALOG.length)
  for (const strategy of CRYPTO_STRATEGY_CATALOG) {
    const row = seeded.find((candidate) => candidate.strategy_key === strategy.key)
    assert.equal(row?.state, strategy.initialState)
    assert.equal(row?.version, 1)
  }

  const key = 'btc_50m_80c'
  const paused = repository.setState({
    strategyKey: key, state: 'paused', expectedVersion: 1, changedBy: 'test-operator', reason: 'test pause',
  })
  assert.equal(paused.state, 'paused')
  assert.equal(paused.version, 2)
  assert.throws(() => repository.setState({
    strategyKey: key, state: 'running', expectedVersion: 1, changedBy: 'test-operator', reason: 'stale update',
  }), /version conflict/)
})

test('runtime gate serves memory and fails closed after a refresh error', async () => {
  let rows: Array<{ strategy_key: string; state: 'running' | 'paused'; version: number; updated_at: string }> = [
    { strategy_key: 'btc_50m_80c', state: 'running', version: 1, updated_at: 'now' },
  ]
  let fail = false
  const heartbeats: Array<{ lifecycle: string; strategies: Array<{ strategyKey: string; state: string; version: number }> }> = []
  const { StrategyRuntimeGate } = await import('@/services/strategy-control/strategy-runtime-gate')
  const gate = new StrategyRuntimeGate(['btc_50m_80c'], {
    workerId: 'crypto-hourly-threshold-live',
    refreshIntervalMs: 100,
    repository: {
      ensureTable() {},
      listForKeys() {
        if (fail) throw new Error('database unavailable')
        return rows.map((row) => ({ ...row, changed_by: 'test', reason: '', created_at: 'now' }))
      },
      upsertHeartbeats(input) { heartbeats.push(input) },
      countFreshActiveInstances() { return new Map([['btc_50m_80c', 1]]) },
    },
  })
  gate.start()
  assert.equal(gate.isRunning('btc_50m_80c'), false)
  assert.equal(heartbeats.at(-1)?.lifecycle, 'starting')
  gate.markReady()
  assert.equal(gate.isRunning('btc_50m_80c'), true)
  assert.equal(heartbeats.at(-1)?.lifecycle, 'running')
  rows = [{ strategy_key: 'btc_50m_80c', state: 'paused', version: 2, updated_at: 'later' }]
  await new Promise((resolve) => setTimeout(resolve, 130))
  assert.equal(gate.isRunning('btc_50m_80c'), false)
  assert.equal(heartbeats.at(-1)?.strategies[0]?.version, 2)
  fail = true
  rows = [{ strategy_key: 'btc_50m_80c', state: 'running', version: 3, updated_at: 'latest' }]
  await new Promise((resolve) => setTimeout(resolve, 130))
  assert.equal(gate.isRunning('btc_50m_80c'), false)
  assert.equal(heartbeats.at(-1)?.lifecycle, 'degraded')
  gate.stop('test complete')
  assert.equal(heartbeats.at(-1)?.lifecycle, 'stopping')
})
