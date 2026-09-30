import assert from 'node:assert/strict'
import test from 'node:test'

import { weatherCities } from '../app/weather/cities'
import { fetchTomorrowHourly, fetchTomorrowQuarterHourly, tomorrowApiKeys } from '../app/api/weather-dashboard/nwp/tomorrow'

test('Tomorrow.io retries a rate-limited key and skips it on the next request', async () => {
  const names = ['TOMORROW_IO_API_KEY', 'TOMORROW_IO_API_KEY_2', 'TOMORROW_IO_API_KEY_3', 'TOMORROW_IO_API_KEY_4'] as const
  const original = names.map((name) => process.env[name])
  const originalFetch = globalThis.fetch
  process.env.TOMORROW_IO_API_KEY = 'tomorrow-test-primary'
  process.env.TOMORROW_IO_API_KEY_2 = 'tomorrow-test-backup'
  delete process.env.TOMORROW_IO_API_KEY_3
  delete process.env.TOMORROW_IO_API_KEY_4
  const usedKeys: string[] = []
  globalThis.fetch = async (_input, init) => {
    const key = new Headers(init?.headers).get('apikey') ?? ''
    usedKeys.push(key)
    if (key === 'tomorrow-test-primary') return new Response('{}', { status: 429, headers: { 'retry-after': '60' } })
    if (init?.method === 'POST') return Response.json({ data: { timelines: [{ timestep: '15m', intervals: [{ startTime: '2026-09-30T03:15:00Z', values: { temperature: 27 } }] }] } })
    return Response.json({ timelines: { hourly: [{ time: '2026-09-30T03:00:00Z', values: { temperature: 26 } }] } })
  }
  try {
    const city = weatherCities.find((item) => item.id === 49)!
    assert.deepEqual(tomorrowApiKeys(), ['tomorrow-test-primary', 'tomorrow-test-backup'])
    const hourly = await fetchTomorrowHourly(city, '2026-09-30', true)
    const quarter = await fetchTomorrowQuarterHourly(city, '2026-09-30', true)
    assert.equal(hourly.points[0]?.temperature, 26)
    assert.equal(quarter.points[0]?.temperature, 27)
    assert.deepEqual(usedKeys, ['tomorrow-test-primary', 'tomorrow-test-backup', 'tomorrow-test-backup'])
  } finally {
    globalThis.fetch = originalFetch
    names.forEach((name, index) => { if (original[index] === undefined) delete process.env[name]; else process.env[name] = original[index] })
  }
})
