import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { WeatherBackend, cityClock } from '../weather-mcp/backend'
import { createWeatherServer } from '../weather-mcp/server'

const now = new Date('2026-09-17T08:07:00Z')
function fixture() {
  return {
    success: true, generatedAt: now.toISOString(),
    source: { metar: 'AviationWeather.gov', markets: 'Polymarket Gamma API' },
    cards: [{
      city: { id: 6 }, date: '2026-09-17', eventTitle: 'Chongqing', eventHref: 'https://polymarket.com/event/example',
      markets: [],
      allMarkets: [21, 22, 23, 24].map((n, i) => ({
        id: String(n), label: i === 0 ? '21°C or below' : `${n}°C`,
        yesPrice: [0.66, 0.26, 0.07, 0.01][i], noPrice: null,
        yesTokenId: String(100 + i), noTokenId: String(200 + i),
        volume: 1, liquidity: 1, acceptingOrders: true, updatedAt: null,
      })),
      metarRows: [{ observedAtUtc: '2026-09-17T07:00:00Z', observedAtLocal: '2026-09-17 15:00', tempC: 21, dewpointC: 18, rawText: 'METAR ZUCK 170700Z 21/18' }],
      errors: [],
      dataQuality: { marketFetchedAt: now.toISOString(), metarFetchedAt: now.toISOString(), metarStaleFallback: false,
        marketCoverage: 'all_active_non_archived_markets', priceBasis: 'Gamma display price', metarTimeBasis: 'provider reportTime' },
    }],
  }
}
function backend(data = fixture()) {
  return new WeatherBackend('http://127.0.0.1:3000', async () => Response.json(data), () => now)
}

test('city clocks use each IANA timezone, cross-day dates and an exclusive 17:00 boundary', () => {
  assert.equal(cityClock('Asia/Shanghai', now).localTime, '16:07:00')
  assert.equal(cityClock('America/Los_Angeles', new Date('2026-09-17T00:00:00Z')).localDate, '2026-09-16')
  assert.equal(cityClock('Asia/Shanghai', new Date('2026-09-17T09:00:00Z')).inResearchWindow, false)
  assert.equal(cityClock('Asia/Kolkata', now).localTime, '13:37:00')
})

test('city discovery is offline and uses the updated rank-sum tiers within regions', async () => {
  const source = new WeatherBackend(undefined, async () => { throw new Error('must not fetch') }, () => now)
  const { cities } = await source.candidates({ region: 'asia' })
  assert.deepEqual(cities.slice(0, 2).map((c) => c.id), [49, 6])
  assert.ok(cities.every((city) => city.id !== 52 && city.id !== 53))
  assert.equal(cities.at(-1)?.experience.score, 2)
  const filtered = await source.candidates({ region: 'asia', minScore: 4 })
  assert.deepEqual(filtered.cities.map((c) => c.id), [49, 6, 51, 8])
  assert.equal((await source.context(6)).experience.note, '早盘高水，或是四点之后')
  assert.match((await source.context(6)).experience.source!, /2026-10-28/)
})

test('snapshot returns ALL bins and unmodified contract labels; never promises executable prices', async () => {
  const snapshot = await backend().snapshot(6)
  assert.equal(snapshot.markets.length, 4)
  assert.equal(snapshot.markets[0].label, '21°C or below')
  assert.equal(snapshot.markets[0].yesPrice, 0.66)
  assert.equal(snapshot.markets[0].yesTokenId, '100')
  assert.equal(snapshot.markets[0].noTokenId, '200')
  assert.equal(snapshot.freshness, 'recent_fetch')
  assert.ok(snapshot.unavailableCapabilities.includes('continuous_price_history'))
})

test('freshly generated dashboard does not disguise stale market and METAR caches', async () => {
  const data = fixture()
  data.cards[0].dataQuality.marketFetchedAt = '2026-09-17T07:00:00Z'
  data.cards[0].dataQuality.metarStaleFallback = true
  const source = backend(data)
  assert.equal((await source.snapshot(6)).freshness, 'stale')
  const weather = await source.weather(6, 1)
  assert.equal(weather.freshness, 'stale')
  assert.equal(weather.reports[0].providerReportTimeUtc, '2026-09-17T07:00:00Z')
  assert.equal(weather.reports[0].reportAgeSeconds, 4020)
})

