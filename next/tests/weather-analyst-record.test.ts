import assert from 'node:assert/strict'
import test from 'node:test'
import { analystStatus, cityDayRecord, type CityDayRecord } from '../weather-analysts/record'

type Run = CityDayRecord['analysts']['dsh'][number]
const at = (time: string) => `2026-11-30T${time}:00Z`
function completed(id: string, trigger: Run['trigger'], time: string, prior: string | null, due?: string): Run {
  return {
    id, trigger, reason: '离线合成样例', wokeAt: at(time), previousPlanRunId: prior,
    outcome: { status: 'completed', finishedAt: at(time), phase: '竞争', judgment: '仍需观察',
      evidence: [], gaps: ['缺少新报文'], nextAction: due ? '复查盘口' : '归档',
      nextReview: due ? { dueAt: at(due), purpose: '核对新报文和盘口', wakeEarlierIf: ['新 METAR'], booking: { status: 'confirmed', receipt: id } } : null },
  }
}
const first = completed('a', 'start', '10:58', null, '11:13')
const early = completed('b', 'weather', '11:05', 'a', '11:20')
const timer = completed('c', 'timer', '11:21', 'b', '11:35')
function record(dsh: Run[], mastra: Run[] = []) {
  return { version: 1, cityId: 44, timezone: 'Africa/Johannesburg', eventId: '1471600',
    marketDate: '2026-11-30', analysts: { dsh, mastra } }
}

test('independent journals retain the original promise, early wake and late execution', () => {
  const day = cityDayRecord.parse(record([first, early, timer], [first]))
  assert.equal(analystStatus(day.analysts.dsh), 'scheduled')
  assert.equal(day.analysts.mastra.length, 1)
  assert.equal(analystStatus([]), 'not_started')
  assert.equal(analystStatus([completed('z', 'settlement', '23:00', null)]), 'settled')
})

test('reject obsolete, early, duplicate, overlapping or post-settlement runs', () => {
  for (const invalid of [
    [first, early, { ...timer, previousPlanRunId: 'a' }],
    [first, early, { ...timer, wokeAt: at('11:19') }],
    [first, { ...early, id: 'a' }],
    [{ ...first, outcome: { status: 'running' as const } }, early],
    [first, completed('z', 'settlement', '11:10', 'a'), timer],
  ]) assert.equal(cityDayRecord.safeParse(record(invalid)).success, false)
})

test('a failed wake remains visible and recovery gets its own entry', () => {
  const failed: Run = { ...early, outcome: { status: 'failed', finishedAt: at('11:06'), error: '超时' } }
  const recovery: Run = { ...timer, trigger: 'recovery', previousPlanRunId: null, outcome: { status: 'running' } }
  const day = cityDayRecord.parse(record([first, failed, recovery]))
  assert.equal(analystStatus(day.analysts.dsh.slice(0, 2)), 'failed')
  assert.equal(analystStatus(day.analysts.dsh), 'running')
  assert.equal(cityDayRecord.safeParse({ ...day, timezone: 'Asia/Shanghai' }).success, false)
})

test('a proposed or failed booking cannot be counted as a timer wake', () => {
  for (const booking of [{ status: 'requested' }, { status: 'failed', error: '调度不可用' }] as const) {
    const proposed = structuredClone(first)
    assert(proposed.outcome.status === 'completed' && proposed.outcome.nextReview)
    proposed.outcome.nextReview.booking = booking
    assert.equal(analystStatus(cityDayRecord.parse(record([proposed])).analysts.dsh),
      booking.status === 'requested' ? 'booking_pending' : 'booking_failed')
    assert.equal(cityDayRecord.safeParse(record([proposed, { ...timer, previousPlanRunId: 'a' }])).success, false)
  }
})
