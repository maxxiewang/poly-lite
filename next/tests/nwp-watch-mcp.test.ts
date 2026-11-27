import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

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
const modelPeaks = { success: true, cityId: 49, date, sources: {
  ecmwf_ifs: { status: 'available', capturedAtUtc: '2026-10-12T02:50:00.000Z', capturedAtLocal: `${date}T10:50`, peak: peak('13:00') },
  dwd_icon: { status: 'available', capturedAtUtc: '2026-10-12T02:59:00.000Z', capturedAtLocal: `${date}T10:59`, peak: peak('14:00') },
} }

function backend() {
  return new NwpWatchBackend('http://127.0.0.1:3000', async (url, init) => {
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'error')
    const path = new URL(String(url)).pathname + new URL(String(url)).search
    if (path === '/api/weather-dashboard/nwp/opinions?overview=1') return Response.json(overview)
    if (path === '/api/weather-dashboard/nwp/opinions?cityId=49') return Response.json(history)
    if (path === '/api/weather-dashboard/nwp/model-peaks?cityId=49&providers=1') return Response.json(modelPeaks)
    return Response.json({ error: 'unexpected path' }, { status: 404 })
  }, () => new Date(checkedAtUtc))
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

test('MCP exposes current peaks and individual provider states through one read-only tool', async () => {
  const source = new NwpWatchBackend(undefined, async (input) => {
    const url = new URL(String(input))
    return url.pathname.endsWith('/model-peaks') ? Response.json({ ...modelPeaks, sources: {
      ...modelPeaks.sources, qweather: modelPeaks.sources.ecmwf_ifs,
      tomorrow: { status: 'unconfigured', capturedAtUtc: null, capturedAtLocal: null, peak: null },
    } }) : Response.json(history)
  }, () => new Date(checkedAtUtc))
  const server = createNwpWatchServer(source)
  const client = new Client({ name: 'nwp-watch-test', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  try {
    const tools = (await client.listTools()).tools
    assert.deepEqual(tools.map((tool) => tool.name).sort(), ['get_nwp_city_history', 'get_nwp_model_peaks', 'get_nwp_watch_overview'])
    assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint === true))
    assert.equal(tools.find((tool) => tool.name === 'get_nwp_model_peaks')?.annotations?.openWorldHint, true)
    const result = await client.callTool({ name: 'get_nwp_city_history', arguments: { cityId: 49 } })
    assert.notEqual(result.isError, true)
    assert.match(JSON.stringify(result.content), /12:00/)
    const recent = await client.callTool({ name: 'get_nwp_city_history', arguments: { cityId: 49, view: 'recent' } })
    const block = (recent.content as { type: string; text: string }[])[0]
    const compact = JSON.parse(block.text)
    for (const source of [compact.sources.qweather, compact.sources.tomorrow]) {
      assert.equal(source.captureCount, 3)
      assert.equal(source.latestCapture.peak.firstLocal, '13:00')
      assert.equal(source.previousCapture.peak.firstLocal, '12:00')
      assert.equal('captures' in source || 'hourly' in source, false)
    }
    const models = await client.callTool({ name: 'get_nwp_model_peaks', arguments: { cityId: 49 } })
    assert.notEqual(models.isError, true)
    assert.match(JSON.stringify(models.content), /ECMWF/)
    assert.match(JSON.stringify(models.content), /DWD/)
    assert.match(JSON.stringify(models.content), /和风天气/)
    assert.match(JSON.stringify(models.content), /unconfigured/)
    const invalid = await client.callTool({ name: 'get_nwp_city_history', arguments: { cityId: 999 } })
    assert.equal(invalid.isError, true)
    const trade = await client.callTool({ name: 'place_order', arguments: {} })
    assert.equal(trade.isError, true)
    const invalidModel = await client.callTool({ name: 'get_nwp_model_peaks', arguments: { cityId: 999 } })
    assert.equal(invalidModel.isError, true)
  } finally {
    await client.close()
    await server.close()
  }
})

test('model summary preserves local capture times, separate provider peaks and cache age', async () => {
  const result = await backend().modelPeaks(49)
  assert.equal(result.cityName, '青岛')
  assert.equal(result.historyAvailable, false)
  assert.equal(result.mayFetchOnCacheMiss, true)
  assert.equal(result.sourceIssueTime, null)
  assert.equal(result.sources.ecmwf_ifs.capturedAtLocal, `${date}T10:50`)
  assert.equal(result.sources.ecmwf_ifs.fetchAgeSeconds, 600)
  assert.equal(result.sources.ecmwf_ifs.freshness, 'stale')
  assert.equal(result.sources.dwd_icon.freshness, 'recent_fetch')
  assert.equal(result.sources.ecmwf_ifs.peak?.firstLocal, '13:00')
  assert.equal(result.sources.dwd_icon.peak?.firstLocal, '14:00')
})

test('model summary explicitly retains provider failure without dropping the other provider', async () => {
  const source = new NwpWatchBackend(undefined, async () => Response.json({ ...modelPeaks, sources: {
    ...modelPeaks.sources, dwd_icon: { status: 'failed', capturedAtUtc: null, capturedAtLocal: null, peak: null },
  } }), () => new Date(checkedAtUtc))
  const result = await source.modelPeaks(49)
  assert.equal(result.sources.ecmwf_ifs.status, 'available')
  assert.equal(result.sources.dwd_icon.status, 'failed')
  assert.equal(result.sources.dwd_icon.fetchAgeSeconds, null)
})

test('model summary rejects malformed, wrong-city, wrong-day, inconsistent and future data', async () => {
  const run = (data: unknown) => new NwpWatchBackend(undefined, async () => Response.json(data), () => new Date(checkedAtUtc)).modelPeaks(49)
  await assert.rejects(run({}), { code: 'INVALID_MODEL_PEAKS' })
  await assert.rejects(run({ ...modelPeaks, cityId: 6 }), { code: 'INVALID_MODEL_PEAKS' })
  await assert.rejects(run({ ...modelPeaks, date: '2026-10-11' }), { code: 'INVALID_MODEL_PEAKS' })
  for (const change of [
    { status: 'available', peak: null },
    { capturedAtLocal: `${date}T02:50` },
    { capturedAtUtc: '2026-10-12T03:02:00.000Z', capturedAtLocal: `${date}T11:02` },
    { peak: peak('09:00') },
    { peak: { ...peak('13:00'), firstLocal: '12:00' } },
  ]) {
    await assert.rejects(run({ ...modelPeaks, sources: { ...modelPeaks.sources,
      ecmwf_ifs: { ...modelPeaks.sources.ecmwf_ifs, ...change },
    } }), { code: 'INVALID_MODEL_PEAKS' })
  }
  let requests = 0
  const source = new NwpWatchBackend(undefined, async () => { requests++; return Response.json(modelPeaks) })
  await assert.rejects(source.modelPeaks(3), { code: 'CITY_NOT_MONITORED' })
  assert.equal(requests, 0)
})

test('backend rejects remote origins and incomplete overview responses', async () => {
  assert.throws(() => new NwpWatchBackend('https://example.com'))
  assert.throws(() => new NwpWatchBackend('http://127.0.0.1.evil.test'))
  const source = new NwpWatchBackend(undefined, async () => Response.json({ checkedAtUtc, cities: [] }))
  await assert.rejects(source.overview(), { code: 'INVALID_OVERVIEW' })
})
