import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('SPECI 熔断决策按事件与持仓持久化并可清理', async (t) => {
  const dbPath = path.join(tmpdir(), `poly-lite-fuse-decision-${randomUUID()}.db`)
  process.env.DB_PATH = dbPath
  const [{ closeDatabase }, { weatherPositionFuseRepository: repository }] = await Promise.all([
    import('@/database/db'),
    import('@/database/repositories/weather-position-fuse-repository'),
  ])
  t.after(() => {
    closeDatabase()
    rmSync(dbPath, { force: true })
    rmSync(`${dbPath}-shm`, { force: true })
    rmSync(`${dbPath}-wal`, { force: true })
  })
  try {
    repository.ensureTables()
  } catch (error) {
    if (error instanceof Error && /Could not locate the bindings file|better_sqlite3\.node|NODE_MODULE_VERSION/.test(error.message)) {
      t.skip('当前 Node 运行时缺少 better-sqlite3 原生绑定')
      return
    }
    throw error
  }

  assert.equal(repository.getFuseDecision('evt', 'no-30'), null)
  repository.recordFuseDecision({
    eventSlug: 'evt',
    assetId: 'no-30',
    action: 'hold',
    reason: '暂时不卖',
    recheckAt: null,
    evidenceKey: 'speci-impact:1:2026-09-04:frequency:3',
  })
  const held = repository.getFuseDecision('evt', 'no-30')
  assert.ok(held)
  assert.equal(held.action, 'hold')
  assert.equal(held.recheck_at, null)

  repository.recordFuseDecision({
    eventSlug: 'evt',
    assetId: 'no-30',
    action: 'exit',
    reason: '模型主路已进入持仓档',
    recheckAt: null,
    evidenceKey: 'speci-impact:1:2026-09-04:model_bucket_shift:9',
  })
  const exited = repository.getFuseDecision('evt', 'no-30')
  assert.ok(exited)
  assert.equal(exited.action, 'exit')
  assert.equal(exited.evidence_key, 'speci-impact:1:2026-09-04:model_bucket_shift:9')

  repository.clearFuseDecision('evt', 'no-30')
  assert.equal(repository.getFuseDecision('evt', 'no-30'), null)
})
