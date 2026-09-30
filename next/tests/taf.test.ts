import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { summarizeTaf, tafMaxima, tafMaximumLocalLabel, type TafReport } from '../app/weather/taf'
import { fetchTafBatch } from '../app/api/weather-dashboard/taf/data'
import { refreshTafHour } from '../app/api/weather-dashboard/taf/refresh'
import { readTafSnapshots, initializeTafArchive, claimTafRefresh, finishTafRefresh } from '../app/api/weather-dashboard/taf/archive'
import { GET } from '../app/api/weather-dashboard/taf/route'
import { NextRequest } from 'next/server'

const directory = mkdtempSync(path.join(tmpdir(), 'taf-offline-'))
const originalPath = process.env.DB_PATH
process.env.DB_PATH = path.join(directory, 'taf.sqlite')
after(async () => {
  const { closeDatabase } = await import('../database/db')
  closeDatabase()
  if (originalPath === undefined) delete process.env.DB_PATH
  else process.env.DB_PATH = originalPath
  rmSync(directory, { recursive: true, force: true })
})

const report = (rawTaf: string, overrides: Partial<TafReport> = {}): TafReport => ({
  id: 'test', rawTaf, issueTimeUtc: '2026-09-30T09:01:00Z', validFromUtc: '2026-09-30T12:00:00Z',
  validToUtc: '2026-10-01T12:00:00Z', mostRecent: true, ...overrides,
})
const now = new Date('2026-09-30T15:00:00Z')

test('TX parsing handles negative temperatures, final =, multiple maxima and local dates', () => {
  const rows = tafMaxima(report('TAF ZSQD 300901Z 3012/0112 TX23/3016Z TN12/3021Z TXM02/0106Z='))
  assert.deepEqual(rows.map((r) => [r.tempC, r.atUtc]), [[23, '2026-09-30T16:00:00.000Z'], [-2, '2026-10-01T06:00:00.000Z']])
  assert.equal(tafMaximumLocalLabel(rows[1], 'Asia/Shanghai'), '10/01 14:00')
  assert.equal(tafMaximumLocalLabel(rows[0], 'Asia/Shanghai'), '10/01 00:00')
})

test('year rollover and 24Z resolve within validity; malformed dates never normalize into a maximum', () => {
  const year = report('TX05/3124Z', { validFromUtc: '2026-12-31T12:00:00Z', validToUtc: '2027-01-01T12:00:00Z' })
  assert.equal(tafMaxima(year)[0].atUtc, '2027-01-01T00:00:00.000Z')
  assert.deepEqual(tafMaxima(report('TX23/3106Z TX22/0125Z TX20/0006Z TX25/0206Z TXaa/0106Z')), [])
  assert.deepEqual(tafMaxima(report('TX23/3106Z', { validFromUtc: '2026-02-28T12:00:00Z', validToUtc: '2026-03-02T12:00:00Z' })), [])
  assert.deepEqual(tafMaxima(report('TX23/0106Z', { validFromUtc: null })), [])
})

test('latest revision determines summary; missing, cancelled and expired TAF remain distinct', () => {
  assert.equal(summarizeTaf([], now).status, 'no_taf')
  assert.equal(summarizeTaf([report('TN12/3021Z')], now).status, 'no_maximum')
  assert.equal(summarizeTaf([report('TX23/0106Z')], now).status, 'available')
  assert.equal(summarizeTaf([report('TX23/0106Z')], new Date('2026-10-01T12:00:00Z')).status, 'expired')
  assert.equal(summarizeTaf([report('TX23/0106Z'), report('TAF AMD ZSQD CNL', { issueTimeUtc: '2026-09-30T10:00:00Z' })], now).status, 'cancelled')
  assert.equal(summarizeTaf([report('TX23/0106Z'), report('TAF AMD ZSQD 9999', { issueTimeUtc: '2026-09-30T10:00:00Z' })], now).status, 'no_maximum')
})

