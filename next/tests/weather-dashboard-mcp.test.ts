import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { weatherCities } from '../app/weather/cities'
import { GET } from '../app/api/weather-dashboard/route'

test('dashboard preserves top-three UI, exposes all active bins and marks stale METAR fallback', async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'taf-dashboard-'))
  const originalPath = process.env.DB_PATH
  process.env.DB_PATH = path.join(directory, 'dashboard.sqlite')
  t.after(async () => {
    const { closeDatabase } = await import('../database/db')
    closeDatabase()
    if (originalPath === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = originalPath
    rmSync(directory, { recursive: true, force: true })
  })
  const { initializeTafArchive, claimTafRefresh, finishTafRefresh } = await import('../app/api/weather-dashboard/taf/archive')
  initializeTafArchive()
  const capturedAt = new Date()
  const peak = new Date(capturedAt.getTime() + 3_600_000)
  const dayHour = `${String(peak.getUTCDate()).padStart(2, '0')}${String(peak.getUTCHours()).padStart(2, '0')}`
  claimTafRefresh('ZUCK', capturedAt.toISOString(), capturedAt)
  finishTafRefresh('ZUCK', capturedAt.toISOString(), [{ id: 'taf-test', rawTaf: `TAF ZUCK TX23/${dayHour}Z`,
    issueTimeUtc: capturedAt.toISOString(), validFromUtc: new Date(capturedAt.getTime() - 3_600_000).toISOString(),
    validToUtc: new Date(capturedAt.getTime() + 30 * 3_600_000).toISOString(), mostRecent: true }], null, capturedAt)
  const originalFetch = globalThis.fetch
  type Cache = Map<string, { fetchedAt: number; value: unknown }>
  const state = globalThis as typeof globalThis & {
    __weatherDashboardMetarCache?: Cache
    __weatherDashboardMarketCache?: Cache
    __weatherDashboardSnapshot?: unknown
  }
  state.__weatherDashboardMetarCache?.clear()
  state.__weatherDashboardMarketCache?.clear()
  state.__weatherDashboardSnapshot = undefined
  let failMetar = false
  let tafRequests = 0
  let marketRequests = 0
  const airports: string[] = []
  globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    if (url.hostname === 'aviationweather.gov') {
      if (url.pathname.endsWith('/taf')) {
        tafRequests++
        throw new Error('dashboard must never request upstream TAF')
      }
      airports.push(...(url.searchParams.get('ids') ?? '').split(','))
      if (failMetar) throw new Error('simulated METAR outage')
      return Response.json((url.searchParams.get('ids') || '').split(',').map((icaoId) => ({
        icaoId, reportTime: new Date().toISOString(), temp: 21.4, dewp: 17.6,
        rawOb: `METAR ${icaoId} 170800Z 00000KT 9999 21/18 Q1013`,
      })))
    }
    if (url.hostname === 'gamma-api.polymarket.com') {
      marketRequests++
      return Response.json([{ title: 'Test event', markets: [21, 22, 23, 24].map((n, i) => ({
        id: String(n), groupItemTitle: `${n}°C`, outcomePrices: JSON.stringify([0.3 + i * 0.2, 0.7 - i * 0.2]),
        version: 'v2', outcomes: '["No","Yes"]', positionIds: i === 0 ? '["123","456"]' : '["123","123"]',
        active: true, closed: false, acceptingOrders: true,
      })) }])
    }
    throw new Error('Unexpected network destination')
  }
  try {
    const request = () => new NextRequest('http://localhost/api/weather-dashboard?refresh=1')
    const airportSummary = await (await GET(new NextRequest('http://localhost/api/weather-dashboard?scope=entry&view=airport'))).json()
    assert.deepEqual(airportSummary.cards.map((card: { cityId: number }) => card.cityId).sort((a: number, b: number) => a - b), [6, 29, 30, 33, 37, 47, 49])
    assert.equal(airportSummary.cards.find((card: { cityId: number }) => card.cityId === 6).metarRows[0].tempC, 21.4)
    assert.equal(airportSummary.cards.find((card: { cityId: number }) => card.cityId === 6).taf.maxima[0].tempC, 23)
    assert.equal(marketRequests, 0)
    const entry = await (await GET(new NextRequest('http://localhost/api/weather-dashboard?scope=entry'))).json()
    assert.deepEqual(entry.cards.map((card: {city: {id: number}}) => card.city.id).sort((a: number, b: number) => a-b), [6, 29, 30, 33, 37, 47, 49])
    assert.equal(marketRequests, 7)
    assert.equal(new Set(airports).size, 7)
    assert.ok(entry.cards.every((card: {backtest: unknown}) => card.backtest === null))
    const dashboard = await (await GET(new NextRequest('http://localhost/api/weather-dashboard?scope=default'))).json()
    const ids = dashboard.cards.map((card: { city: { id: number } }) => card.city.id)
    assert.deepEqual(ids.slice(0, 8).sort((a: number, b: number) => a - b), [4, 5, 6, 7, 8, 10, 48, 49])
    assert.deepEqual(ids.slice(8).sort((a: number, b: number) => a - b), [29, 30, 33, 37, 47])
    assert.equal(new Set(airports).size, 13)
    const first = await (await GET(request())).json()
    assert.equal(first.cards.length, weatherCities.length)
    const card = first.cards.find((item: { city: { id: number } }) => item.city.id === 6)
    assert.equal(card.markets.length, 3)
    assert.equal(card.allMarkets.length, 4)
    assert.equal(card.markets[0].yesPrice, .7)
    assert.equal(card.markets[0].yesTokenId, '456')
    assert.equal(card.markets[0].noTokenId, '123')
    assert.equal(card.markets[1].yesTokenId, null)
    assert.ok(card.dataQuality.marketFetchedAt)
    assert.equal(card.dataQuality.metarStaleFallback, false)
    assert.equal(card.metarRows.length, 1)
    assert.equal(card.metarRows[0].tempC, 21.4)
    assert.equal(card.metarRows[0].dewpointC, 17.6)
    assert.equal(card.metarRows[0].tempCSource, 'aviationweather')
    assert.equal(card.taf.status, 'available')
    assert.equal(card.taf.maxima[0].tempC, 23)
    assert.equal(tafRequests, 0)
    const originalFetchedAt = state.__weatherDashboardMetarCache!.get('ZUCK')!
    // Simulate a cache filled before local midnight, still within its 60 s TTL.
    const current = originalFetchedAt.value
    originalFetchedAt.value = [{ ...card.metarRows[0], observedAtLocal: '2000-01-01 23:59' }]
    const rollover = await (await GET(new NextRequest('http://localhost/api/weather-dashboard?scope=entry&refresh=1'))).json()
    assert.deepEqual(rollover.cards.find((item: { city: { id: number } }) => item.city.id === 6).metarRows, [])
    originalFetchedAt.value = current
    originalFetchedAt.fetchedAt -= 120_000
    failMetar = true
    const second = await (await GET(request())).json()
    const stale = second.cards.find((item: { city: { id: number } }) => item.city.id === 6)
    assert.equal(stale.dataQuality.metarStaleFallback, true)
    assert.equal(stale.dataQuality.metarFetchedAt, new Date(originalFetchedAt.fetchedAt).toISOString())
    assert.ok(stale.errors.some((error: string) => error.includes('旧缓存')))
    assert.equal(tafRequests, 0, 'refresh=1 also reads TAF only from database')
  } finally {
    globalThis.fetch = originalFetch
    state.__weatherDashboardMetarCache?.clear()
    state.__weatherDashboardMarketCache?.clear()
    state.__weatherDashboardSnapshot = undefined
  }
})
