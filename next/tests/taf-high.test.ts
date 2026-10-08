import test from 'node:test'
import assert from 'node:assert/strict'

import { currentTafHigh, tafHighForLocalDate } from '../app/weather/taf-high'

test('TAF TX is matched to the airport local date across UTC midnight', () => {
  const high = tafHighForLocalDate('TAF ZSQD 072101Z 0721/0900 TX26/0806Z TX23/0818Z', '2026-10-07T21:01:00Z', 'Asia/Shanghai', '2026-10-08')
  assert.deepEqual(high, { temperatureC: 26, atUtc: '2026-10-08T06:00:00.000Z' })
  assert.equal(tafHighForLocalDate('TAF ZSQD TX26/0806Z', '2026-10-07T21:01:00Z', 'Asia/Shanghai', '2026-10-09'), null)
})

test('TAF TX resolves month boundary and negative temperatures', () => {
  assert.deepEqual(
    tafHighForLocalDate('TAF EFHK TXM05/0106Z', '2026-01-31T22:00:00Z', 'Europe/Helsinki', '2026-02-01'),
    { temperatureC: -5, atUtc: '2026-02-01T06:00:00.000Z' },
  )
})

test('latest cancellation and reports without TX have no forecast high', () => {
  assert.equal(currentTafHigh([
    { rawTAF: 'TAF ZSQD 080100Z 0801/0900 CNL', issueTime: '2026-10-08T01:00:00Z', mostRecent: 1 },
    { rawTAF: 'TAF ZSQD TX26/0806Z', issueTime: '2026-10-07T21:00:00Z' },
  ], 'Asia/Shanghai', '2026-10-08'), null)
  assert.equal(currentTafHigh([{ rawTAF: 'TAF RJTT 080000Z 0800/0900 01010KT', issueTime: '2026-10-08T00:00:00Z', mostRecent: 1 }], 'Asia/Tokyo', '2026-10-08'), null)
})
