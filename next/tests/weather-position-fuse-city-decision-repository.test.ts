import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('城市级 SPECI 熔断决策按事件持久化并可清理', async (t) => {
  const dbPath = path.join(tmpdir(), `poly-lite-city-fuse-decision-${randomUUID()}.db`)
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

  assert.equal(repository.getCityFuseDecision('city-evt'), null)
  repository.recordCityFuseDecision({
    eventSlug: 'city-evt',
    action: 'pass',
    reason: 'SPECI 暂未实质改变温度',
    recheckAt: null,
    evidenceKey: 'speci-impact:1:2026-09-04:frequency:3',
  })
  const passed = repository.getCityFuseDecision('city-evt')
  assert.ok(passed)
  assert.equal(passed.action, 'pass')
  assert.equal(passed.recheck_at, null)

  repository.recordCityFuseDecision({
    eventSlug: 'city-evt',
    action: 'fuse',
    reason: 'SPECI 模型主路跨档',
    recheckAt: null,
    evidenceKey: 'speci-impact:1:2026-09-04:model_bucket_shift:9',
  })
  const fused = repository.getCityFuseDecision('city-evt')
  assert.ok(fused)
  assert.equal(fused.action, 'fuse')
  assert.equal(fused.evidence_key, 'speci-impact:1:2026-09-04:model_bucket_shift:9')
})
