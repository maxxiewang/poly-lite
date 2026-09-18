import assert from 'node:assert/strict'
import test from 'node:test'

import { beijingClock, checkpointColumnIndex, checkpointRelativeState, countdownState, formatCountdown, formatPreciseCountdown, localMinutesOfDay, nearestCheckpoints, parseLocalClock, zonedClockParts } from '../app/weather/weather-clock'

const WELLINGTON = 'Pacific/Auckland'
const NEW_YORK = 'America/New_York'
const KOLKATA = 'Asia/Kolkata'

test('parseLocalClock accepts HH:MM and rejects malformed clocks', () => {
  assert.deepEqual(parseLocalClock('09:25'), { hour: 9, minute: 25 })
  assert.deepEqual(parseLocalClock(' 15:50 '), { hour: 15, minute: 50 })
  assert.equal(parseLocalClock('24:00'), null)
  assert.equal(parseLocalClock('9:5'), null)
  assert.equal(parseLocalClock(undefined), null)
})

test('checkpoint is interpreted in the city time zone, not UTC', () => {
  // 2024-07-01T10:00Z 在惠灵顿（UTC+12）已是当地 7/1 22:00，当天 09:25 已过，
  // 因此下一次是当地 7/2 09:25 = 2024-07-01T21:25Z。
  const reference = new Date('2024-07-01T10:00:00Z')
  const schedule = nearestCheckpoints('09:25', WELLINGTON, reference)
  assert.equal(schedule?.nextCheckpoint.toISOString(), '2024-07-01T21:25:00.000Z')

  // 加尔各答是 UTC+5:30，当地 7/1 09:25 = 03:55 UTC。
  const kolkata = nearestCheckpoints('09:25', KOLKATA, new Date('2024-07-01T00:00:00Z'))
  assert.equal(kolkata?.nextCheckpoint.toISOString(), '2024-07-01T03:55:00.000Z')
})

test('countdown targets today before the checkpoint and tomorrow after it', () => {
  // 惠灵顿当地 2024-07-01 03:00（= 2024-06-30T15:00Z）：当地还没到 09:25，目标就是当天那一次。
  const pendingReference = new Date('2024-06-30T15:00:00Z')
  const pending = countdownState('09:25', WELLINGTON, pendingReference)
  assert.ok(pending)
  assert.equal(pending.targetsToday, true)
  assert.equal(pending.passedToday, false)
  assert.equal(pending.imminent, false)
  assert.equal(pending.remainingMs, 6 * 3_600_000 + 25 * 60_000)

  // 惠灵顿当地 2024-07-01 09:30（= 2024-06-30T21:30Z）刚过当天 09:25，目标是次日。
  const afterReference = new Date('2024-06-30T21:30:00Z')
  const after = countdownState('09:25', WELLINGTON, afterReference)
  assert.ok(after)
  assert.equal(after.targetsToday, false)
  assert.equal(after.passedToday, true)
  assert.equal(after.remainingMs, 23 * 3_600_000 + 55 * 60_000)

  // 两种情形都必须等于「下一次 checkpoint 瞬间 - 参考瞬间」，避免文案和瞬时脱节。
  for (const [reference, countdown] of [[pendingReference, pending], [afterReference, after]] as const) {
    const schedule = nearestCheckpoints('09:25', WELLINGTON, reference)
    assert.equal(countdown.remainingMs, schedule!.nextCheckpoint.getTime() - reference.getTime())
  }
})

test('countdown flips to imminent inside the last 15 minutes only', () => {
  // 惠灵顿当地 09:10（= 2024-06-30T21:10Z）：距 09:25 还有 15 分钟，算临近。
  const imminent = countdownState('09:25', WELLINGTON, new Date('2024-06-30T21:10:00Z'))
  assert.equal(imminent?.imminent, true)
  assert.equal(imminent?.remainingMs, 900_000)

  const notYet = countdownState('09:25', WELLINGTON, new Date('2024-06-30T21:09:59Z'))
  assert.equal(notYet?.imminent, false)
})

test('relative checkpoint timer keeps today\'s timestamp for three hours after it passes', () => {
  // 惠灵顿当地 7/1 06:25：距当天 09:25 还有整三小时，进入展示窗口。
  const before = checkpointRelativeState('09:25', WELLINGTON, new Date('2024-06-30T18:25:00Z'))
  assert.equal(before?.withinWindow, true)
  assert.equal(before?.differenceMs, 3 * 3_600_000)

  // 惠灵顿当地 7/1 09:30：仍指向今天 09:25，显示已过五分钟，而非跳到明天。
  const after = checkpointRelativeState('09:25', WELLINGTON, new Date('2024-06-30T21:30:00Z'))
  assert.equal(after?.withinWindow, true)
  assert.equal(after?.differenceMs, -5 * 60_000)
  assert.equal(formatPreciseCountdown(after!.differenceMs), '0:05:00')

  // 窗口外不显示秒级计时。
  const outside = checkpointRelativeState('09:25', WELLINGTON, new Date('2024-06-30T15:00:00Z'))
  assert.equal(outside?.withinWindow, false)
})

