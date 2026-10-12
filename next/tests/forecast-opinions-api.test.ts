import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { NextRequest } from 'next/server'

test('NWP opinion API reads separate QWeather and Tomorrow.io archives including brief revisions', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nwp-opinions-'))
  const originalPath = process.env.DB_PATH
  process.env.DB_PATH = path.join(directory, 'archive.sqlite')
  const { getDatabase, closeDatabase } = await import('../database/db')
  const { claimQWeatherPoll, saveQWeatherPoll } = await import('../app/api/weather-dashboard/nwp/qweather-archive')
  const { claimTomorrowPoll, saveTomorrowPoll } = await import('../app/api/weather-dashboard/nwp/tomorrow-archive')
  try {
    const date = '2026-09-30'
    const cityId = 49
    const captures = [
      { utc: '2026-09-29T23:50:00.000Z', peakQ: '13:00', peakT: '14:00' },
      { utc: '2026-09-30T00:10:00.000Z', peakQ: '12:00', peakT: '14:00' },
    ]
    for (const { utc, peakQ, peakT } of captures) {
      assert.equal(claimQWeatherPoll(cityId, date, utc), true)
      assert.equal(saveQWeatherPoll(cityId, date, utc, ['08:00', '12:00', '13:00', '14:00', '21:00'].map((hour) => ({
        time: `${date}T${hour}`,
        temperature: hour === peakQ ? 29 : 25,
        forecastAtUtc: new Date(`${date}T${hour}:00+08:00`).toISOString(),
      }))), 'saved')
      assert.equal(claimTomorrowPoll(cityId, date, utc), true)
      assert.equal(saveTomorrowPoll(cityId, date, utc, ['08:00', '12:00', '13:00', '14:00', '21:00'].map((hour) => ({
        time: `${date}T${hour}`, temperature: hour === peakT ? 28 : 24,
      }))), utc === captures[0].utc ? 'saved' : 'unchanged')
      const db = getDatabase()
      db.prepare('UPDATE qweather_forecast_polls SET checked_at_utc = ? WHERE city_id = ? AND slot_utc = ?').run(utc, cityId, utc)
      db.prepare('UPDATE tomorrow_hourly_forecast_polls SET checked_at_utc = ? WHERE city_id = ? AND slot_utc = ?').run(utc, cityId, utc)
    }
    const { GET } = await import('../app/api/weather-dashboard/nwp/opinions/route')
    const response = await GET(new NextRequest(`http://localhost/api/weather-dashboard/nwp/opinions?cityId=${cityId}&date=${date}`))
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.timezone, 'Asia/Shanghai')
    assert.equal(body.sources.qweather.captureCount, 2)
    assert.deepEqual(body.sources.qweather.captures.map((item: { peak: { firstLocal: string } }) => item.peak.firstLocal), ['13:00', '12:00'])
    assert.equal(body.sources.qweather.hourly[0].hourLocal, '08:00')
    assert.equal(body.sources.qweather.hourly[0].peak.firstLocal, '13:00')
    assert.equal(body.sources.tomorrow.hourly[0].peak.firstLocal, '14:00')
    assert.ok(body.sources.qweather.missingHourlyCohorts.includes('10:00'))
    const overviewResponse = await GET(new NextRequest(`http://localhost/api/weather-dashboard/nwp/opinions?overview=1&date=${date}`))
    assert.equal(overviewResponse.status, 200)
    const overview = await overviewResponse.json()
    const qingdao = overview.cities.find((item: { cityId: number }) => item.cityId === cityId)
    assert.equal(qingdao.status, 'available')
    assert.equal(qingdao.sources.qweather.current.peak.firstLocal, '12:00')
    assert.equal(qingdao.sources.tomorrow.current.peak.firstLocal, '14:00')
    assert.equal(qingdao.sources.qweather.notableChanges.length, 1)
  } finally {
    closeDatabase()
    if (originalPath === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = originalPath
    rmSync(directory, { recursive: true, force: true })
  }
})
