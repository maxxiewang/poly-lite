import assert from 'node:assert/strict'
import test from 'node:test'
import { reviewReports, type DshReport } from '../weather-analysts/metar'

test('Chongqing waits for a local observation even after 01:00, and accepts midnight before 01:00', () => {
  const review = (rows: DshReport[], now = '2026-12-31T17:10:00Z') =>
    reviewReports(rows, 'ZUCK', 'Asia/Shanghai', '2027-01-01', Date.parse(now))
  const midnight = { observedAtUtc: '2026-12-31T16:00:00Z', rawText: 'METAR ZUCK 311600Z 00000KT 00/M02', tempC: 0 }
  const invalid = [
    { observedAtUtc: '2026-12-31T15:59:00Z', rawText: 'ZUCK 311559Z 30/15', tempC: 30 },
    { ...midnight, rawText: 'ZUCK 311553Z 29/15', tempC: 29 },
    { ...midnight, rawText: 'ZSQD 311600Z 26/15' },
    { ...midnight, rawText: 'ZUCK 311600Z NIL' },
    { ...midnight, rawText: undefined },
    { ...midnight, tempC: null },
    { ...midnight, observedAtLocal: '2026-12-31 23:59' },
    { ...midnight, observedAtUtc: 'invalid' },
    { ...midnight, observedAtUtc: '2026-12-31T18:00:00Z', rawText: 'ZUCK 311800Z 10/05' },
  ]
  assert.deepEqual(review([]), [])
  assert.deepEqual(review(invalid), [])
  assert.deepEqual(review([...invalid, midnight], '2026-12-31T16:00:10Z'), [midnight])
})

test('Chicago uses local summer midnight for both the raw observation and provider report', () => {
  const midnight = { observedAtUtc: '2026-07-01T05:00:00Z', tempC: 21 }
  const today = { ...midnight, rawText: 'SPECI KORD 010500Z 21/14' }
  const later = { ...today, observedAtUtc: '2026-07-01T05:10:00Z', rawText: 'KORD 010510Z 21/14' }
  const rows = [today, { ...midnight, rawText: 'KORD 010452Z 27/14' }, later, { ...later, rawText: 'KORD 010519Z 21/14' }]
  assert.deepEqual(reviewReports(rows, 'KORD', 'America/Chicago', '2026-07-01', Date.parse('2026-07-01T05:12Z')), [later, today])
})