test('missing or yesterday data and old API versions fail explicitly', async () => {
  const data = fixture()
  data.cards[0].date = '2026-09-16'
  await assert.rejects(backend(data).snapshot(6), { code: 'WRONG_MARKET_DATE' })
  data.cards = []
  await assert.rejects(backend(data).snapshot(6), { code: 'CITY_DATA_MISSING' })
  const old = fixture()
  delete (old.cards[0] as Partial<typeof old.cards[0]>).dataQuality
  await assert.rejects(backend(old).snapshot(6), { code: 'INCOMPATIBLE_DASHBOARD' })
  await assert.rejects(backend().snapshot(999), { code: 'UNKNOWN_CITY' })
})

test('backend permits only loopback origins and GET requests without redirects', async () => {
  for (const origin of ['https://example.com', 'http://127.0.0.1.evil.test', 'http://user:pass@localhost', 'http://localhost/private']) {
    assert.throws(() => new WeatherBackend(origin))
  }
  const source = new WeatherBackend('http://127.0.0.1:3000', async (url, init) => {
    assert.equal(String(url), 'http://127.0.0.1:3000/api/weather-dashboard')
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'error')
    return new Response('offline', { status: 503 })
  }, () => now)
  await assert.rejects(source.snapshot(6), { code: 'UPSTREAM_HTTP_ERROR' })
})

test('Next restart failures are not cached and simultaneous reads coalesce', async () => {
  let calls = 0
  const source = new WeatherBackend(undefined, async () => {
    calls++
    if (calls === 1) throw new Error('connection refused')
    return Response.json(fixture())
  }, () => now)
  await assert.rejects(source.snapshot(6), { code: 'UPSTREAM_UNAVAILABLE' })
  await Promise.all([source.snapshot(6), source.weather(6, 24)])
  assert.equal(calls, 2)
})

test('local Chongqing summary preserves audit gaps and exact-grid filtering', async () => {
  const study = JSON.parse(await readFile(new URL('../../output/weather/polymarket_chongqing_5m_threshold_60_85_closed_time_full_archive.summary.json', import.meta.url), 'utf8'))
  const source = new WeatherBackend(undefined, async () => Response.json({ success: true, city: { id: 6 }, study }), () => now)
  const summary = await source.backtest(6)
  assert.equal(summary.grid.length, 0)
  assert.equal(summary.gridTotalPoints, 85 * 26)
  assert.equal(summary.analysis_population.market_dates, 177)
  assert.deepEqual((summary as unknown as { archive: unknown }).archive, study.archive)
  const exact = await source.backtest(6, '16:05', 80)
  assert.equal(exact.grid.length, 1)
  assert.equal(exact.grid[0].checkpoint_local, '16:05')
  assert.equal(exact.grid[0].threshold_cents, 80)
  assert.equal(exact.selected_by_full_sample_stake_proxy_pnl.checkpoint_local, '10:00')
  await assert.rejects(source.backtest(19), { code: 'BACKTEST_NOT_REGISTERED' })
  for (const retiredId of [52, 53]) {
    await assert.rejects(source.backtest(retiredId), { code: 'UNKNOWN_CITY' })
  }
})

test('MCP protocol discovers exactly seven read-only tools and validates inputs and error results', async () => {
  const server = createWeatherServer(backend())
  const client = new Client({ name: 'offline-test', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  try {
    const { tools } = await client.listTools()
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      'get_backtest_overview', 'get_backtest_study', 'get_city_context', 'get_market_snapshot', 'get_nwp_peak_outlook', 'get_weather_reports', 'list_watch_candidates',
    ])
    assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint === true))
    const good = await client.callTool({ name: 'get_market_snapshot', arguments: { cityId: 6 } })
    assert.notEqual(good.isError, true)
    const bad = await client.callTool({ name: 'get_market_snapshot', arguments: { cityId: 999 } })
    assert.equal(bad.isError, true)
    const invalid = await client.callTool({ name: 'get_backtest_study', arguments: { cityId: 6, checkpointLocal: '16:07' } })
    assert.equal(invalid.isError, true)
    const noTrading = await client.callTool({ name: 'place_order', arguments: {} })
    assert.equal(noTrading.isError, true)
  } finally {
    await client.close()
    await server.close()
  }
})

