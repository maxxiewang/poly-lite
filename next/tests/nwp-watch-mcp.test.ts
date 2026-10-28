import assert from 'node:assert/strict'
import test from 'node:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

import { weatherCities } from '../app/weather/cities'
import { NwpWatchBackend } from '../nwp-watch-mcp/backend'
import { createNwpWatchServer } from '../nwp-watch-mcp/server'

const checkedAtUtc = '2026-10-12T03:00:00.000Z'
const date = '2026-10-12'
const peak = (firstLocal: string) => ({ temperatureC: 27, firstLocal, lastLocal: firstLocal, tiedHoursLocal: [firstLocal] })
const capture = (capturedAtUtc: string, firstLocal: string) => ({
  capturedAtUtc, capturedAtLocal: `${date}T${capturedAtUtc.slice(11, 16)}`,
  firstCoveredLocal: '08:00', lastCoveredLocal: '21:00', pointCount: 14,
  points: [{ time: `${date}T${firstLocal}`, temperature: 27 }], peak: peak(firstLocal),
})
const captures = [capture('2026-10-12T00:00:00.000Z', '13:00'),
  capture('2026-10-12T00:10:00.000Z', '12:00'), capture('2026-10-12T00:20:00.000Z', '13:00')]
const sourceHistory = {
  captureCount: captures.length, latestCapture: captures.at(-1), captures,
  hourly: [{ ...captures[0], hourLocal: '08:00' }], missingHourlyCohorts: [],
}
const sourceSummary = {
  status: 'available', captureCount: 3, hourlyCount: 1, missingHourlyCohorts: [],
  current: captures[2], firstPeak: peak('13:00'), previousPeak: peak('12:00'),
  lastHourly: { hourLocal: '08:00', capturedAtLocal: captures[0].capturedAtLocal, peak: peak('13:00') },
  notableChanges: [{ capturedAtUtc: captures[1].capturedAtUtc, capturedAtLocal: captures[1].capturedAtLocal,
    peakTimeChanged: true, temperatureChangeC: 0, beforePeak: peak('13:00'), afterPeak: peak('12:00') }],
  briefPeakTimeShifts: [{ capturedAtLocal: captures[1].capturedAtLocal,
    revertedAtLocal: captures[2].capturedAtLocal, peak: peak('12:00') }],
}
const monitored = weatherCities.filter((city) => (city.experience.score ?? -1) >= 3)
const overview = { checkedAtUtc, cities: monitored.map((city) => ({
  cityId: city.id, date, status: 'available', sources: { qweather: sourceSummary, tomorrow: sourceSummary },
})) }
const history = { cityId: 49, cityName: '青岛', date, timezone: 'Asia/Shanghai', checkedAtUtc,
  sources: { qweather: sourceHistory, tomorrow: sourceHistory } }

function backend() {
  return new NwpWatchBackend('http://127.0.0.1:3000', async (url, init) => {
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'error')
    const path = new URL(String(url)).pathname + new URL(String(url)).search
    if (path === '/api/weather-dashboard/nwp/opinions?overview=1') return Response.json(overview)
    if (path === '/api/weather-dashboard/nwp/opinions?cityId=49') return Response.json(history)
    return Response.json({ error: 'unexpected path' }, { status: 404 })
  })
}

test('read-only backend keeps a brief 12:00 peak even after returning to 13:00', async () => {
  const source = backend()
  const listed = await source.overview()
  assert.equal(listed.cities.length, 21)
  const qingdao = listed.cities.find((city) => city.cityId === 49)!
  assert.equal(qingdao.sources?.qweather.briefPeakTimeShiftCount, 1)
  const detail = await source.cityHistory(49)
  assert.deepEqual(detail.sources.qweather.captures.map((item) => item.peak?.firstLocal), ['13:00', '12:00', '13:00'])
  assert.equal('points' in detail.sources.qweather.captures[0], false)
  await assert.rejects(source.cityHistory(999), { code: 'CITY_NOT_MONITORED' })
})

test('new MCP exposes only two read-only tools and reports upstream failures explicitly', async () => {
  const server = createNwpWatchServer(backend())
  const client = new Client({ name: 'nwp-watch-test', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  try {
    const tools = (await client.listTools()).tools
    assert.deepEqual(tools.map((tool) => tool.name).sort(), ['get_nwp_city_history', 'get_nwp_watch_overview'])
    assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint === true))
    const result = await client.callTool({ name: 'get_nwp_city_history', arguments: { cityId: 49 } })
    assert.notEqual(result.isError, true)
    assert.match(JSON.stringify(result.content), /12:00/)
    const invalid = await client.callTool({ name: 'get_nwp_city_history', arguments: { cityId: 999 } })
    assert.equal(invalid.isError, true)
    const trade = await client.callTool({ name: 'place_order', arguments: {} })
    assert.equal(trade.isError, true)
  } finally {
    await client.close()
    await server.close()
  }
})

test('backend rejects remote origins and incomplete overview responses', async () => {
  assert.throws(() => new NwpWatchBackend('https://example.com'))
  assert.throws(() => new NwpWatchBackend('http://127.0.0.1.evil.test'))
  const source = new NwpWatchBackend(undefined, async () => Response.json({ checkedAtUtc, cities: [] }))
  await assert.rejects(source.overview(), { code: 'INVALID_OVERVIEW' })
})

test('stdio launcher starts from another directory without loading production environment', async () => {
  const client = new Client({ name: 'nwp-watch-stdio-test', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: '/bin/bash',
    args: [fileURLToPath(new URL('../scripts/nwp-watch-mcp.sh', import.meta.url))],
    cwd: '/tmp',
    env: { PATH: `${dirname(process.execPath)}:${process.env.PATH || ''}` },
    stderr: 'pipe',
  })
  try {
    await client.connect(transport)
    assert.deepEqual((await client.listTools()).tools.map((tool) => tool.name).sort(),
      ['get_nwp_city_history', 'get_nwp_watch_overview'])
  } finally {
    await client.close()
    await transport.close()
  }
})