test('window progress stays inside 0–1 across the whole checkpoint interval', () => {
  // 惠灵顿当地 2024-06-30 22:00：上个 checkpoint 是当地 6/30 09:25，距离 12 小时 35 分。
  const reference = new Date('2024-06-30T10:00:00Z')
  const schedule = nearestCheckpoints('09:25', WELLINGTON, reference)
  assert.ok(schedule)
  assert.ok(schedule.windowProgress >= 0 && schedule.windowProgress <= 1)
  assert.ok(Math.abs(schedule.windowProgress - (12 * 60 + 35) / 1_440) < 1e-6)
})

test('daylight saving keeps the local clock stable across a New York transition', () => {
  // 2024-03-10 是美东 DST 切换日。若用参考日的固定偏移，切换日后一天的 checkpoint 会偏一小时；
  // 这里要求下一次 checkpoint 在城市当地始终落在 15:50。
  for (const reference of [new Date('2024-03-09T18:00:00Z'), new Date('2024-03-10T18:00:00Z'), new Date('2024-03-11T18:00:00Z'), new Date('2024-11-03T12:00:00Z')]) {
    const schedule = nearestCheckpoints('15:50', NEW_YORK, reference)
    assert.ok(schedule)
    const local = zonedClockParts(NEW_YORK, schedule.nextCheckpoint)
    assert.equal(local.hour, 15)
    assert.equal(local.minute, 50)
    assert.ok(schedule.nextCheckpoint.getTime() > reference.getTime())
  }
})

test('daylight saving keeps the local clock stable for London and Auckland too', () => {
  for (const [timezone, clock, reference] of [
    ['Europe/London', '15:50', '2024-03-31T23:00:00Z'],
    ['Pacific/Auckland', '09:25', '2024-09-29T01:00:00Z'],
    ['Australia/Lord_Howe', '09:25', '2024-10-05T22:00:00Z'],
  ] as const) {
    const schedule = nearestCheckpoints(clock, timezone, new Date(reference))
    assert.ok(schedule)
    const local = zonedClockParts(timezone, schedule.nextCheckpoint)
    assert.equal(`${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`, clock, timezone)
  }
})

test('countdown never returns a negative remaining time', () => {
  const samples = ['2024-01-01T00:00:00Z', '2024-06-15T12:34:56Z', '2024-12-31T23:59:00Z']
  for (const sample of samples) {
    const countdown = countdownState('15:50', NEW_YORK, new Date(sample))
    assert.ok(countdown)
    assert.ok(countdown.remainingMs > 0)
    // 正常一天是 24 小时；夏令时回拨日这一段可以是 25 小时。
    assert.ok(countdown.remainingMs <= 25 * 3_600_000)
  }
})

test('formatCountdown uses stable, width-friendly units', () => {
  assert.equal(formatCountdown(14 * 60_000 + 59_000), '14:59')
  assert.equal(formatCountdown(59_000), '0:59')
  assert.equal(formatCountdown(900_000), '15m')
  assert.equal(formatCountdown(3_600_000), '1h')
  assert.equal(formatCountdown(3_900_000), '1h05')
  assert.equal(formatCountdown(29 * 3_600_000), '1d05h')
})

test('localMinutesOfDay converts a local clock to minutes past midnight', () => {
  assert.equal(localMinutesOfDay('10:00'), 600)
  assert.equal(localMinutesOfDay('17:00'), 1020)
  assert.equal(localMinutesOfDay('09:05'), 545)
  assert.equal(localMinutesOfDay('bad'), null)
  assert.equal(localMinutesOfDay(undefined), null)
})

test('checkpointColumnIndex maps the local clock onto the heatmap grid', () => {
  const range = { fromMinutes: 600, toMinutes: 1020, stepMinutes: 5 }
  assert.equal(checkpointColumnIndex(600, range), 0)
  assert.equal(checkpointColumnIndex(605, range), 1)
  assert.equal(checkpointColumnIndex(1020, range), 84)
  // 格子之间是小数：14:32 落在 14:30 那一格内的 40%。
  assert.equal(checkpointColumnIndex(872, range), 54.4)
  // 网格之外返回 null，调用方据此不画游标。
  assert.equal(checkpointColumnIndex(599, range), null)
  assert.equal(checkpointColumnIndex(1021, range), null)
  assert.equal(checkpointColumnIndex(700, { fromMinutes: 600, toMinutes: 1020, stepMinutes: 0 }), null)
})

test('Beijing clock conversion still matches the card summary', () => {
  const now = new Date('2024-07-01T10:00:00Z')
  const wellington = beijingClock('09:25', WELLINGTON, now)
  // 惠灵顿 09:25 折合北京时间 05:25，当地比北京早 4 小时（dayOffset 沿用既有语义，
  // 比较的是参考瞬间与 checkpoint 瞬间各自在「城市 / 北京」的日历日）。
  assert.equal(wellington?.clock, '05:25')
  assert.equal(wellington?.offsetMinutes, 240)

  // 与北京同时区的城市不产生时差标注。
  const qingdao = beijingClock('15:50', 'Asia/Shanghai', now)
  assert.equal(qingdao?.clock, '15:50')
  assert.equal(qingdao?.dayOffset, 0)
  assert.equal(qingdao?.offsetMinutes, 0)

  // 非法钟点仍然返回 null，卡片退回不带 BJ 标注的渲染。
  assert.equal(beijingClock('99:99', WELLINGTON, now), null)
  assert.equal(beijingClock(undefined, WELLINGTON, now), null)
})
