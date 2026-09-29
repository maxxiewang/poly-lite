import assert from 'node:assert/strict'
import test from 'node:test'
import { WeatherBackend } from '../weather-mcp/backend'

const now = new Date('2026-09-17T04:10:00Z') // 12:10 in Chongqing
const models = [
  { key: 'qweather', label: 'QWeather', points: [
    { time: '2026-09-17T13:00', temperature: 30 }, { time: '2026-09-17T14:00', temperature: 31 }, { time: '2026-09-17T15:00', temperature: 30 },
  ] },
  { key: 'tomorrow', label: 'Tomorrow.io', points: [
    { time: '2026-09-17T13:00', temperature: 29 }, { time: '2026-09-17T15:00', temperature: 31 }, { time: '2026-09-17T16:00', temperature: 30 },
  ] },
  { key: 'tomorrow_15m', label: 'Tomorrow.io 15m', points: [
    { time: '2026-09-17T14:15', temperature: 31.2 }, { time: '2026-09-17T14:30', temperature: 31.2 }, { time: '2026-09-17T14:45', temperature: 30.5 },
  ] },
  { key: 'gfs_global', label: 'NOAA GFS', points: [{ time: '2026-09-17T16:00', temperature: 33 }] },
  { key: 'hrrr_conus', label: 'NOAA HRRR', points: [
    { time: '2026-09-17T15:00', temperature: 30 }, { time: '2026-09-17T16:00', temperature: 29 },
  ] },
]

test('NWP outlook reports local peak ties, provider grouping and US-only NOAA', async () => {
  const source = new WeatherBackend(undefined, async (url) => {
    assert.equal(new URL(String(url)).pathname, '/api/weather-dashboard/nwp')
    return Response.json({ success: true, cityId: 6, date: '2026-09-17', timezone: 'Asia/Shanghai',
      models, errors: [], qweatherStatus: 'available', tomorrowStatus: 'available', tomorrow15mStatus: 'available' })
  }, () => now)
  const result = await source.nwpPeaks(6)
  assert.deepEqual(result.providerGroupsAvailable, ['qweather', 'tomorrow'])
  assert.equal(result.models.length, 3)
  assert.equal(result.models[2].peakInRemainingForecast?.lastLocal, '14:30')
  assert.deepEqual(result.remainingPeakRangeLocal, { first: '14:00', last: '15:00', spreadMinutes: 60, excludedBoundaryPeakModels: [] })
})

test('NWP outlook rejects wrong-day data and reports missing short-horizon forecast', async () => {
  const make = (date: string) => new WeatherBackend(undefined, async () => Response.json({
    success: true, cityId: 6, date, timezone: 'Asia/Shanghai', models: models.slice(0, 2), errors: [],
    qweatherStatus: 'available', tomorrowStatus: 'available', tomorrow15mStatus: 'no_today',
  }), () => now)
  await assert.rejects(make('2026-09-16').nwpPeaks(6), { code: 'INVALID_NWP' })
  const result = await make('2026-09-17').nwpPeaks(6)
  assert.equal(result.models[2].status, 'no_today')
  assert.equal(result.models[2].peakInRemainingForecast, null)
})

test('US outlook includes only NOAA HRRR and filters unrelated model errors', async () => {
  const source = new WeatherBackend(undefined, async () => Response.json({
    success: true, cityId: 27, date: '2026-09-17', timezone: 'America/New_York', models,
    errors: ['NOAA GFS: HTTP 503', 'ECMWF IFS: HTTP 503'], qweatherStatus: 'available', tomorrowStatus: 'available', tomorrow15mStatus: 'available',
  }), () => new Date('2026-09-17T16:10:00Z'))
  const result = await source.nwpPeaks(27)
  assert.deepEqual(result.models.map((model) => model.key), ['qweather', 'tomorrow', 'tomorrow_15m', 'hrrr_conus'])
  assert.equal(result.models[3].status, 'available')
  assert.deepEqual(result.errors, [])
})

test('US outlook reports missing NOAA HRRR explicitly', async () => {
  const source = new WeatherBackend(undefined, async () => Response.json({
    success: true, cityId: 27, date: '2026-09-17', timezone: 'America/New_York', models: models.slice(0, 4),
    errors: ['NOAA HRRR: HTTP 503'], qweatherStatus: 'available', tomorrowStatus: 'available', tomorrow15mStatus: 'available',
  }), () => new Date('2026-09-17T16:10:00Z'))
  const result = await source.nwpPeaks(27)
  assert.equal(result.models[3].status, 'failed')
  assert.deepEqual(result.errors, ['NOAA HRRR: HTTP 503'])
})

test('short forecast ending at its highest point does not pull the observation range early', async () => {
  const source = new WeatherBackend(undefined, async () => Response.json({
    success: true, cityId: 27, date: '2026-09-17', timezone: 'America/New_York',
    models: [
      { key: 'qweather', label: '和风', points: [{ time: '2026-09-17T16:00', temperature: 21 }, { time: '2026-09-17T17:00', temperature: 20 }] },
      { key: 'tomorrow_15m', label: 'Tomorrow.io 15 分钟', points: [{ time: '2026-09-17T09:15', temperature: 16 }, { time: '2026-09-17T09:30', temperature: 17 }] },
    ], errors: [], qweatherStatus: 'available', tomorrowStatus: 'no_today', tomorrow15mStatus: 'available',
  }), () => new Date('2026-09-17T07:00:00Z'))
  const result = await source.nwpPeaks(27)
  assert.equal(result.models[2].remainingPeakAtCoverageBoundary, true)
  assert.deepEqual(result.remainingPeakRangeLocal, { first: '16:00', last: '16:00', spreadMinutes: 0, excludedBoundaryPeakModels: ['tomorrow_15m'] })
})
