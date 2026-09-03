import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('人工托管按 conditionId 持久化，并可由 NO asset 阻止重新买入', async (t) => {
  const dbPath = path.join(tmpdir(), `poly-lite-manual-control-${randomUUID()}.db`)
  process.env.DB_PATH = dbPath
  const [{ closeDatabase }, { manualTradingControlRepository: repository }, orderClient] = await Promise.all([
    import('@/database/db'),
    import('@/database/repositories/manual-trading-control-repository'),
    import('@/services/polymarket/fak-order-client'),
  ])
  t.after(() => {
    closeDatabase()
    rmSync(dbPath, { force: true })
    rmSync(`${dbPath}-shm`, { force: true })
    rmSync(`${dbPath}-wal`, { force: true })
  })

  const conditionId = '0xchengdu31'
  const assetId = 'chengdu-31-no'
  assert.equal(repository.isManaged({ conditionId, assetId }), false)

  repository.setManaged({
    conditionId,
    assetId,
    eventSlug: 'highest-temperature-in-chengdu-on-september-3-2026',
    title: 'Will the highest temperature in Chengdu be 31°C on September 3?',
    enabled: true,
  })
  assert.equal(repository.isConditionManaged(conditionId), true)
  assert.equal(repository.isAssetManaged(assetId), true)
  assert.deepEqual(Array.from(repository.listManagedConditionIds([conditionId])), [conditionId])
  assert.equal(repository.listManaged().length, 1)
  await assert.rejects(
    orderClient.placePolymarketGtdOrder({ tokenId: assetId, price: 0.5, size: 5, expiration: 2_000_000_000 }),
    /manual_trading_control/,
  )

  repository.setManaged({ conditionId, assetId, enabled: false })
  assert.equal(repository.isManaged({ conditionId, assetId }), false)
  assert.equal(repository.listManaged().length, 0)
})
