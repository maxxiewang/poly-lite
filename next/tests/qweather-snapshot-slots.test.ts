import assert from 'node:assert/strict'
import test from 'node:test'

import { qweatherSnapshotSlots, type QWeatherSnapshot } from '../app/weather/qweather-snapshot-slots'

function snapshot(capturedAtLocal: string, capturedAtUtc: string, firstHour: number): QWeatherSnapshot {
  return {
    capturedAtLocal, capturedAtUtc,
    points: [firstHour, firstHour + 1].map((hour) => ({ time: `2026-09-30T${String(hour).padStart(2, '0')}:00`, temperature: hour + 10 })),
  }
}

test('each forecast-hour cohort uses the last capture before that hour and keeps its full future curve', () => {
  const slots = qweatherSnapshotSlots([
    snapshot('2026-09-30T09:20', '2026-09-30T01:20:00.000Z', 10),
    snapshot('2026-09-30T10:10', '2026-09-30T02:10:00.000Z', 11),
    snapshot('2026-09-30T09:50', '2026-09-30T01:50:00.000Z', 10),
  ], '2026-09-30', 'Asia/Shanghai')
  assert.deepEqual(slots.map((slot) => slot.hour), [10, 11])
  assert.equal(slots[0].snapshot.capturedAtLocal, '2026-09-30T09:50')
  assert.deepEqual(slots[0].snapshot.points.map((point) => point.time), ['2026-09-30T10:00', '2026-09-30T11:00'])
})

test('a cohort is unavailable if its first forecast hour was not captured', () => {
  const slots = qweatherSnapshotSlots([
    snapshot('2026-09-30T09:50', '2026-09-30T01:50:00.000Z', 11),
  ], '2026-09-30', 'Asia/Shanghai')
  assert.deepEqual(slots, [])
})
