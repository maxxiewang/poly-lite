import assert from 'node:assert/strict'
import test from 'node:test'

import { nwsHigh, parseNwsObservations } from '../app/weather/nws-observations'

test('NWS metric observations use the airport local date and the WRH integer Temp rule', () => {
  const rows = parseNwsObservations({
    SUMMARY: { RESPONSE_CODE: 1 },
    STATION: [{
      STID: 'ZSQD',
      OBSERVATIONS: {
        date_time: ['2026-09-29T15:59:00Z', '2026-09-29T16:00:00Z', '2026-09-30T02:00:00Z', '2026-09-30T02:05:00Z'],
        air_temp_set_1: [31.2, 24.49, 24.5, null],
      },
    }],
  }, 'ZSQD', 'Asia/Shanghai', '2026-09-30')

  assert.equal(rows.length, 2)
  assert.equal(rows[0].observedAtLocal, '2026-09-30 10:00')
  assert.equal(rows[0].rawTempC, 24.5)
  assert.equal(rows[0].settlementTempC, 25)
  assert.equal(rows[1].observedAtLocal, '2026-09-30 00:00')
  assert.equal(rows[1].settlementTempC, 24)
  assert.equal(nwsHigh(rows), rows[0])
})

test('a Synoptic API failure is not presented as an empty observation day', () => {
  assert.throws(() => parseNwsObservations({ SUMMARY: { RESPONSE_CODE: 2, RESPONSE_MESSAGE: 'Invalid token' } }, 'ZSQD', 'Asia/Shanghai', '2026-09-30'), /Invalid token/)
})
