import assert from 'node:assert/strict'
import test from 'node:test'
import { fineCheckpoints, fineReview, selectFineSnapshot, type FineArchive } from '../app/weather/tomorrow-fine-review'

const at = '2026-10-24T14:00:00.000Z' // Madrid 16:00 before DST change
const points = Array.from({ length: 7 }, (_, i) => ({ time: new Date(Date.parse(at) + i * 300_000).toISOString(), temperature: 21 + i / 10 }))
function archive(): FineArchive {
  return { date: '2026-10-24', timezone: 'Europe/Madrid', polls: [], snapshots: [{ capturedAtUtc: '2026-10-24T13:58:00.000Z', points }], observations: [
    { time: '2026-10-24T13:30:00.000Z', temperature: 21, firstSeenAt: '2026-10-24T13:35:00.000Z', rawText: 'before' },
    { time: '2026-10-24T14:30:00.000Z', temperature: 21.5, firstSeenAt: '2026-10-24T14:35:00.000Z', rawText: 'after' },
  ] }
}
test('16:00 replay uses only an available prior snapshot, never the later revision', () => {
  const a = archive()
  a.snapshots.push({ capturedAtUtc: '2026-10-24T14:01:00.000Z', points: points.map((p) => ({ ...p, temperature: 99 })) })
  assert.equal(selectFineSnapshot(a.snapshots, at)?.capturedAtUtc, '2026-10-24T13:58:00.000Z')
  assert.equal(selectFineSnapshot(a.snapshots, '2026-10-24T13:57:00Z'), null)
  assert.equal(selectFineSnapshot(a.snapshots, '2026-10-24T14:12:00Z'), null)
})
test('half-hour forecast, observed high and exact target are independently verified', () => {
  const r = fineReview(archive(), at, Date.parse('2026-10-24T18:00:00Z'))
  assert.equal(r.baseline, 21)
  assert.equal(r.predicted, 21.6)
  assert.equal(r.complete, true)
  assert.equal(r.predictedNewHigh, true)
  assert.equal(r.observedNewHigh, true)
  assert.equal(r.observed, 21.5)
  assert.equal(r.target?.temperature, 21.5)
  assert.equal(r.predictedTarget?.temperature, 21.6)
})
test('late reports and later corrections cannot set the as-of reference high', () => {
  const a = archive()
  a.observations.push({ time: '2026-10-24T13:55:00Z', temperature: 50, firstSeenAt: '2026-10-24T14:02:00Z', rawText: 'late' })
  const r = fineReview(a, at, Date.parse('2026-10-24T18:00:00Z'))
  assert.equal(r.baseline, 21)
  assert.equal(r.observed, 21.5)
})
test('missing internal point or missing horizon suppresses the forecast verdict', () => {
  for (const missing of [3, 6]) {
    const a = archive()
    a.snapshots[0].points = points.filter((_, i) => i !== missing)
    const r = fineReview(a, at, Date.parse(at))
    assert.equal(r.complete, false)
    assert.equal(r.predictedNewHigh, null)
  }
})
test('stale or missing observations cannot yield a no-new-high conclusion', () => {
  const a = archive()
  a.observations[0].time = '2026-10-24T12:00:00Z'
  assert.equal(fineReview(a, at, Date.parse(at)).baseline, null)
  a.observations = []
  assert.equal(fineReview(a, at, Date.parse(at)).observedNewHigh, null)
})
test('future outcome is unavailable before the later report has actually arrived', () => {
  const r = fineReview(archive(), at, Date.parse('2026-10-24T14:32:00Z'))
  assert.equal(r.observed, null)
  assert.equal(r.target, null)
})
test('off-grid live checkpoint checks available five-minute points without interpolation', () => {
  const r = fineReview(archive(), '2026-10-24T14:00:03Z', Date.parse('2026-10-24T14:00:03Z'))
  assert.equal(r.complete, true)
  assert.equal(r.predictedTarget, null)
})
test('DST replay has distinct UTC checkpoints for both Madrid 02:00 occurrences', () => {
  const c = fineCheckpoints('2026-10-25', 'Europe/Madrid', Date.parse('2026-10-26T00:00Z'))
  const repeated = c.filter((p) => p.label.startsWith('02:00'))
  assert.equal(repeated.length, 2)
  assert.notEqual(repeated[0].utc, repeated[1].utc)
  assert.equal(c.length, 25 * 12)
  assert.equal(fineCheckpoints('2026-10-25', 'Asia/Shanghai', Date.parse('2026-10-25T08:00Z')).at(-1)?.label.slice(0, 5), '16:00')
})

test('daily high comparison never uses the following local day forecast', () => {
  const a = archive()
  a.snapshots = [{ capturedAtUtc: '2026-10-24T21:43:00Z', points: Array.from({ length: 7 }, (_, i) => ({ time: new Date(Date.parse('2026-10-24T21:45:00Z') + i * 300_000).toISOString(), temperature: i >= 3 ? 99 : 21 })) }]
  const r = fineReview(a, '2026-10-24T21:45:00Z', Date.parse('2026-10-24T22:30:00Z'))
  assert.equal(r.complete, false)
  assert.equal(r.predicted, 21)
  assert.equal(r.predictedNewHigh, null)
})
