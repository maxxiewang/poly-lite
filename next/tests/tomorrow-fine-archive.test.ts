import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, readdir, rm, mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { weatherCities } from '../app/weather/cities'
import { localForecastTime } from '../app/api/weather-dashboard/nwp/forecast-time'
import { captureFineForecast, readFineArchive } from '../app/api/weather-dashboard/nwp/tomorrow-fine-archive'
import { GET, POST } from '../app/api/weather-dashboard/nwp/fine/route'

// Isolated files and mocked fetch only: no production DB, environment file or network.
test('capture archives raw five-minute forecasts, deduplicates polls, and exposes read-only history', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tomorrow-5m-test-'))
  const names = ['TOMORROW_IO_API_KEY', 'TOMORROW_IO_API_KEY_2', 'TOMORROW_IO_API_KEY_3', 'TOMORROW_IO_API_KEY_4', 'TOMORROW_IO_ENABLED', 'TOMORROW_5M_ARCHIVE_DIR']
  const originalEnv = names.map((n) => process.env[n])
  const originalFetch = globalThis.fetch
  const city = weatherCities.find((c) => c.timezone === 'Europe/Madrid')!
  const date = localForecastTime(new Date().toISOString(), city.timezone)!.slice(0, 10)
  const now = new Date().toISOString()
  let forecastRequests = 0
  const raw = { data: { timelines: [{ timestep: '5m', intervals: [{ startTime: now, values: { temperature: 22.3 } }] }] } }
  process.env.TOMORROW_IO_ENABLED = 'true'
  process.env.TOMORROW_IO_API_KEY = 'fine-test-key'
  names.slice(1, 4).forEach((n) => delete process.env[n])
  process.env.TOMORROW_5M_ARCHIVE_DIR = root
  globalThis.fetch = async (input, init) => {
    if (String(input).includes('tomorrow.io')) {
      forecastRequests++
      assert.equal(init?.cache, 'no-store')
      const body = JSON.parse(String(init?.body))
      assert.deepEqual(body.timesteps, ['5m'])
      assert.equal(body.endTime, 'nowPlus6h')
      return Response.json(raw)
    }
    return Response.json([{ icaoId: city.airportCode, reportTime: now, rawOb: `METAR ${city.airportCode} 251400Z 22/10`, temp: 22.1 }])
  }
  try {
    await Promise.all([captureFineForecast(city, root), captureFineForecast(city, root)])
    await captureFineForecast(city, root)
    assert.equal(forecastRequests, 1)
    const dir = path.join(root, String(city.id), date)
    const files = await readdir(dir)
    assert.equal(files.length, 1)
    const stored = JSON.parse(await readFile(path.join(dir, files[0]), 'utf8'))
    assert.deepEqual(stored.rawForecast, raw)
    assert.equal(stored.points[0].temperature, 22.3)
    assert.equal(stored.observations[0].temperature, 22.1)
    assert.ok(Date.parse(stored.capturedAtUtc) >= Date.parse(stored.startedAtUtc))
    const archive = await readFineArchive(city, date, root)
    assert.equal(archive.snapshots.length, 1)
    assert.equal(archive.observations[0].firstSeenAt, stored.capturedAtUtc)
    const response = await GET(new NextRequest(`http://localhost/api/weather-dashboard/nwp/fine?cityId=${city.id}&date=${date}`))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).snapshots.length, 1)
    assert.equal(forecastRequests, 1, 'GET must never fetch current forecast for a past decision')
    assert.equal((await GET(new NextRequest(`http://localhost/api/weather-dashboard/nwp/fine?cityId=${city.id}&date=2026-02-30`))).status, 400)
    assert.equal((await GET(new NextRequest('http://localhost/api/weather-dashboard/nwp/fine?cityId=999999'))).status, 404)
    process.env.TOMORROW_IO_ENABLED = 'false'
    const disabled = await POST(new NextRequest(`http://localhost/api/weather-dashboard/nwp/fine?cityId=${city.id}&date=${date}`))
    assert.equal(disabled.status, 200)
    assert.ok((await disabled.json()).captureError)
    assert.equal(forecastRequests, 1)
    // Keep first-seen METAR values even if a later snapshot contains a correction.
    const corrected = { ...stored, capturedAtUtc: new Date(Date.parse(stored.capturedAtUtc) + 1_000).toISOString(), observations: [{ ...stored.observations[0], temperature: 99 }] }
    await writeFile(path.join(dir, '9999999999999.json'), JSON.stringify(corrected))
    const again = await readFineArchive(city, date, root)
    assert.equal(again.observations[0].temperature, 22.1)
    // Explicit empty day, never fabricate old forecasts using today's endpoint.
    assert.equal((await readFineArchive(city, '2020-01-01', root)).snapshots.length, 0)
    await mkdir(path.join(root, String(city.id), '2020-01-02'), { recursive: true })
    await writeFile(path.join(root, String(city.id), '2020-01-02', '123.json'), '{broken')
    assert.equal((await GET(new NextRequest(`http://localhost/api/weather-dashboard/nwp/fine?cityId=${city.id}&date=2020-01-02`))).status, 500)
  } finally {
    globalThis.fetch = originalFetch
    names.forEach((n, i) => { if (originalEnv[i] === undefined) delete process.env[n]; else process.env[n] = originalEnv[i] })
    await rm(root, { recursive: true, force: true })
  }
})

test('failed polls remain explicit and never become fabricated forecast snapshots', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tomorrow-5m-failure-'))
  const names = ['TOMORROW_IO_API_KEY', 'TOMORROW_IO_API_KEY_2', 'TOMORROW_IO_API_KEY_3', 'TOMORROW_IO_API_KEY_4', 'TOMORROW_IO_ENABLED']
  const originalEnv = names.map((n) => process.env[n])
  const originalFetch = globalThis.fetch
  const city = weatherCities.find((c) => c.timezone === 'Europe/Madrid')!
  const date = localForecastTime(new Date().toISOString(), city.timezone)!.slice(0, 10)
  process.env.TOMORROW_IO_ENABLED = 'true'
  process.env.TOMORROW_IO_API_KEY = 'fine-failure-test-key'
  names.slice(1, 4).forEach((n) => delete process.env[n])
  globalThis.fetch = async () => new Response('{}', { status: 503 })
  try {
    await captureFineForecast(city, root)
    const data = await readFineArchive(city, date, root)
    assert.equal(data.snapshots.length, 0)
    assert.equal(data.observations.length, 0)
    assert.equal(data.polls.length, 1)
    assert.equal(data.polls[0].forecastError, 'HTTP 503')
    assert.equal(data.polls[0].observationError, 'HTTP 503')
  } finally {
    globalThis.fetch = originalFetch
    names.forEach((n, i) => { if (originalEnv[i] === undefined) delete process.env[n]; else process.env[n] = originalEnv[i] })
    await rm(root, { recursive: true, force: true })
  }
})