test('weather HTTP launcher serves both authenticated MCP endpoints', async (t) => {
  const token = 'offline-weather-mcp-http-token-not-a-live-credential'
  const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/weather-mcp-http.ts'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: { NODE_ENV: 'test', PATH: process.env.PATH, WEATHER_MCP_TOKEN: token, WEATHER_MCP_PORT: '0' },
  })
  const exited = once(child, 'exit')
  t.after(async () => {
    child.kill('SIGTERM')
    assert.deepEqual(await exited, [0, null])
  })

  const stdout = createInterface({ input: child.stdout })
  const [startup] = await once(stdout, 'line', { signal: AbortSignal.timeout(8_000) })
  const port = String(startup).match(/^MCP listening on port (\d+)$/)?.[1]
  assert.ok(port)
  const origin = `http://127.0.0.1:${port}`

  for (const route of ['/mcp', '/nwp/mcp']) {
    const url = new URL(route, origin)
    assert.equal((await fetch(url)).status, 401)
    const client = new Client({ name: 'weather-http-test', version: '1.0.0' })
    try {
      await client.connect(new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }))
      const { tools } = await client.listTools()
      if (route === '/mcp') {
        assert.equal(tools.length, 7)
        const result = await client.callTool({ name: 'get_city_context', arguments: { cityId: 6 } })
        assert.notEqual(result.isError, true)
        assert.match(JSON.stringify(result.content), /重庆/)
      } else {
        assert.deepEqual(tools.map(tool => tool.name).sort(), [
          'get_nwp_city_history', 'get_nwp_model_peaks', 'get_nwp_watch_overview',
        ])
      }
    } finally {
      await client.close()
    }
  }
})

test('snapshot defaults to five, permits three/all, and discloses omitted bins', async () => {
  const data = fixture()
  const first = data.cards[0].allMarkets[0]
  data.cards[0].allMarkets = Array.from({ length: 8 }, (_, i) => ({ ...first, id: String(i), yesPrice: 0.9 - i * 0.1 }))
  const source = backend(data)
  const five = await source.snapshot(6)
  assert.equal(five.markets.length, 5)
  assert.equal(five.totalActiveMarkets, 8)
  assert.equal(five.truncated, true)
  assert.equal((await source.snapshot(6, 3)).markets.length, 3)
  const all = await source.snapshot(6, 'all')
  assert.equal(all.markets.length, 8)
  assert.equal(all.truncated, false)
})

test('Istanbul overview keeps full grid, audit metadata and 93c distinct from chart marker', async () => {
  const study = JSON.parse(await readFile(new URL('../../output/weather/polymarket_istanbul_5m_threshold_60_85_closed_time_full_archive.summary.json', import.meta.url), 'utf8'))
  const source = new WeatherBackend(undefined, async () => Response.json({ success: true, city: { id: 16 }, study }), () => new Date('2026-09-17T11:05:00Z'))
  const result = await source.overview(16, 93)
  assert.equal(result.overview.map.rows.length, 26)
  assert.equal(result.overview.map.columnsLocal.length, 85)
  assert.ok(result.overview.map.rows.every((row) => row.cells.length === 85))
  assert.equal(result.overview.currentPosition.checkpointColumn, '14:05')
  assert.equal(result.overview.currentPosition.actualPriceCents, 93)
  assert.equal(result.overview.currentPosition.priceWithinThresholdGrid, false)
  assert.equal(result.overview.currentPosition.chartMarkerThresholdCents, 85)
  assert.equal(result.overview.currentPosition.columnCells.length, 26)
  assert.deepEqual(result.selected_by_full_sample_stake_proxy_pnl, study.selected_by_full_sample_stake_proxy_pnl)
  const counted = result.overview.byThreshold.reduce((sum, row) => sum + row.positiveCells, 0)
  assert.equal(counted, study.grid.filter((p: { total_stake_proxy_pnl_usd: number | null }) => p.total_stake_proxy_pnl_usd !== null && p.total_stake_proxy_pnl_usd > 0).length)
})

test('overview preserves missing/null separately from zero and omits outside-hours marker', async () => {
  const { backtestOverview } = await import('../weather-mcp/backtest-overview')
  const study = JSON.parse(await readFile(new URL('../../output/weather/polymarket_chongqing_5m_threshold_60_85_closed_time_full_archive.summary.json', import.meta.url), 'utf8'))
  const point = study.grid[0]
  study.grid = [
    { ...point, checkpoint_local: '10:00', threshold_cents: 85, total_stake_proxy_pnl_usd: null },
    { ...point, checkpoint_local: '10:05', threshold_cents: 85, total_stake_proxy_pnl_usd: 0 },
    { ...point, checkpoint_local: '10:10', threshold_cents: 85, total_stake_proxy_pnl_usd: -1 },
    { ...point, checkpoint_local: '10:15', threshold_cents: 85, total_stake_proxy_pnl_usd: 2 },
  ]
  const overview = backtestOverview(study, '18:00:00')
  assert.equal(overview.map.rows[0].cells.slice(0, 5), '.0dD.')
  assert.equal(overview.byThreshold[0].missingCells, 82)
  assert.equal(overview.currentPosition.actualPriceCents, null)
  assert.equal(overview.currentPosition.checkpointColumn, null)
  assert.equal(overview.currentPosition.columnCells.length, 0)
})
