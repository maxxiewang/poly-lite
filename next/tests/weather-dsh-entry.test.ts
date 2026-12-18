import assert from 'node:assert/strict'
import test from 'node:test'
import os from 'node:os'
import path from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { publishEntry, type entryDecision } from '../weather-analysts/entry-decision'
import type { z } from 'zod'
import type { CityDayRecord } from '../weather-analysts/record'
import { runLabel } from '../weather-analysts/run-label'
import { candidates } from '../weather-entry/markets'
import { MarketWatch } from '../weather-entry/strategy'
import { currentEntrySignal } from '../weather-entry/current-entry'
import { dshHistoryGate } from '../weather-analysts/history-gate'

test('DSH city-day publication, independent qualification, replacement and expiry', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'entry-dsh-'))
  const previous = process.env.WEATHER_DSH_DIR
  process.env.WEATHER_DSH_DIR = dir
  try {
    const { latestDshRun, dshEntrySignal } = await import('../weather-entry/dsh-signal')
    const { atomicJson, dayFile } = await import('../weather-analysts/files')
    const now = Date.parse('2026-11-15T05:28:00Z')
    const iso = new Date(now).toISOString()
    const target = candidates(new Date(now)).find(m => m.city.id === 49)!
    const bucket = { label: '15°C', token: '123', conditionId: 'fixture' }
    const watch = new MarketWatch({ ...target, accepting: true, preopen: false, buckets: [bucket] })
    const buy: z.infer<typeof entryDecision> = { action: 'BUY_YES', label: bucket.label, reason: '平台修复，竞争档回落',
      invalidation: '主档失去领先', validForMinutes: 1 }
    const open = { label: bucket.label, acceptingOrders: true, yesTokenId: bucket.token }
    const historyPoints = Array.from({ length: 36 }, (_, index) => ({ t: now / 1000 - (36 - index) * 60, p: .8 }))
    const historyGate = dshHistoryGate(historyPoints, now, now)
    for (const markets of [[], [open, open], [{ ...open, acceptingOrders: false }]]) {
      assert.equal(publishEntry(buy, markets, iso, now, historyGate).action, 'WAIT')
    }
    assert.equal(publishEntry(buy, [open], iso, now, undefined).action, 'WAIT')
    const blocked = dshHistoryGate(historyPoints.map(point => ({ ...point, p: .65 })), now, now)
    assert.equal(publishEntry(buy, [open], iso, now, blocked).action, 'WAIT')
    const record: CityDayRecord = { version: 1, cityId: target.city.id, marketDate: target.day, eventId: '42',
      timezone: target.city.timezone, analysts: { mastra: [], dsh: [{ id: 'one', trigger: 'start', wokeAt: iso,
        reason: 'fixture', previousPlanRunId: null, outcome: { status: 'completed', finishedAt: iso,
          phase: '方向收敛', judgment: buy.reason, evidence: [{ source: 'fixture', reference: 'one', availableAt: iso, fact: buy.reason }],
          gaps: [], nextAction: '等待', nextReview: null, entryDecision: publishEntry(buy, [open], iso, now, historyGate) } }] } }
    const file = dayFile(target.city.id, target.day)
    const read = () => latestDshRun(target.city.id, target.day)
    await atomicJson(file, record)
    const run = read()
    assert.ok(run)
    assert.equal(runLabel(run), '建议下单')
    if (run.outcome.status !== 'completed') throw new Error('expected completed analysis')
    const later: typeof run = { ...run, id: 'two', outcome: { ...run.outcome,
      entryDecision: { action: 'WAIT', reason: '等待新证据' } } }
    assert.deepEqual([later, run].map(runLabel), ['建议等待', '建议下单'])
    assert.equal(runLabel({ ...run, outcome: { ...run.outcome, entryDecision: undefined } }), null)
    assert.equal(runLabel({ ...run, trigger: 'settlement' }), '已结算')
    const ended: typeof run = { ...run, id: 'three', outcome: { ...run.outcome, phase: '机会已结束',
      entryDecision: { action: 'WAIT', reason: '价格已收敛' } } }
    assert.deepEqual([ended, later, run].map(runLabel), ['机会已结束', '建议等待', '建议下单'])
    assert.equal(runLabel({ ...ended, trigger: 'settlement' }), '已结算')
    for (const price of [.89, .98]) {
      watch.update(new Map([[bucket.token, price]]), now, false)
      assert.equal(dshEntrySignal(watch, now, .98, run), undefined)
    }
    watch.update(new Map([[bucket.token, .95]]), now, false)
    assert.equal(currentEntrySignal(watch, now, .98, () => ({
      samples: 60, minimum: .58, fetchedAt: now, newestAt: now,
    })), undefined)
    assert.equal(dshEntrySignal(watch, now, .98, run)?.bucket?.token, bucket.token)
    assert.equal(dshEntrySignal(watch, now + 60000, .98, run), undefined)
    watch.consumed = true
    assert.equal(dshEntrySignal(watch, now, .98, run), undefined)
    watch.consumed = false
    record.analysts.dsh.push({ id: 'two', trigger: 'market', reason: '竞争改变', wokeAt: iso,
      previousPlanRunId: null, outcome: { status: 'running' } })
    await atomicJson(file, record)
    assert.equal(read()?.id, 'two')
    assert.equal(dshEntrySignal(watch, now, .98, read()), undefined)
    const first = run!.outcome
    assert.ok(first.status === 'completed')
    record.analysts.dsh[1].outcome = { ...first, entryDecision: { action: 'WAIT', reason: '机会撤回' } }
    await atomicJson(file, record)
    assert.equal(dshEntrySignal(watch, now, .98, read()), undefined)
  } finally {
    if (previous === undefined) delete process.env.WEATHER_DSH_DIR
    else process.env.WEATHER_DSH_DIR = previous
    await rm(dir, { recursive: true, force: true })
  }
})
