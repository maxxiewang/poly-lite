import assert from 'node:assert/strict'
import test from 'node:test'

import { forecastOpinions } from '../app/api/weather-dashboard/nwp/forecast-opinions'
import { summarizeNwpSource } from '../app/api/weather-dashboard/nwp/opinion-summary'

const date = '2026-10-12'

function capture(local: string, peakHour: string, peakC: number) {
  return {
    capturedAtLocal: `${date}T${local}`,
    capturedAtUtc: new Date(`${date}T${local}:00+08:00`).toISOString(),
    points: ['08:00', '12:00', '13:00', '21:00'].map((hour) => ({
      time: `${date}T${hour}`, temperature: hour === peakHour ? peakC : 23,
    })),
  }
}

test('summary preserves a one-capture peak-time reversal after the current view returns to normal', () => {
  const opinions = forecastOpinions([
    capture('07:50', '13:00', 28),
    capture('08:10', '12:00', 29),
    capture('08:20', '13:00', 28),
  ], date, 'Asia/Shanghai')
  const summary = summarizeNwpSource({ ...opinions, missingHourlyCohorts: ['09:00'] })
  assert.equal(summary.current?.peak?.firstLocal, '13:00')
  assert.equal(summary.briefPeakTimeShifts.length, 1)
  assert.equal(summary.briefPeakTimeShifts[0].peak.firstLocal, '12:00')
  assert.equal(summary.briefPeakTimeShifts[0].revertedAtLocal, `${date}T08:20`)
  assert.equal(summary.notableChanges.length, 2)
  assert.ok(summary.notableChanges.every((change) => change.peakTimeChanged))
  assert.deepEqual(summary.missingHourlyCohorts, ['09:00'])
})

test('summary keeps missing sources explicit', () => {
  const summary = summarizeNwpSource({ captureCount: 0, captures: [], hourly: [], missingHourlyCohorts: ['06:00'] })
  assert.equal(summary.status, 'no_archive')
  assert.equal(summary.current, null)
  assert.deepEqual(summary.missingHourlyCohorts, ['06:00'])
})
