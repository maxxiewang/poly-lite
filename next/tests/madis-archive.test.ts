import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { NextRequest } from 'next/server'
import { GET } from '../app/api/weather-dashboard/madis/route'
import { closeDatabase } from '../database/db'
import { failMadisHour, madisCities, readMadisDay, readMadisHour, saveMadisHour } from '../weather-madis/archive'
import { collectMadisHour, madisArchiveHours, madisHourDue } from '../weather-madis/collector'
import { fetchMadisFile, MADIS_HOUR_MS, selectMadisObservations, type MadisObservation } from '../weather-madis/source'

test('MADIS decoding keeps valid older observations, source precision and QC', () => {
  const now = Date.parse('2026-12-18T04:40:00Z')
  const old = now / 1000 - 30 * 60
  const rows = selectMadisObservations({
    ids: ['KORD\0', 'KORD', 'KORD', 'KORD', 'KORD', 'CYYZ'],
    observations: [old, old + 300, old + 600, old + 900, old + 1200, old],
    received: [old + 120, old + 420, old + 720, now / 1000 + 1, old + 1199, old + 120],
    kelvin: [288.14999, 288.25, 289.15, 289.15, 289.15, 288.15],
    quality: ['V\0\0', 'S', 'Q', 'V', 'C', 'V'],
  }, now)
  assert.equal(rows.length, 2)
  assert.deepEqual(rows[0], { station: 'KORD', observedAt: old * 1000, receivedAt: (old + 120) * 1000, tempC: 15, wholeDegree: true, quality: 'V' })
  assert.equal(rows[1].wholeDegree, false)
  assert.ok(Math.abs(rows[1].tempC - 15.1) < 0.0001)
})

test('worker recovers the entire local day even on a 25-hour DST date and retries late files', () => {
  const now = Date.parse('2026-11-02T07:30:00Z')
  const hours = madisArchiveHours(now)
  assert.equal(new Date(hours[0]).toISOString(), '2026-11-02T07:00:00.000Z')
  assert.equal(new Date(hours.at(-1)!).toISOString(), '2026-11-01T07:00:00.000Z')
  assert.equal(hours.length, 25)
  const old = hours[5]
  const state = { hour_utc: old, checked_at: now - 600_000, last_success_at: old + 2 * MADIS_HOUR_MS, etag: null, last_modified: null, error: null }
  assert.equal(madisHourDue(old, now, state), true)
  assert.equal(madisHourDue(old, now, { ...state, last_success_at: old + 3 * MADIS_HOUR_MS }), false)
  assert.equal(madisHourDue(old, now, { ...state, last_success_at: old + 3 * MADIS_HOUR_MS, error: 'failed' }), true)
  assert.equal(madisHourDue(hours[0], now, { ...state, checked_at: now - 1000 }), true)
})

test('hourly source reuses HTTP file versions and surfaces unavailable hours for retry', async t => {
  const responses = [new Response(new Uint8Array([1, 2]), { headers: { etag: 'version-one' } }),
    new Response(new Uint8Array([1, 2]), { headers: { etag: 'version-one' } }), new Response(null, { status: 304 }),
    new Response(null, { status: 404 })]
  const upstream = t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    assert.match(input, /20261218_0400\.gz$/)
    if (responses.length < 4) assert.equal(new Headers(init.headers).get('if-none-match'), 'version-one')
    return responses.shift()!
  })
  const hour = Date.parse('2026-12-18T04:00:00Z')
  const first = await fetchMadisFile(hour)
  assert.deepEqual(first.data, new Uint8Array([1, 2]))
  assert.equal((await fetchMadisFile(hour, first.version)).data, null)
  assert.equal((await fetchMadisFile(hour, first.version)).data, null)
  await assert.rejects(fetchMadisFile(hour, first.version), /MADIS HTTP 404/)
  assert.equal(upstream.mock.callCount(), 4)
})

test('MADIS day archive is station-specific, deduplicates revisions and survives restarts, with a read-only API', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'madis-archive-test-'))
  const original = process.env.DB_PATH
  process.env.DB_PATH = path.join(directory, 'archive.sqlite')
  t.after(() => {
    closeDatabase()
    if (original === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = original
    rmSync(directory, { recursive: true, force: true })
  })
  const chicago = madisCities.find((city) => city.airportCode === 'KORD')!
  const hour = Date.parse('2026-12-18T05:00:00Z')
  const observedAt = hour + 10 * 60_000
  const checkedAt = observedAt + 5 * 60_000
  const version = { etag: 'one', lastModified: null }
  const row: MadisObservation = { station: 'KORD', observedAt, receivedAt: observedAt + 120_000, tempC: 2, wholeDegree: true, quality: 'V' }
  saveMadisHour(hour, checkedAt, [row, { ...row, station: 'KDEN' }, { ...row, station: 'KATL' }], version)
  saveMadisHour(hour, checkedAt + 60_000, [row, { ...row, observedAt: observedAt + 60_000 }], version)
  closeDatabase()

  let archived = readMadisDay(chicago, '2026-12-17', checkedAt + 120_000)
  assert.equal(archived.rows.length, 2)
  assert.equal(archived.rows[0].observedAtLocal, '2026-12-17T23:10')
  assert.equal(archived.rows[0].firstSeenAtUtc, new Date(checkedAt).toISOString())
  assert.equal(readMadisDay(chicago, '2026-12-18', checkedAt + 120_000).rows.length, 0)
  assert.equal(readMadisDay(madisCities.find((city) => city.airportCode === 'KBKF')!, '2026-12-17', checkedAt + 120_000).rows.length, 0)

  const fixedAt = checkedAt + 120_000
  saveMadisHour(hour, fixedAt, [{ ...row, tempC: 3, receivedAt: row.receivedAt + 1000 }], { etag: 'two', lastModified: null })
  saveMadisHour(hour, fixedAt + 1000, [row], { etag: 'three', lastModified: null })
  archived = readMadisDay(chicago, '2026-12-17', fixedAt + 1000)
  assert.equal(archived.rows[0].tempC, 3)
  assert.equal(archived.rows[0].firstSeenAtUtc, new Date(checkedAt).toISOString())
  assert.equal(archived.rows[0].updatedAtUtc, new Date(fixedAt).toISOString())

  failMadisHour(hour, fixedAt + 2000, 'HTTP 503')
  assert.equal(readMadisHour(hour)?.etag, 'three')
  const result = await collectMadisHour(hour, async (at, fileVersion) => {
    assert.equal(at, hour)
    assert.equal(fileVersion?.etag, 'three')
    return { data: null, version: fileVersion!, checkedAt: fixedAt + 3000 }
  })
  assert.equal(result.success, true)
  assert.equal(readMadisHour(hour)?.error, null)
  assert.equal(readMadisDay(chicago, '2026-12-17', fixedAt + 3000).rows.length, 2)

  const now = hour + 30 * 60_000
  t.mock.method(Date, 'now', () => now)
  const upstream = t.mock.method(globalThis, 'fetch', async () => { throw new Error('API should read SQLite only') })
  const response = await GET(new NextRequest('http://localhost/api/weather-dashboard/madis?cityId=30&date=2026-12-17'))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.station, 'KORD')
  assert.equal(body.rows.length, 2)
  assert.equal(body.stale, true)
  assert.equal(upstream.mock.callCount(), 0)
  assert.equal((await GET(new NextRequest('http://localhost/api/weather-dashboard/madis?cityId=26&date=2026-12-17'))).status, 400)
  assert.equal((await GET(new NextRequest('http://localhost/api/weather-dashboard/madis?cityId=30&date=2026-02-30'))).status, 400)
})
