import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('旧天气熔断事件表会迁移并保留 SPECI 冲击审计', async (t) => {
  const dbPath = path.join(tmpdir(), `poly-lite-speci-impact-${randomUUID()}.db`)
  process.env.DB_PATH = dbPath
  const [{ getDatabase, closeDatabase }, { weatherPositionFuseRepository: repository }] = await Promise.all([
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
    getDatabase().exec(`CREATE TABLE weather_position_fuse_events (
      event_id INTEGER PRIMARY KEY, event_slug TEXT NOT NULL UNIQUE,
      station_icao TEXT NOT NULL, city_name TEXT NOT NULL,
      metar_dedupe_key TEXT NOT NULL, metar_observed_at TEXT NOT NULL,
      metar_raw TEXT NOT NULL, abnormal_codes TEXT NOT NULL,
      enforced INTEGER NOT NULL, created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`)
    repository.ensureTables()
  } catch (error) {
    if (error instanceof Error && /Could not locate the bindings file|better_sqlite3\.node|NODE_MODULE_VERSION/.test(error.message)) {
      t.skip('当前 Node 运行时缺少 better-sqlite3 原生绑定')
      return
    }
    throw error
  }

  repository.recordEventFuse({
    eventId: 27,
    eventSlug: 'highest-temperature-in-busan-on-august-27',
    stationIcao: 'RKPK',
    cityName: 'Busan',
    metarDedupeKey: 'speci-impact:27:2026-08-27:model_bucket_shift:3',
    metarObservedAt: '2026-08-27T00:42:00.000Z',
    metarRaw: 'SPECI RKPK 270042Z 18004KT 9999 SCT020 29/25 Q1008=',
    abnormalCodes: ['SPECI_MODEL_BUCKET_SHIFT'],
    weatherSource: 'SPECI',
    localDate: '2026-08-27',
    triggerType: 'speci_impact',
    triggerReason: 'SPECI 触发后模型主路由 31.4°C（31°C档）变为 31.6°C（32°C档）',
    triggerSnapshot: { speciCount: 1, cause: 'model_bucket_shift' },
    enforced: true,
  })

  const row = getDatabase().prepare('SELECT * FROM weather_position_fuse_events WHERE event_id=27').get() as Record<string, unknown>
  assert.equal(row.trigger_type, 'speci_impact')
  assert.equal(row.weather_source, 'SPECI')
  assert.match(String(row.trigger_reason), /模型主路由/)
  assert.deepEqual(JSON.parse(String(row.trigger_snapshot_json)), { speciCount: 1, cause: 'model_bucket_shift' })

  repository.recordEventFuse({
    eventId: 28,
    eventSlug: 'highest-temperature-in-beijing-on-august-28',
    stationIcao: 'ZBAA',
    cityName: 'Beijing',
    metarDedupeKey: 'TAF:legacy-risk',
    metarObservedAt: '2026-08-27T21:00:00.000Z',
    metarRaw: 'TAF ZBAA 272100Z 2800/2906 TEMPO 2808/2812 TSRA=',
    abnormalCodes: ['TSRA'],
    weatherSource: 'TAF',
    localDate: '2026-08-28',
    triggerType: 'abnormal_weather',
    triggerReason: '旧版 TAF 熔断记录',
    enforced: true,
  })
  assert.equal(repository.isEventFused('highest-temperature-in-busan-on-august-27'), true)
  assert.equal(repository.isEventFused('highest-temperature-in-beijing-on-august-28'), false)
  assert.equal(repository.countEventFuses(), 1)
  assert.deepEqual(repository.listRecentEventFuses().map((item) => item.weather_source), ['SPECI'])

  assert.deepEqual(repository.getSellControl(), { enabled: true, updatedAt: null })
  const paused = repository.setSellEnabled(false)
  assert.equal(paused.enabled, false)
  assert.ok(paused.updatedAt)
  assert.equal(repository.getSellControl().enabled, false)
  assert.equal(repository.setSellEnabled(true).enabled, true)
  assert.equal(repository.getSellControl().enabled, true)
})
