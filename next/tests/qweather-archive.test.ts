import assert from 'node:assert/strict'
import test from 'node:test'

import { defaultWeatherCities } from '../app/weather/default-cities'
import { cities as entryCities } from '../weather-entry/cities'
import { weatherCities } from '../app/weather/cities'
import { qweatherArchiveSlot } from '../app/api/weather-dashboard/nwp/qweather-archive-schedule'
import { selectArchivedQWeatherPoints, selectQWeatherSnapshots } from '../app/api/weather-dashboard/nwp/qweather-archive'

test('QWeather polls each entry and mainland city once', () => {
  const expected = new Set([...entryCities.map(city => city.id), 4, 5, 6, 7, 8, 10, 48, 49])
  assert.equal(defaultWeatherCities.length, expected.size)
  assert.deepEqual(new Set(defaultWeatherCities.map(city => city.id)), expected)
})

test('archive schedule follows the city clock and includes a pre-06:00 capture', () => {
  const qingdao = weatherCities.find((city) => city.id === 49)!
  assert.deepEqual(qweatherArchiveSlot(qingdao, new Date('2026-09-29T21:50:00Z')), {
    date: '2026-09-30', slotUtc: '2026-09-29T21:50:00.000Z',
  })
  assert.equal(qweatherArchiveSlot(qingdao, new Date('2026-09-30T03:30:00Z')), null)
  assert.ok(qweatherArchiveSlot(qingdao, new Date('2026-09-30T12:50:00Z')))
  assert.ok(qweatherArchiveSlot(qingdao, new Date('2026-09-30T13:10:00Z')))
  assert.equal(qweatherArchiveSlot(qingdao, new Date('2026-09-30T15:50:00Z'))?.date, '2026-10-01')
})

test('an elapsed hour uses the last forecast captured before that hour', () => {
  const point = { time: '2026-09-30T11:00', forecastAtUtc: '2026-09-30T03:00:00.000Z' }
  const archived = selectArchivedQWeatherPoints([
    { checked_at_utc: '2026-09-30T03:10:00.000Z', points_json: JSON.stringify([{ ...point, temperature: 28.2 }]) },
    { checked_at_utc: '2026-09-30T02:50:00.000Z', points_json: JSON.stringify([{ ...point, temperature: 27.1 }]) },
    { checked_at_utc: '2026-09-30T02:20:00.000Z', points_json: JSON.stringify([{ ...point, temperature: 26.8 }]) },
  ], 'Asia/Shanghai', new Date('2026-09-30T03:30:00Z'))
  assert.equal(archived.length, 1)
  assert.equal(archived[0].temperature, 27.1)
  assert.equal(archived[0].capturedAtLocal, '2026-09-30T10:50')
})

test('historical snapshots keep each successful capture, even when forecasts are unchanged', () => {
  const points = [
    { time: '2026-09-30T10:00', temperature: 25, forecastAtUtc: '2026-09-30T02:00:00.000Z' },
    { time: '2026-09-30T11:00', temperature: 27, forecastAtUtc: '2026-09-30T03:00:00.000Z' },
  ]
  const snapshots = selectQWeatherSnapshots([
    { checked_at_utc: '2026-09-30T01:50:00.000Z', points_json: JSON.stringify(points) },
    { checked_at_utc: '2026-09-30T01:40:00.000Z', points_json: JSON.stringify(points) },
  ], '2026-09-30', 'Asia/Shanghai')
  assert.equal(snapshots.length, 2)
  assert.equal(snapshots[0].capturedAtLocal, '2026-09-30T09:50')
  assert.deepEqual(snapshots[0].points, points)
  assert.equal(snapshots[1].capturedAtLocal, '2026-09-30T09:40')
})
