import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeTaf, tafMaxima, tafMaximumLocalLabel, type TafReport } from '../app/weather/taf'
import { loadTafReports } from '../app/api/weather-dashboard/taf/data'
import { GET } from '../app/api/weather-dashboard/taf/route'
import { NextRequest } from 'next/server'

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

test('batch fetch maps airports, caches missing TAF, handles 204 and fails without stale fallback; drawer shares cache', async () => {
  const originalFetch = globalThis.fetch
  const state = globalThis as typeof globalThis & { __weatherTafCache?: Map<string, unknown> }
  state.__weatherTafCache?.clear()
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return Response.json([{ icaoId: 'ZSQD', rawTAF: 'TAF ZSQD TX23/0106Z', issueTime: '2026-09-30T09:01:00Z', validTimeFrom: 1790769600, validTimeTo: 1790856000 }])
  }
  try {
    const batch = await loadTafReports(['ZSQD', 'LTFM'])
    assert.equal(batch.reports.get('ZSQD')!.length, 1)
    assert.deepEqual(batch.reports.get('LTFM'), [])
    assert.equal(batch.failed.size, 0)
    await loadTafReports(['ZSQD', 'LTFM'])
    const drawer = await GET(new NextRequest('http://localhost/api/weather-dashboard/taf?cityId=49'))
    assert.equal((await drawer.json()).reports[0].rawTaf, 'TAF ZSQD TX23/0106Z')
    assert.equal(calls, 1)
    globalThis.fetch = async () => { throw new Error('offline outage') }
    const failure = await loadTafReports(['ZSQD'], true)
    assert.equal(failure.failed.has('ZSQD'), true)
    assert.equal(failure.reports.has('ZSQD'), false)
    assert.equal((await GET(new NextRequest('http://localhost/api/weather-dashboard/taf?cityId=49'))).status, 502)
    globalThis.fetch = async () => new Response(null, { status: 204 })
    assert.deepEqual((await loadTafReports(['ZSQD'], true)).reports.get('ZSQD'), [])
    assert.equal((await GET(new NextRequest('http://localhost/api/weather-dashboard/taf?cityId=-1'))).status, 400)
  } finally { globalThis.fetch = originalFetch; state.__weatherTafCache?.clear() }
})
