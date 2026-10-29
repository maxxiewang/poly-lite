import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { weatherCities } from '../app/weather/cities'
import { OpenMeteoForecasts, modelPeakSummary } from '../app/api/weather-dashboard/nwp/open-meteo'
import { localForecastTime } from '../app/api/weather-dashboard/nwp/forecast-time'
import { GET } from '../app/api/weather-dashboard/nwp/model-peaks/route'

const city = weatherCities.find((item) => item.id === 49)!
const date = '2026-10-29'
const body = () => ({ hourly: {
  time: ['13:00', '15:00', '16:00', '21:00', '22:00'].map((time) => `${date}T${time}`),
  temperature_2m: [30, 19.6, 19.6, 18, 31],
} })

test('shared forecasts coalesce reads and preserve the real capture time until expiry or refresh', async () => {
  let now = new Date('2026-10-29T06:50:00Z')
  let requests = 0
  const forecasts = new OpenMeteoForecasts(async (input, init) => {
    requests++
    const url = new URL(String(input))
    assert.equal(url.searchParams.get('timezone'), 'Asia/Shanghai')
    assert.equal(url.searchParams.get('latitude'), String(city.latitude))
    assert.equal(url.searchParams.get('start_date'), date)
    assert.equal(init?.cache, 'no-store')
    return Response.json(body())
  }, () => now)
  const [first, concurrent] = await Promise.all([
    forecasts.read(city, date, 'ecmwf_ifs'), forecasts.read(city, date, 'ecmwf_ifs'),
  ])
  assert.equal(requests, 1)
  assert.strictEqual(first, concurrent)
  assert.equal(first.capturedAtLocal, `${date}T14:50`)
  now = new Date('2026-10-29T06:59:00Z')
  assert.equal((await forecasts.read(city, date, 'ecmwf_ifs')).capturedAtLocal, `${date}T14:50`)
  assert.equal(requests, 1)
  now = new Date('2026-10-29T07:00:00Z')
  assert.equal((await forecasts.read(city, date, 'ecmwf_ifs')).capturedAtLocal, `${date}T15:00`)
  assert.equal(requests, 2)
  await forecasts.read(city, date, 'ecmwf_ifs', true)
  assert.equal(requests, 3)
})

test('model peaks use remaining city-local hours, preserve tied peaks and report empty coverage', async () => {
  const forecasts = new OpenMeteoForecasts(async () => Response.json(body()), () => new Date('2026-10-29T06:50:00Z'))
  const forecast = await forecasts.read(city, date, 'dwd_icon')
  const summary = modelPeakSummary(forecast, date)
  assert.equal(summary.status, 'available')
  assert.deepEqual(summary.peak, { temperatureC: 19.6, firstLocal: '15:00', lastLocal: '16:00', tiedHoursLocal: ['15:00', '16:00'] })
  assert.equal(modelPeakSummary({ ...forecast, capturedAtLocal: `${date}T21:01` }, date).status, 'no_today')
  assert.equal(modelPeakSummary({ ...forecast, capturedAtLocal: '2026-10-30T00:00' }, date).peak, null)
  assert.equal(modelPeakSummary(forecast, '2026-10-30').peak, null)
})

test('invalid forecasts are not cached and a failed request can recover', async () => {
  let bad = true
  const forecasts = new OpenMeteoForecasts(async () => Response.json(bad ? { hourly: { time: [date], temperature_2m: [] } } : body()))
  await assert.rejects(forecasts.read(city, date, 'dwd_icon'), /无有效逐小时温度/)
  bad = false
  assert.equal((await forecasts.read(city, date, 'dwd_icon')).points.length, 5)
  await assert.rejects(forecasts.read(city, date, 'hrrr_conus'), /仅支持美国城市/)
})

test('capture labels follow the city date even when UTC is on the following day', async () => {
  const newYork = weatherCities.find((item) => item.id === 27)!
  const forecasts = new OpenMeteoForecasts(async () => Response.json({ hourly: {
    time: ['2026-10-28T21:00'], temperature_2m: [19.6],
  } }), () => new Date('2026-10-29T00:30:00Z'))
  const forecast = await forecasts.read(newYork, '2026-10-28', 'ecmwf_ifs')
  assert.equal(forecast.capturedAtLocal, '2026-10-28T20:30')
  assert.equal(modelPeakSummary(forecast, '2026-10-28').peak?.firstLocal, '21:00')
})

test('card summary needs no archive database, keeps partial provider failures and validates city IDs', async () => {
  const originalFetch = globalThis.fetch
  let requests = 0
  globalThis.fetch = async (input) => {
    requests++
    const url = new URL(String(input))
    if (url.pathname.endsWith('/dwd-icon')) return new Response('offline', { status: 503 })
    const today = url.searchParams.get('start_date')!
    return Response.json({ hourly: { time: [`${today}T21:00`], temperature_2m: [19.6] } })
  }
  try {
    const unknown = await GET(new NextRequest('http://localhost/api/weather-dashboard/nwp/model-peaks?cityId=nope'))
    assert.equal(unknown.status, 404)
    assert.equal(requests, 0)
    const response = await GET(new NextRequest('http://localhost/api/weather-dashboard/nwp/model-peaks?cityId=49'))
    const result = await response.json()
    assert.equal(response.status, 200)
    assert.equal(result.cityId, 49)
    assert.equal(result.date, localForecastTime(new Date().toISOString(), city.timezone)!.slice(0, 10))
    assert.notEqual(result.sources.ecmwf_ifs.status, 'failed')
    assert.ok(result.sources.ecmwf_ifs.capturedAtUtc)
    assert.equal(result.sources.dwd_icon.status, 'failed')
    assert.equal(result.sources.dwd_icon.capturedAtLocal, null)
    assert.equal(requests, 2)
  } finally { globalThis.fetch = originalFetch }
})

test('curve and card share the same successful model fetches', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'model-peaks-'))
  const originalPath = process.env.DB_PATH
  const originalFetch = globalThis.fetch
  process.env.DB_PATH = path.join(directory, 'isolated.sqlite')
  let requests = 0
  globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    if (url.hostname !== 'api.open-meteo.com') throw new Error('Unexpected forecast provider in fixture')
    requests++
    const today = url.searchParams.get('start_date')!
    return Response.json({ hourly: { time: [`${today}T15:00`, `${today}T21:00`], temperature_2m: [19.6, 18] } })
  }
  try {
    const { GET: curve } = await import('../app/api/weather-dashboard/nwp/route')
    const response = await curve(new NextRequest('http://localhost/api/weather-dashboard/nwp?cityId=3&refresh=1'))
    const result = await response.json()
    assert.equal(response.status, 200)
    assert.deepEqual(result.models.filter((item: { key: string }) => ['ecmwf_ifs', 'dwd_icon', 'gfs_global'].includes(item.key))
      .map((item: { key: string }) => item.key), ['ecmwf_ifs', 'dwd_icon', 'gfs_global'])
    assert.equal(requests, 3)
    const card = await (await GET(new NextRequest('http://localhost/api/weather-dashboard/nwp/model-peaks?cityId=3'))).json()
    assert.equal(requests, 3, 'the card reuses forecasts loaded for the curve')
    assert.equal(card.sources.ecmwf_ifs.capturedAtUtc, result.models[0].capturedAtUtc)
    assert.equal(card.sources.dwd_icon.capturedAtUtc, result.models[1].capturedAtUtc)
  } finally {
    globalThis.fetch = originalFetch
    const { closeDatabase } = await import('../database/db')
    closeDatabase()
    if (originalPath === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = originalPath
    rmSync(directory, { recursive: true, force: true })
  }
})
