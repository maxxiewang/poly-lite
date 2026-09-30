import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('forecast polls share unchanged revisions and preserve every capture time', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'qweather-archive-'))
  const originalPath = process.env.DB_PATH
  process.env.DB_PATH = path.join(directory, 'archive.sqlite')
  const { claimQWeatherPoll, saveQWeatherPoll } = await import('../app/api/weather-dashboard/nwp/qweather-archive')
  const { closeDatabase, getDatabase } = await import('../database/db')
  try {
    const date = '2026-09-30'
    const point = { time: `${date}T11:00`, temperature: 27.1, forecastAtUtc: '2026-09-30T03:00:00.000Z' }
    const first = '2026-09-30T02:40:00.000Z'
    const second = '2026-09-30T02:50:00.000Z'
    assert.equal(claimQWeatherPoll(49, date, first), true)
    assert.equal(claimQWeatherPoll(49, date, first), false)
    assert.equal(saveQWeatherPoll(49, date, first, [point]), 'saved')
    assert.equal(claimQWeatherPoll(49, date, second), true)
    assert.equal(saveQWeatherPoll(49, date, second, [point]), 'unchanged')
    const db = getDatabase()
    assert.equal((db.prepare('SELECT COUNT(*) AS count FROM qweather_forecast_revisions').get() as { count: number }).count, 1)
    assert.equal((db.prepare('SELECT COUNT(*) AS count FROM qweather_forecast_polls WHERE revision_id IS NOT NULL').get() as { count: number }).count, 2)
  } finally {
    closeDatabase()
    if (originalPath === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = originalPath
    rmSync(directory, { recursive: true, force: true })
  }
})
