import assert from 'node:assert/strict'
import test from 'node:test'

import { parseTomorrowHours } from '../app/api/weather-dashboard/nwp/tomorrow'

test('Tomorrow.io hourly temperatures use the airport local date and chart hours', () => {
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
  ])
})