test('worker serializes five-airport batches, spaces requests, deduplicates hourly runs and persists drawer data', async () => {
  const originalFetch = globalThis.fetch
  const batches: string[][] = []
  const waits: number[] = []
  const airports = ['ZSQD', 'LTFM', 'EGLL', 'KJFK', 'RJTT', 'ZBAA', 'ZSPD', 'RKSI', 'RKPK', 'ZUUU', 'ZUCK']
  let active = 0
  globalThis.fetch = async (input) => {
    assert.equal(active++, 0, 'no concurrent upstream requests')
    const ids = new URL(String(input)).searchParams.get('ids')!.split(',')
    batches.push(ids)
    await Promise.resolve()
    active--
    return Response.json(ids.includes('ZSQD') ? [{ icaoId: 'ZSQD', rawTAF: 'TAF ZSQD TX23/0106Z', issueTime: '2026-09-30T09:01:00Z', validTimeFrom: 1790769600, validTimeTo: 1790856000 }] : [])
  }
  try {
    const options = { airports, now, sleep: async (ms: number) => { waits.push(ms) }, log: () => {} }
    const first = await refreshTafHour(options)
    assert.equal(first.attempted, 11)
    assert.deepEqual(batches.map((batch) => batch.length), [5, 5, 1])
    assert.deepEqual(waits, [5000, 5000])
    assert.equal((await refreshTafHour(options)).attempted, 0)
    assert.equal(batches.length, 3)
    assert.equal(readTafSnapshots(airports, now).get('ZSQD')!.summary.status, 'available')
    assert.equal(readTafSnapshots(airports, now).get('LTFM')!.summary.status, 'no_taf')
    globalThis.fetch = async () => { throw new Error('request path must not access upstream') }
    const drawer = await GET(new NextRequest('http://localhost/api/weather-dashboard/taf?cityId=49'))
    assert.equal((await drawer.json()).reports[0].rawTaf, 'TAF ZSQD TX23/0106Z')
    assert.equal((await GET(new NextRequest('http://localhost/api/weather-dashboard/taf?cityId=-1'))).status, 400)
    const nextHour = new Date(now.getTime() + 3_600_000)
    globalThis.fetch = async () => { throw new Error('offline outage') }
    waits.length = 0
    const failure = await refreshTafHour({ ...options, now: nextHour })
    assert.equal(failure.failed, 11)
    assert.deepEqual(waits, [30000, 30000])
    const stored = readTafSnapshots(['ZSQD'], nextHour).get('ZSQD')!
    assert.equal(stored.summary.staleFallback, true)
    assert.match(stored.summary.refreshError!, /offline outage/)
    assert.equal(stored.reports.length, 1)
    assert.equal(stored.summary.status, 'available')
    assert.equal(readTafSnapshots(['ZSQD'], new Date('2026-10-01T12:00:00Z')).get('ZSQD')!.summary.status, 'expired')
    globalThis.fetch = async () => new Response(null, { status: 204 })
    const thirdHour = new Date(now.getTime() + 2 * 3_600_000)
    await refreshTafHour({ ...options, now: thirdHour })
    const empty = readTafSnapshots(['ZSQD'], thirdHour).get('ZSQD')!
    assert.deepEqual(empty.reports, [])
    assert.equal(empty.summary.status, 'no_taf')
    assert.equal(empty.summary.staleFallback, false)
  } finally { globalThis.fetch = originalFetch }
})

test('missing DB/table returns pending without creating schema or making requests; failed first capture is explicit', async () => {
  const filename = process.env.DB_PATH!
  process.env.DB_PATH = path.join(directory, 'never-created.sqlite')
  try {
    assert.equal(readTafSnapshots(['ZSQD'], now).get('ZSQD')!.summary.status, 'pending')
    const { existsSync } = await import('node:fs')
    assert.equal(existsSync(process.env.DB_PATH), false)
  } finally { process.env.DB_PATH = filename }
  initializeTafArchive()
  assert.equal(claimTafRefresh('TEST', now.toISOString(), now), true)
  finishTafRefresh('TEST', now.toISOString(), null, 'first failure', now)
  assert.equal(readTafSnapshots(['TEST'], now).get('TEST')!.summary.status, 'failed')
  assert.equal(claimTafRefresh('TEST', now.toISOString(), now), false)
  assert.equal(claimTafRefresh('LEAS', now.toISOString(), now), true)
  assert.equal(claimTafRefresh('LEAS', now.toISOString(), new Date(now.getTime() + 60_000)), false)
  assert.equal(claimTafRefresh('LEAS', now.toISOString(), new Date(now.getTime() + 11 * 60_000)), true)
})

test('malformed upstream JSON is a failed update, never a successful empty capture', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json([{ icaoId: 'ZSQD' }])
  try { await assert.rejects(fetchTafBatch(['ZSQD']), /Invalid TAF payload/) }
  finally { globalThis.fetch = originalFetch }
})
