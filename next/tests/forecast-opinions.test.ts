import assert from 'node:assert/strict'
import test from 'node:test'

import { forecastOpinions, missingHourlyCohorts } from '../app/api/weather-dashboard/nwp/forecast-opinions'

const date = '2026-10-12'

function capture(local: string, temperatures: Array<[string, number]>) {
  return {
    capturedAtLocal: `${date}T${local}`,
    capturedAtUtc: new Date(`${date}T${local}:00+08:00`).toISOString(),
    points: temperatures.map(([hour, temperature]) => ({ time: `${date}T${hour}`, temperature })),
  }
}

test('hourly opinions match the chart cohort while every capture retains a brief peak-time change', () => {
  const result = forecastOpinions([
    capture('08:20', [['09:00', 22], ['12:00', 27], ['13:00', 28], ['21:00', 20]]),
    capture('07:50', [['08:00', 20], ['12:00', 27], ['13:00', 28], ['21:00', 20]]),
    capture('08:10', [['09:00', 22], ['12:00', 29], ['13:00', 28], ['21:00', 20]]),
    capture('08:50', [['09:00', 22], ['12:00', 27], ['13:00', 28], ['21:00', 20]]),
  ], date, 'Asia/Shanghai')

  assert.equal(result.captureCount, 4)
  assert.deepEqual(result.captures.map((item) => item.peak?.firstLocal), ['13:00', '12:00', '13:00', '13:00'])
  assert.deepEqual(result.hourly.map((item) => [item.hourLocal, item.capturedAtLocal, item.peak?.firstLocal]), [
    ['08:00', `${date}T07:50`, '13:00'],
    ['09:00', `${date}T08:50`, '13:00'],
  ])
  assert.equal(result.latestCapture?.lastCoveredLocal, '21:00')
  assert.deepEqual(result.captures[1].points.map((point) => [point.time.slice(11, 16), point.temperature]), [
    ['09:00', 22], ['12:00', 29], ['13:00', 28], ['21:00', 20],
  ])
})

test('peak ties and incomplete coverage are reported without inventing a daily maximum', () => {
  const result = forecastOpinions([
    capture('10:50', [['11:00', 26], ['12:00', 28], ['13:00', 28], ['14:00', 27]]),
  ], date, 'Asia/Shanghai')
  assert.deepEqual(result.hourly[0].peak, {
    temperatureC: 28,
    firstLocal: '12:00',
    lastLocal: '13:00',
    tiedHoursLocal: ['12:00', '13:00'],
  })
  assert.equal(result.hourly[0].lastCoveredLocal, '14:00')
  assert.equal(result.hourly[0].pointCount, 4)
  assert.deepEqual(missingHourlyCohorts(result.hourly, `${date}T11:47`, 'Asia/Shanghai'), ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00', '08:00', '09:00', '10:00'])
})

test('spring-forward skips the nonexistent local cohort and selects the next actual hour', () => {
  const targetDate = '2026-03-08'
  const timezone = 'America/New_York'
  const opinions = forecastOpinions([{
    capturedAtLocal: targetDate + 'T01:50', capturedAtUtc: '2026-03-08T06:50:00Z',
    points: [{ time: targetDate + 'T03:00', temperature: 12 }],
  }], targetDate, timezone)
  assert.equal(opinions.hourly[0].hourLocal, '03:00')
  assert.deepEqual(missingHourlyCohorts(opinions.hourly, targetDate + 'T03:10', timezone), ['00:00', '01:00'])
})
