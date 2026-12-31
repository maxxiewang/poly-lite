import assert from 'node:assert/strict'
import test from 'node:test'

import { selectTomorrowSnapshots } from '../app/api/weather-dashboard/nwp/tomorrow-archive'
import { supportsHourlyForecastSnapshots, weatherCities } from '../app/weather/cities'
import { hourlyForecastSnapshotSlots } from '../app/weather/qweather-snapshot-slots'

test('hourly snapshot collection and display include all mainland cities and retain other cities scoring at least three', () => {
  const mainlandIds = [4, 5, 6, 7, 8, 10, 48, 49]
  const previousIds = weatherCities.filter(city => (city.experience.score ?? -1) >= 3).map(city => city.id)
  const eligible = weatherCities.filter(supportsHourlyForecastSnapshots)
  assert.deepEqual(new Set(eligible.map(city => city.id)), new Set([...mainlandIds, ...previousIds]))
})

test('Tomorrow.io keeps each hourly capture and selects the last complete forecast cohort', () => {
  const earlier = [
    { time: '2026-09-30T10:00', temperature: 26.1 },
    { time: '2026-09-30T11:00', temperature: 27.0 },
  ]
  const later = [
    { time: '2026-09-30T10:00', temperature: 26.4 },
    { time: '2026-09-30T11:00', temperature: 27.3 },
  ]
  const snapshots = selectTomorrowSnapshots([
    { checked_at_utc: '2026-09-30T01:50:00.000Z', points_json: JSON.stringify(later) },
    { checked_at_utc: '2026-09-30T01:20:00.000Z', points_json: JSON.stringify(earlier) },
  ], '2026-09-30', 'Asia/Shanghai')
  assert.equal(snapshots.length, 2)
  const slots = hourlyForecastSnapshotSlots(snapshots, '2026-09-30', 'Asia/Shanghai')
  assert.equal(slots.length, 1)
  assert.equal(slots[0].hour, 10)
  assert.equal(slots[0].snapshot.capturedAtLocal, '2026-09-30T09:50')
  assert.deepEqual(slots[0].snapshot.points, later)
})
