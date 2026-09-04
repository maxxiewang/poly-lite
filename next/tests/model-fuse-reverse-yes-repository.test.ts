import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('反向 YES 独立表支持幂等信号、租约和双腿订单留痕', async (t) => {
  const dbPath = path.join(tmpdir(), `poly-lite-reverse-yes-${randomUUID()}.db`)
  process.env.DB_PATH = dbPath
  const [{ getDatabase, closeDatabase }, { modelFuseReverseYesRepository: repository }] = await Promise.all([
    import('@/database/db'),
    import('@/database/repositories/model-fuse-reverse-yes-repository'),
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
    if (error instanceof Error && error.message.includes('Could not locate the bindings file')) {
      t.skip('当前 Node 运行时缺少 better-sqlite3 原生绑定')
      return
    }
    throw error
  }
  const tables = getDatabase().prepare(`SELECT name FROM sqlite_master
    WHERE type='table' AND name LIKE 'model_fuse_reverse_yes_%' ORDER BY name`).all() as Array<{ name: string }>
  assert.deepEqual(tables.map((row) => row.name), [
    'model_fuse_reverse_yes_orders',
    'model_fuse_reverse_yes_signals',
  ])

  const input = {
    fuseExitId: 536,
    sourceSignalId: 47849,
    eventId: 12,
    eventSlug: 'highest-temperature-in-madrid-on-august-26',
    stationIcao: 'LEMD',
    cityName: 'Madrid',
    localDate: '2026-08-26',
    bucketLabel: '29°C',
    yesAssetId: 'yes-29',
    noAssetId: 'no-29',
    entryModelPredictionC: 31.2,
    entryModelRoundedC: 31,
    triggerModelPredictionC: 29.4,
    triggerModelRoundedC: 29,
    modelPredictionRoute: 'taf_metar_fusion',
    triggerSnapshot: { current: { modelPredictionC: 29.4 } },
    entryAskCap: 0.35,
    baseShares: 5,
    minNotionalUsd: 1,
    exitMultiplier: 2,
    marketExpiresAt: '2026-08-27T00:00:00.000Z',
    shadow: false,
    reason: '模型主路下移进入持仓档',
  } as const

  // This isolated test owns an empty database. Supply the referenced parent
  // records instead of relying on a production schema or disabling FK checks.
  getDatabase().exec(`
    CREATE TABLE weather_position_fuse_exits (id INTEGER PRIMARY KEY);
    CREATE TABLE model_agreement_trade_signals (id INTEGER PRIMARY KEY);
    INSERT INTO weather_position_fuse_exits(id) VALUES (536);
    INSERT INTO model_agreement_trade_signals(id) VALUES (47849);
  `)

  const first = repository.arm(input)
  const duplicate = repository.arm(input)
  assert.ok(first)
  assert.equal(duplicate?.id, first?.id)
  const signalCount = getDatabase().prepare('SELECT COUNT(*) AS total FROM model_fuse_reverse_yes_signals').get() as { total: number }
  assert.equal(signalCount.total, 1)

  const claimed = repository.claimActionable('test-worker', 5, 30)
  assert.equal(claimed.length, 1)
  assert.equal(claimed[0].id, first!.id)
  assert.equal(repository.claimActionable('second-worker', 5, 30).length, 0)
  assert.equal(repository.releaseLease(first!.id, 'test-worker', null), true)
  assert.equal(repository.claimActionable('second-worker', 5, 30).length, 1)

  const entryId = repository.createOrder({
    signalId: first!.id,
    leg: 'entry_buy',
    stage: 'GTD',
    attempt: 1,
    side: 'BUY',
    tokenId: 'yes-29',
    bestBid: 0.31,
    bestAsk: 0.34,
    limitPrice: 0.32,
    requestedShares: 5,
    expirationAt: '2026-08-27T00:00:00.000Z',
  })
  repository.updateOrder(entryId, {
    exchange_order_id: 'buy-order-1',
    status: 'filled',
    filled_shares: 5,
    average_fill_price: 0.32,
    remaining_shares: 0,
    response_json: JSON.stringify({ status: 'matched' }),
  })
  const exitId = repository.createOrder({
    signalId: first!.id,
    parentOrderId: entryId,
    leg: 'exit_sell',
    stage: 'GTD',
    attempt: 1,
    side: 'SELL',
    tokenId: 'yes-29',
    bestBid: 0.31,
    bestAsk: 0.34,
    limitPrice: 0.64,
    requestedShares: 5,
    expirationAt: '2026-08-27T00:00:00.000Z',
  })
  assert.ok(exitId > entryId)
  const orders = repository.listOrdersForSignals([first!.id])
  assert.equal(orders.length, 2)
  assert.deepEqual(orders.map((order) => order.leg), ['entry_buy', 'exit_sell'])
  assert.equal(orders[0].average_fill_price, 0.32)
})
