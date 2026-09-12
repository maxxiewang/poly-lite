import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

const KEY = 'crypto_15m_btc_13m_67c_single_entry_hold_v2'
const WORKER = 'crypto-15m-btc-threshold-live'

function controlRequest(expectedVersion: number) {
  return new Request('http://control.test/api/crypto-strategies/controls', {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      origin: 'http://control.test',
      host: 'control.test',
    },
    body: JSON.stringify({
      strategyKeys: [KEY],
      state: 'running',
      changedBy: 'test-operator',
      reason: 'verify safe enable authorization',
      expectedVersions: { [KEY]: expectedVersion },
    }),
  })
}

test('the control API only enables a Worker-confirmed safe pause and rejects stale pages', async (t) => {
  const dbPath = path.join(tmpdir(), `poly-lite-strategy-control-api-${randomUUID()}.db`)
  process.env.DB_PATH = dbPath
  process.env.CRYPTO_STRATEGY_CONTROL_API_ENABLED = 'true'
  const [{ closeDatabase }, { strategyRuntimeControlRepository: repository }, { PATCH }] = await Promise.all([
    import('@/database/db'),
    import('@/database/repositories/strategy-runtime-control-repository'),
    import('@/app/api/crypto-strategies/controls/route'),
  ])
  t.after(() => {
    closeDatabase()
    rmSync(dbPath, { force: true })
    rmSync(`${dbPath}-shm`, { force: true })
    rmSync(`${dbPath}-wal`, { force: true })
  })

  repository.ensureTable()
  const paused = repository.setState({
    strategyKey: KEY, state: 'paused', changedBy: 'test-operator', reason: 'prepare API authorization test',
  })
  assert.equal(paused.version, 2)

  const withoutWorker = await PATCH(controlRequest(paused.version))
  assert.equal(withoutWorker.status, 409)
  assert.match((await withoutWorker.json() as { error: string }).error, /cannot be enabled/i)
  assert.equal(repository.listForKeys([KEY])[0]?.state, 'paused')

  const now = new Date().toISOString()
  const instanceId = randomUUID()
  repository.upsertHeartbeats({
    workerId: WORKER,
    instanceId,
    pid: 12345,
    lifecycle: 'running',
    startedAt: now,
    heartbeatAt: now,
    lastError: null,
    strategies: [{ strategyKey: KEY, state: 'paused', version: paused.version }],
  })
  const enabled = await PATCH(controlRequest(paused.version))
  assert.equal(enabled.status, 200)
  assert.equal(repository.listForKeys([KEY])[0]?.state, 'running')

  const pausedAgain = repository.setState({
    strategyKey: KEY, state: 'paused', changedBy: 'test-operator', reason: 'prepare stale version test',
  })
  repository.upsertHeartbeats({
    workerId: WORKER,
    instanceId,
    pid: 12346,
    lifecycle: 'running',
    startedAt: now,
    heartbeatAt: new Date().toISOString(),
    lastError: null,
    strategies: [{ strategyKey: KEY, state: 'paused', version: pausedAgain.version }],
  })
  const stalePage = await PATCH(controlRequest(paused.version))
  assert.equal(stalePage.status, 409)
  assert.match((await stalePage.json() as { error: string }).error, /version conflict/i)
  assert.equal(repository.listForKeys([KEY])[0]?.state, 'paused')
})
