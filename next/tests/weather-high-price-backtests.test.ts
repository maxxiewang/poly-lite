import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { NextRequest } from 'next/server'

import { GET } from '../app/api/weather-backtests/[cityId]/route'
import { WEATHER_HIGH_PRICE_BACKTEST_FILES, WEATHER_BACKTEST_FILES } from '../app/weather/backtest-studies'
import { weatherCities } from '../app/weather/cities'

test('all 19 supplementary grids load through the API with their actual city IDs', async () => {
  assert.equal(Object.keys(WEATHER_HIGH_PRICE_BACKTEST_FILES).length, 19)
  for (const [id, filename] of Object.entries(WEATHER_HIGH_PRICE_BACKTEST_FILES)) {
    assert.ok(WEATHER_BACKTEST_FILES[Number(id)], 'standard registration remains available')
    const response = await GET(new NextRequest(`http://localhost/api/weather-backtests/${id}?study=high-price`), { params: { cityId: id } })
    assert.equal(response.status, 200, filename)
    const payload = await response.json()
    assert.equal(payload.city.timezone, weatherCities.find((c) => c.id === Number(id))?.timezone)
    const { study } = payload
    assert.equal(study.city.id, Number(id))
    assert.equal(study.grid.length, 85 * 16)
    assert.deepEqual(Array.from(new Set(study.grid.map((g: { threshold_cents: number }) => g.threshold_cents))), Array.from({ length: 16 }, (_, i) => 80 + i))
    for (const point of study.grid) {
      assert.equal(Object.values(point.statuses).reduce((a: number, b) => a + Number(b), 0), study.analysis_population.market_dates)
      assert.equal(point.losses, point.signals - point.wins)
    }
    const raw = JSON.parse(await readFile(path.join('..', 'output', 'weather', filename), 'utf8'))
    assert.equal(raw.selected_detail.length, study.analysis_population.market_dates)
    assert.equal(new Set(raw.selected_detail.map((r: { market_date: string }) => r.market_date)).size, raw.selected_detail.length)
  }
})

test('supplementary routing rejects unknown modes and missing cities', async () => {
  assert.equal((await GET(new NextRequest('http://localhost/api/weather-backtests/3?study=wrong'), { params: { cityId: '3' } })).status, 400)
  assert.equal((await GET(new NextRequest('http://localhost/api/weather-backtests/1?study=high-price'), { params: { cityId: '1' } })).status, 404)
  assert.equal((await GET(new NextRequest('http://localhost/api/weather-backtests/999'), { params: { cityId: '999' } })).status, 404)
})

test('default endpoint continues to serve the standard 60--85c summary', async () => {
  const response = await GET(new NextRequest('http://localhost/api/weather-backtests/3'), { params: { cityId: '3' } })
  assert.equal(response.status, 200)
  const { study } = await response.json()
  assert.equal(Math.min(...study.grid.map((g: { threshold_cents: number }) => g.threshold_cents)), 60)
  assert.equal(Math.max(...study.grid.map((g: { threshold_cents: number }) => g.threshold_cents)), 85)
})
