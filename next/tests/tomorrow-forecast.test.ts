import assert from 'node:assert/strict'
import test from 'node:test'

import { parseTomorrowHours, parseTomorrowQuarterHours } from '../app/api/weather-dashboard/nwp/tomorrow'

test('Tomorrow.io hourly temperatures use the airport local date across all hours', () => {
  const points = parseTomorrowHours([
    { time: '2026-09-28T22:00:00Z', values: { temperature: 18.1 } },
    { time: '2026-09-29T05:00:00Z', values: { temperature: 27.4 } },
    { time: '2026-09-29T13:00:00Z', values: { temperature: 21.3 } },
    { time: '2026-09-29T14:00:00Z', values: { temperature: 20.2 } },
    { time: '2026-09-29T04:00:00Z', values: { temperature: null } },
  ], 'Asia/Shanghai', '2026-09-29')

  assert.deepEqual(points, [
    { time: '2026-09-29T06:00', temperature: 18.1 },
    { time: '2026-09-29T13:00', temperature: 27.4 },
    { time: '2026-09-29T21:00', temperature: 21.3 },
    { time: '2026-09-29T22:00', temperature: 20.2 },
  ])
})

test('Tomorrow.io 15-minute points preserve local minutes across the whole day', () => {
  const points = parseTomorrowQuarterHours([
    { startTime: '2026-09-29T13:15:00Z', values: { temperature: 25.1 } },
    { startTime: '2026-09-29T05:30:00Z', values: { temperature: 28.2 } },
    { startTime: '2026-09-29T13:00:00Z', values: { temperature: 25.4 } },
    { startTime: '2026-09-28T21:45:00Z', values: { temperature: 17.9 } },
  ], 'Asia/Shanghai', '2026-09-29')

  assert.deepEqual(points, [
    { time: '2026-09-29T05:45', temperature: 17.9 },
    { time: '2026-09-29T13:30', temperature: 28.2 },
    { time: '2026-09-29T21:00', temperature: 25.4 },
    { time: '2026-09-29T21:15', temperature: 25.1 },
  ])
})
