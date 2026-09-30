import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'

import { GET } from '../app/api/weather-dashboard/route'

test('Qingdao dashboard exposes a separate NWS settlement reference without replacing METAR', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nws-dashboard-'))
  const originalPath = process.env.DB_PATH
  process.env.DB_PATH = path.join(directory, 'missing.sqlite')
  const originalFetch = globalThis.fetch
  const originalToken = process.env.SYNOPTIC_API_TOKEN
  const state = globalThis as typeof globalThis & {
    __weatherDashboardMetarCache?: Map<string, unknown>
    __weatherDashboardMarketCache?: Map<string, unknown>
    __weatherDashboardSnapshot?: unknown
    __weatherDashboardNwsCache?: unknown
  }
  process.env.SYNOPTIC_API_TOKEN = 'test-token'
  state.__weatherDashboardSnapshot = undefined
  state.__weatherDashboardNwsCache = undefined
  state.__weatherDashboardMetarCache?.clear()
  state.__weatherDashboardMarketCache?.clear()

  globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    if (url.hostname === 'api.synopticdata.com') {
      assert.equal(url.searchParams.get('stid'), 'ZSQD')
      assert.equal(url.searchParams.get('units'), 'metric')
      return Response.json({
        SUMMARY: { RESPONSE_CODE: 1 },
        STATION: [{ STID: 'ZSQD', OBSERVATIONS: { date_time: [new Date().toISOString()], air_temp_set_1: [26.6] } }],
      })
    }
    if (url.hostname === 'aviationweather.gov') {
      return Response.json((url.searchParams.get('ids') || '').split(',').map((icaoId) => ({
        icaoId, reportTime: new Date().toISOString(), rawOb: `METAR ${icaoId} 170800Z 00000KT 9999 25/18 Q1013`,
      })))
    }
    if (url.hostname === 'gamma-api.polymarket.com') return Response.json([])
    throw new Error(`Unexpected network destination: ${url.hostname}`)
  }

  try {
    const response = await GET(new NextRequest('http://localhost/api/weather-dashboard?refresh=1'))
    const dashboard = await response.json()
    const qingdao = dashboard.cards.find((card: { city: { id: number } }) => card.city.id === 49)
    assert.equal(qingdao.nws.status, 'available')
    assert.equal(qingdao.nws.high.settlementTempC, 27)
    assert.equal(qingdao.nws.high.rawTempC, 26.6)
    assert.equal(qingdao.metarRows[0].tempC, 25)
    assert.equal(dashboard.cards.find((card: { city: { id: number } }) => card.city.id === 6).nws, null)
  } finally {
    globalThis.fetch = originalFetch
    if (originalToken === undefined) delete process.env.SYNOPTIC_API_TOKEN
    else process.env.SYNOPTIC_API_TOKEN = originalToken
    state.__weatherDashboardSnapshot = undefined
    state.__weatherDashboardNwsCache = undefined
    state.__weatherDashboardMetarCache?.clear()
    state.__weatherDashboardMarketCache?.clear()
    if (originalPath === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = originalPath
    rmSync(directory, { recursive: true, force: true })
  }
})
