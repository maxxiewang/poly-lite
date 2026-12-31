import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { NextRequest } from 'next/server'
import { GET } from '../app/api/weather-dashboard/nwp/route'
import { claimQWeatherPoll, saveQWeatherPoll } from '../app/api/weather-dashboard/nwp/qweather-archive'
import { claimTomorrowPoll, saveTomorrowPoll } from '../app/api/weather-dashboard/nwp/tomorrow-archive'
import { closeDatabase, getDatabase } from '../database/db'
import { hourlyForecastSnapshotSlots } from '../app/weather/qweather-snapshot-slots'

test('past local days read only the selected city and date, even on refresh', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nwp-history-'))
  const original = process.env.DB_PATH
  process.env.DB_PATH = path.join(directory, 'archive.sqlite')
  t.after(() => {
    closeDatabase()
    if (original === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = original
    rmSync(directory, { recursive: true, force: true })
  })
  const upstream = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected network call') })
  const read = (date: string, city = 49) => GET(new NextRequest(
    `http://localhost/api/weather-dashboard/nwp?cityId=${city}&date=${date}&refresh=1`))
  for (const invalid of ['2024-02-30', '9999-12-31', '', '2024-2-01']) {
    assert.equal((await read(invalid)).status, 400)
  }
  const date = '2024-02-29'
  const slot = '2024-02-28T23:50:00.000Z'
  const point = { time: date + 'T08:00', temperature: 17, forecastAtUtc: '2024-02-29T00:00:00.000Z' }
  claimQWeatherPoll(49, date, slot)
  saveQWeatherPoll(49, date, slot, [point])
  claimTomorrowPoll(49, date, slot)
  saveTomorrowPoll(49, date, slot, [point])
  const db = getDatabase()
  for (const table of ['qweather_forecast_polls', 'tomorrow_hourly_forecast_polls']) {
    db.prepare(`UPDATE ${table} SET checked_at_utc = ?`).run(slot)
  }
  const result = await (await read(date)).json()
  assert.equal(result.date, date)
  assert.deepEqual(result.models, [])
  for (const snapshots of [result.qweatherSnapshots, result.tomorrowSnapshots]) {
    assert.equal(snapshots.length, 1)
    assert.equal(hourlyForecastSnapshotSlots(snapshots, date, result.timezone)[0].hour, 8)
  }
  for (const empty of [await read('2024-03-01'), await read(date, 27)]) {
    assert.equal(empty.status, 200)
    const payload = await empty.json()
    assert.equal(payload.qweatherStatus, 'empty')
    assert.equal(payload.tomorrowStatus, 'empty')
  }
  db.exec('DROP TABLE qweather_forecast_polls')
  const partial = await (await read(date)).json()
  assert.equal(partial.qweatherStatus, 'failed')
  assert.equal(partial.tomorrowSnapshots.length, 1)
  assert.equal(upstream.mock.callCount(), 0)
})
