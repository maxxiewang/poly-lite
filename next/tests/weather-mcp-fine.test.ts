import assert from 'node:assert/strict'
import test from 'node:test'
import { WeatherBackend } from '../weather-mcp/backend'
import { weatherCities } from '../app/weather/cities'

const city = weatherCities.find((c) => c.timezone === 'Europe/Madrid')!
const now = new Date('2026-10-24T18:00:00Z')
const decision = '2026-10-24T14:00:00.000Z'
function fixture() {
  return {
    cityId: city.id, date: '2026-10-24', timezone: city.timezone, now: now.toISOString(), captureError: null,
    snapshots: [
      { capturedAtUtc: '2026-10-24T13:58:00.000Z', points: Array.from({ length: 13 }, (_, i) => ({ time: new Date(Date.parse(decision) + i * 300_000).toISOString(), temperature: 21 + i / 10 })) },
      { capturedAtUtc: '2026-10-24T14:01:00.000Z', points: [{ time: '2026-10-24T14:30:00Z', temperature: 99 }] },
    ],
    observations: [
      { time: '2026-10-24T13:30:00Z', temperature: 21, firstSeenAt: '2026-10-24T13:35:00Z', rawText: 'before' },
      { time: '2026-10-24T13:55:00Z', temperature: 50, firstSeenAt: '2026-10-24T14:02:00Z', rawText: 'late' },
      { time: '2026-10-24T14:30:00Z', temperature: 21.5, firstSeenAt: '2026-10-24T14:35:00Z', rawText: 'after' },
    ],
    polls: [{ capturedAtUtc: '2026-10-24T13:58:00Z', forecastError: null, observationError: null }],
  }
}
function backend(data = fixture(), clock = now) {
  return new WeatherBackend(undefined, async (url, init) => {
    const parsed = new URL(String(url))
    assert.equal(parsed.pathname, '/api/weather-dashboard/nwp/fine')
    assert.equal(parsed.searchParams.get('cityId'), String(city.id))
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'error')
    return Response.json(data)
  }, () => clock)
}
test('MCP Madrid 16:00 review keeps the earlier forecast and reference, and verifies 16:30', async () => {
  const result = await backend().fiveMinuteReview(city.id, '2026-10-24', '16:00')
  assert.equal(result.status, 'available')
  assert.equal(result.captureTriggered, false)
  assert.equal(result.providerGroup, 'tomorrow')
  assert.equal('decisionAtUtc' in result && result.decisionAtUtc, decision)
  assert.equal(result.review?.referenceHighC, 21)
  assert.equal(result.review?.forecastHighC, 21.6)
  assert.equal(result.review?.targetObservedC, 21.5)
  assert.ok(Math.abs(result.review!.targetErrorC! - 0.1) < 1e-10)
  assert.equal(result.review?.snapshotCapturedAtUtc, '2026-10-24T13:58:00.000Z')
  assert.equal(result.review?.forecastExceedsReference, true)
  assert.equal(result.review?.receivedReportsExceedReference, true)
  assert.ok(result.review?.forecastPoints.every((p) => p.temperature !== 99))
})
test('MCP historical date without checkpoint lists available captures instead of guessing', async () => {
  const result = await backend().fiveMinuteReview(city.id, '2026-10-24')
  // This date is today for the clock above. Use a later read clock for historical discovery.
  assert.equal(result.status, 'missing_or_stale_snapshot')
  const history = await backend(fixture(), new Date('2026-10-25T18:00Z')).fiveMinuteReview(city.id, '2026-10-24')
  assert.equal(history.status, 'checkpoint_required')
  assert.equal(history.review, null)
  assert.equal('availableSnapshots' in history && history.availableSnapshots.length, 2)
})
test('MCP missing, stale, incomplete and unknown-reference states remain explicit', async () => {
  const empty = fixture(); empty.snapshots = []
  assert.equal((await backend(empty).fiveMinuteReview(city.id, empty.date, '16:00')).status, 'missing_or_stale_snapshot')
  const gap = fixture(); gap.snapshots[0].points.splice(3, 1)
  const result = await backend(gap).fiveMinuteReview(city.id, gap.date, '16:00')
  assert.equal(result.status, 'incomplete_forecast')
  assert.equal(result.review?.forecastExceedsReference, null)
  const noReference = fixture(); noReference.observations = []
  assert.equal((await backend(noReference).fiveMinuteReview(city.id, noReference.date, '16:00')).status, 'missing_or_stale_reference')
})
test('MCP rejects wrong city/date/zone, future clock and malformed archives', async () => {
  for (const change of [{ cityId: 999 }, { date: '2026-10-23' }, { timezone: 'Asia/Shanghai' }, { now: '2026-10-25T18:00:00Z' }, { snapshots: null }]) {
    await assert.rejects(backend({ ...fixture(), ...change } as ReturnType<typeof fixture>).fiveMinuteReview(city.id, '2026-10-24', '16:00'), { code: 'INVALID_FINE_ARCHIVE' })
  }
})
test('invalid dates, conflicting arguments and future decisions fail before fetching', async () => {
  const source = new WeatherBackend(undefined, async () => { throw new Error('must not fetch') }, () => now)
  await assert.rejects(source.fiveMinuteReview(city.id, '2026-02-30', '16:00'), { code: 'INVALID_FINE_DATE' })
  await assert.rejects(source.fiveMinuteReview(city.id, '2026-10-25', '16:00'), { code: 'INVALID_FINE_DATE' })
  await assert.rejects(source.fiveMinuteReview(city.id, '2026-10-24', '16:00', decision), { code: 'INVALID_FINE_ARGUMENTS' })
  await assert.rejects(source.fiveMinuteReview(city.id, '2026-10-24', '23:00'), { code: 'INVALID_FINE_TIME' })
  await assert.rejects(source.fiveMinuteReview(city.id, '2026-10-24', undefined, '2026-10-23T14:00:00Z'), { code: 'INVALID_FINE_TIME' })
})
test('Madrid DST repeated hours require explicit offset and normalize to UTC', async () => {
  const data = fixture(); data.date = '2026-10-25'; data.now = '2026-10-25T18:00:00Z'; data.snapshots = []; data.observations = []; data.polls = []
  const source = backend(data, new Date(data.now))
  await assert.rejects(source.fiveMinuteReview(city.id, data.date, '02:00'), { code: 'AMBIGUOUS_FINE_TIME' })
  const earlier = await source.fiveMinuteReview(city.id, data.date, undefined, '2026-10-25T02:00:00+02:00')
  const later = await source.fiveMinuteReview(city.id, data.date, undefined, '2026-10-25T02:00:00+01:00')
  assert.equal('decisionAtUtc' in earlier && earlier.decisionAtUtc, '2026-10-25T00:00:00.000Z')
  assert.equal('decisionAtUtc' in later && later.decisionAtUtc, '2026-10-25T01:00:00.000Z')
})
