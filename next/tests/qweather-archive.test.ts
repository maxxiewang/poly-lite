import assert from 'node:assert/strict'
import test from 'node:test'

import { weatherCities } from '../app/weather/cities'
import { qweatherArchiveSlot } from '../app/api/weather-dashboard/nwp/qweather-archive-schedule'
import { selectArchivedQWeatherPoints } from '../app/api/weather-dashboard/nwp/qweather-archive'

test('archive schedule follows the city clock and includes a pre-06:00 capture', () => {
  const qingdao = weatherCities.find((city) => city.id === 49)!
  assert.deepEqual(qweatherArchiveSlot(qingdao, new Date('2026-09-29T21:50:00Z')), {
    date: '2026-09-30', slotUtc: '2026-09-29T21:50:00.000Z',
  })
  assert.equal(qweatherArchiveSlot(qingdao, new Date('2026-09-30T03:30:00Z')), null)
  assert.ok(qweatherArchiveSlot(qingdao, new Date('2026-09-30T12:50:00Z')))
  assert.equal(qweatherArchiveSlot(qingdao, new Date('2026-09-30T13:10:00Z')), null)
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
