import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { closeDatabase } from '../database/db'
import { GET } from '../app/api/weather-dashboard/metar/route'
import { readMetar, saveMetar } from '../app/api/weather-dashboard/metar/archive'
import { localDate } from '../app/api/weather-dashboard/metar/source'
import { weatherCities } from '../app/weather/cities'

test('city curve reopens persisted reports, shares refreshes and preserves corrections', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'curve-metar-'))
  const original = process.env.DB_PATH
  process.env.DB_PATH = path.join(directory, 'archive.db')
  t.after(() => {
    closeDatabase()
    if (original === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = original
    rmSync(directory, { recursive: true, force: true })
  })
  const city = weatherCities.find(item => item.id === 49)!
  const now = new Date()
  const date = localDate(now, city.timezone)
  const url = 'http://localhost/api/weather-dashboard/metar?cityId=49&date=' + date
  const upstream = t.mock.method(globalThis, 'fetch', async (input: string) => {
    assert.equal(new URL(input).searchParams.get('ids'), city.airportCode)
    return Response.json([{ icaoId: city.airportCode, reportTime: now.toISOString(), rawOb: 'METAR 12/05', temp: 12 }])
  })
  const get = async (refresh = false) => (await GET(new NextRequest(url + (refresh ? '&refresh=1' : '')))).json()
  assert.equal((await get()).needsRefresh, true)
  assert.equal(upstream.mock.callCount(), 0)
  const [first] = await Promise.all([get(true), get(true)])
  assert.equal(first.rows.length, 1)
  assert.equal(upstream.mock.callCount(), 1)
  closeDatabase()
  assert.deepEqual((await get(true)).rows, first.rows)
  assert.equal(upstream.mock.callCount(), 1)
  const corrected = { ...first.rows[0], rawText: 'METAR COR 13/05', tempC: 13 }
  saveMetar(city, date, [corrected], now.getTime() + 2000)
  saveMetar(city, date, first.rows, now.getTime() + 3000)
  saveMetar(city, date, [], now.getTime() + 4000)
  assert.deepEqual(readMetar(city, date).rows, [corrected])
})
