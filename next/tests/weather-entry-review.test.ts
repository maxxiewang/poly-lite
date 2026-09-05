import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { ModelAgreementSignalInput, ModelAgreementSignalRow } from '@/database/repositories/model-agreement-trader-repository'
import type { WeatherAgentAudit, WeatherAgentTask } from '@/services/weather-agent/weather-agent-client'
import { WEATHER_AGENT_STATIONS } from '@/services/weather-agent/stations'
import { entryAuditFailure, entryEvidenceKey, entryReviewKey, entryReviewUnsupportedReason, REVIEW_TTL_MS, validateEntryTask } from '@/services/model-agreement-trader/weather-entry-policy'

let fixtureDay = 0
function input(): ModelAgreementSignalInput {
  const id = randomUUID()
  return {
    signal_key: `test:${id}`, station_icao: 'ZBAA', city_id: 4, city_name: 'Beijing', local_date: new Date(Date.UTC(2026, 8, 4 + fixtureDay++)).toISOString().slice(0, 10),
    strategy_version: 'WU_TAF_MODEL_FLOOR_T_MINUS_1_NO_V4', inference_id: 1,
    fusion_prediction_c: 31, metar_prediction_c: 31, target_temperature_c: 30, agreement_temperature_c: 31,
    wu_snapshot_id: 1, wu_forecast_high_f: 89.6, wu_temperature_c: 32, wu_rounded_temperature_c: 32,
    taf_snapshot_id: 1, taf_temperature_c: 31, taf_issue_time_utc: '2026-09-04T00:00:00Z',
    model_prediction_c: 31.2, model_rounded_temperature_c: 31, model_prediction_route: 'fusion',
    event_slug: `test-event-${id}`, event_title: 'test', bucket_label: '30°C', yes_asset_id: `yes-${id}`,
    no_asset_id: `no-${id}`, execution_side: 'NO', execution_asset_id: `no-${id}`,
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  }
}

function report(task: WeatherAgentTask, signal: ModelAgreementSignalRow, now: number): WeatherAgentAudit {
  return {
    task_id: task.task_id, request_id: task.request_id, station: task.station, local_date: signal.local_date,
    as_of: new Date(now - 5 * 60_000).toISOString(), threshold_c: task.threshold_c, operator: '>',
    required_reported_temperature_c: task.threshold_c + 1, answer: 'YES', verdict: 'EXCEEDS_THRESHOLD',
    predictability: 'HIGH', publication_status: 'RELEASED', decision_reason: 'test', publication_reason: 'test',
    publication_checks: ['checked'], publication_failures: [], supporting_evidence: [], counter_evidence: [],
    watch_conditions: [], invalidation_conditions: [], station_policy_version: 'test', case_file_version: 'test',
    decision_strategy_version: 'test', model_name: 'offline', investigation_id: 'offline', duration_seconds: 300, settlement_status: 'PENDING',
  }
}

test('shared station list exactly matches all Python profiles; six missing cities fail closed', () => {
  const profiles = readdirSync(path.resolve(process.cwd(), '../agents/weather-agent/src/weather_agent/stations'))
    .filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).sort()
  assert.deepEqual([...WEATHER_AGENT_STATIONS].sort(), profiles)
  for (const station of ['ZGGG', 'ZGSZ', 'ZHCC', 'ZSJN', 'RPLL', 'MMMX']) {
    assert.equal(entryReviewUnsupportedReason({ ...input(), station_icao: station } as ModelAgreementSignalRow), 'weather_agent_station_unsupported')
  }
  assert.equal(entryReviewUnsupportedReason(input() as ModelAgreementSignalRow), null)
  for (const bucket of ['86°F', '30°C or higher', '30°C or below', '30-31°C', '29°C']) {
    assert.equal(entryReviewUnsupportedReason({ ...input(), bucket_label: bucket } as ModelAgreementSignalRow), 'weather_agent_bucket_contract_unsupported')
  }
})

test('task identity is stable across source refreshes; evidence identity is not', () => {
  const signal = input() as ModelAgreementSignalRow
  const key = entryReviewKey(signal)
  const evidence = entryEvidenceKey(signal)
  const refreshed = { ...signal, last_no_bid: .65, wu_snapshot_id: 2, inference_id: 2, model_prediction_c: 31.3,
    model_rounded_temperature_c: 32, taf_snapshot_id: 2 }
  assert.equal(entryReviewKey(refreshed), key)
  assert.notEqual(entryEvidenceKey(refreshed), evidence)
  for (const change of [
    { target_temperature_c: 29 }, { local_date: '2026-09-05' }, { station_icao: 'ZHHH' },
  ]) assert.notEqual(entryReviewKey({ ...signal, ...change }), key)
  for (const change of [
    { execution_asset_id: 'other' }, { bucket_label: '29°C' }, { yes_asset_id: 'other-yes' },
  ]) assert.equal(entryReviewKey({ ...signal, ...change }), key)
})

test('persisted async review, retries, supersession and atomic order claims (offline SQLite)', async t => {
  const dbPath = path.join(tmpdir(), `poly-lite-weather-entry-${randomUUID()}.db`)
  process.env.DB_PATH = dbPath
  const [{ default: db, closeDatabase }, { modelAgreementTraderRepository: signals }, { weatherEntryReviewRepository: reviews }, { WeatherEntryReviewService }] = await Promise.all([
    import('@/database/db'), import('@/database/repositories/model-agreement-trader-repository'),
    import('@/database/repositories/weather-entry-review-repository'), import('@/services/model-agreement-trader/weather-entry-review'),
  ])
  t.after(() => {
    closeDatabase()
    for (const file of [dbPath, `${dbPath}-shm`, `${dbPath}-wal`]) rmSync(file, { force: true })
  })
  reviews.ensureTables()
  let now = Date.now()
  let signal = signals.createSignal(input())!
  const remote = new Map<string, WeatherAgentTask>()
  const submissions: Array<{ request_id: string; station: string; threshold_c: number }> = []
  let decision: WeatherAgentTask['decision'] = 'YES'
  let losePost = false
  let remoteFailed = false
  let auditOverride: Partial<WeatherAgentAudit> = {}
  const client = {
    submit: async (body: { request_id: string; station: string; threshold_c: number }) => {
      submissions.push(body)
      assert.deepEqual(Object.keys(body).sort(), ['request_id', 'station', 'threshold_c'])
      let task = Array.from(remote.values()).find(item => item.request_id === body.request_id)
      if (!task) {
        task = { ...body, task_id: randomUUID(), status: 'QUEUED', created_at: new Date(now).toISOString(), started_at: null, completed_at: null,
          decision: null, confidence: null, reason: null, retry_after_seconds: null, error: null, status_url: '' }
        remote.set(task.task_id, task)
      }
      if (losePost) { losePost = false; throw new Error('socket closed after accepted POST') }
      return task
    },
    task: async (id: string): Promise<WeatherAgentTask> => ({ ...remote.get(id)!, status: remoteFailed ? 'FAILED' : 'COMPLETED', decision,
      retry_after_seconds: 90, error: remoteFailed ? { code: 'SERVICE_RESTARTED', message: 'restart' } : null }),
    audit: async (id: string) => ({ ...report(remote.get(id)!, signal, now), ...auditOverride }),
    failureAudit: async () => { throw new Error('offline failure details unavailable') },
  }
  let service = new WeatherEntryReviewService(client, () => now)
  const finish = async () => { now += 5_000; service.pump(); await service.drain() }
  const claim = (reviewId: number) => signals.claimOrder({ signalId: signal.id, weatherReviewId: reviewId,
    orderType: 'GTD', executionSide: 'NO', executionAssetId: signal.execution_asset_id,
    yesBid: .1, yesAsk: .12, executionBid: .8, executionAsk: .82, spread: .02, limitPrice: .81, requestedShares: 5 })

  await t.test('request returns immediately, restart reuses request_id after unknown POST outcome', async () => {
    losePost = true
    const first = service.ensure(signal)
    assert.equal(first.status, 'QUEUED')
    assert.equal(service.approval(signal), undefined)
    assert.equal(claim(first.id), undefined)
    await service.drain()
    service = new WeatherEntryReviewService(client, () => now)
    now += 60_000
    service.ensure(signal)
    await service.drain()
    assert.equal(submissions.length, 2)
    assert.equal(submissions[0].request_id, submissions[1].request_id)
    assert.equal(remote.size, 1)
    await finish()
    const approved = service.approval(signal)!
    assert.equal(approved.status, 'APPROVED')
    assert.equal(approved.expires_at_ms, now - 300_000 + REVIEW_TTL_MS)
    assert.ok(reviews.list(signal.id)[0].events.length >= 3)
  })

  await t.test('one approval may authorize repricing but atomic claim prevents simultaneous orders', () => {
    const approved = service.approval(signal)!
    const order = claim(approved.id)!
    assert.equal(order.weather_review_id, approved.id)
    assert.equal(claim(approved.id), undefined)
    signals.updateOrder(order.id, { status: 'cancelled' })
    signals.updateSignal(signal.id, { status: 'armed' })
    const replacement = claim(approved.id)!
    assert.equal(replacement.weather_review_id, order.weather_review_id)
    signals.updateOrder(replacement.id, { status: 'cancelled' })
    signals.updateSignal(signal.id, { status: 'armed' })
  })

  await t.test('approval expiry blocks orders without creating another investigation', async () => {
    const old = reviews.latest(signal.id)!
    const count = submissions.length
    db().prepare('UPDATE weather_entry_reviews SET expires_at_ms=? WHERE id=?').run(1, old.id)
    assert.equal(claim(old.id), undefined)
    for (let i = 0; i < 10; i++) {
      now += REVIEW_TTL_MS
      service.ensure(signal); await service.drain()
    }
    assert.equal(submissions.length, count)
    assert.equal(reviews.latest(signal.id)?.id, old.id)
    assert.equal(reviews.latest(signal.id)?.revoke_reason, 'approval_expired')
    assert.equal(service.approval(signal), undefined)
  })

  await t.test('NO is a rejection, not a reversed trade or repeated paid request', async () => {
    signal = signals.createSignal(input())!
    decision = 'NO'
    auditOverride = { answer: 'NO' }
    service.ensure(signal); await service.drain(); await finish()
    assert.equal(reviews.latest(signal.id)?.status, 'REJECTED')
    const count = submissions.length
    now += 60 * 60_000
    service.ensure(signal); await service.drain()
    assert.equal(submissions.length, count)
    assert.equal(service.approval(signal), undefined)
  })

  await t.test('WAIT with server retry hint stays terminal without another paid task', async () => {
    signal = signals.createSignal(input())!
    decision = 'WAIT'; auditOverride = { answer: null, publication_status: 'WITHHELD' }
    const count = submissions.length
    service.ensure(signal); await service.drain(); await finish()
    for (let i = 0; i < 20; i++) {
      now += 10 * 60_000
      service = new WeatherEntryReviewService(client, () => now)
      service.ensure(signal); await service.drain()
    }
    assert.equal(reviews.latest(signal.id)?.status, 'WAIT')
    assert.equal(submissions.length - count, 1)
    assert.equal(reviews.list(signal.id).length, 1)
  })

  await t.test('wrong date, strictness, publication, stale/future evidence all fail closed', () => {
    const task = { ...Array.from(remote.values())[0], status: 'COMPLETED', decision: 'YES' } as WeatherAgentTask
    const audit = report(task, signal, now)
    assert.equal(entryAuditFailure(audit, task, signal, now), null)
    for (const delta of [
      { local_date: 'wrong' }, { operator: '>=' }, { station: 'SAEZ' }, { threshold_c: 29 },
      { required_reported_temperature_c: 30 }, { publication_status: 'WITHHELD' }, { answer: 'NO' },
      { publication_failures: ['gap'] }, { predictability: 'LOW' }, { as_of: 'bad' },
      { as_of: new Date(now + 1).toISOString() }, { as_of: new Date(now - REVIEW_TTL_MS).toISOString() },
    ]) assert.ok(entryAuditFailure({ ...audit, ...delta } as WeatherAgentAudit, task, signal, now))
    assert.throws(() => validateEntryTask({ ...task, threshold_c: 29 }, task.request_id, signal), /contract_mismatch/)
  })

  await t.test('SERVICE_RESTARTED receives one bounded recovery task', async () => {
    signal = signals.createSignal(input())!
    remoteFailed = true
    service.ensure(signal); await service.drain(); await finish()
    const failed = reviews.latest(signal.id)!
    assert.equal(failed.status, 'FAILED')
    assert.match(failed.reason!, /SERVICE_RESTARTED/)
    assert.equal(claim(failed.id), undefined)
    const count = submissions.length
    now += 24 * 60 * 60_000
    service.ensure(signal); await service.drain(); await finish()
    assert.notEqual(reviews.latest(signal.id)?.request_id, failed.request_id)
    assert.equal(submissions.length, count + 1)
    const recovery = reviews.latest(signal.id)!
    now += 60_000
    service.ensure(signal); await service.drain(); await finish()
    assert.equal(reviews.latest(signal.id)?.request_id, recovery.request_id)
    assert.equal(submissions.length, count + 1)
    remoteFailed = false; decision = 'YES'; auditOverride = {}
  })

  await t.test('late approval remains revoked and cannot revive an invalidated signal', async () => {
    signal = signals.createSignal(input())!
    service.ensure(signal); await service.drain()
    reviews.revoke(signal.id, 'bucket_changed', now)
    signals.updateSignal(signal.id, { status: 'invalidated' })
    await finish()
    const row = reviews.latest(signal.id)!
    assert.equal(row.status, 'APPROVED')
    assert.ok(row.revoked_at_ms)
    assert.equal(service.approval(signal), undefined)
    assert.equal(claim(row.id), undefined)
    assert.equal(signals.getSignal(signal.id)?.status, 'invalidated')
  })

  await t.test('unsupported candidates persist audit without calling the agent', async () => {
    signal = signals.createSignal({ ...input(), station_icao: 'MMMX' })!
    const count = submissions.length
    service.ensure(signal); await service.drain()
    assert.equal(reviews.latest(signal.id)?.status, 'UNSUPPORTED')
    assert.equal(submissions.length, count)
  })

  await t.test('two global task slots, timeout and queued candidate recovery', async () => {
    const candidates = [signals.createSignal(input())!, signals.createSignal(input())!, signals.createSignal(input())!]
    const count = submissions.length
    for (const candidate of candidates) service.ensure(candidate)
    await service.drain()
    assert.equal(submissions.length - count, 2)
    assert.equal(reviews.latest(candidates[2].id)?.status, 'QUEUED')
    now += 20 * 60_000
    service.pump(); await service.drain()
    assert.equal(reviews.latest(candidates[0].id)?.reason, 'weather_task_deadline_exceeded')
    assert.equal(reviews.latest(candidates[1].id)?.reason, 'weather_task_deadline_exceeded')
    signal = candidates[2]
    service.ensure(signal); await service.drain(); await finish()
    assert.equal(reviews.latest(signal.id)?.status, 'APPROVED')
  })

  await t.test('existing live BUY is reconciled and its partial remainder cancelled without approval', async () => {
    const { ModelAgreementTraderWorker } = await import('@/services/model-agreement-trader/model-agreement-trader-worker')
    const worker = new ModelAgreementTraderWorker()
    // Exercise the real branch with only exchange I/O replaced. Never start
    // the market feed, invoke a model, or submit a transaction in these tests.
    const internals = worker as unknown as {
      evaluateSignal: (row: ModelAgreementSignalRow, allow: boolean) => Promise<unknown>
      refreshGtdOrder: (...args: unknown[]) => Promise<void>
      cancelGtd: (...args: unknown[]) => Promise<string>
      submitGtd: (row: ModelAgreementSignalRow, quotes: unknown) => Promise<void>
      submitNoTaker: (row: ModelAgreementSignalRow, quotes: unknown, count: number) => Promise<void>
      weatherGuardAllowsSubmission: () => Promise<boolean>
    }
    signal = signals.createSignal(input())!
    const order = signals.createOrder({ signalId: signal.id, orderType: 'GTD', yesBid: .1, yesAsk: .2,
      executionSide: 'NO', executionAssetId: signal.execution_asset_id, spread: .02, requestedShares: 5 })
    signals.updateOrder(order.id, { status: 'live', exchangeOrderId: 'offline-order', filledShares: 2 })
    signals.updateSignal(signal.id, { status: 'gtd_live' })
    signal = signals.getSignal(signal.id)!
    const calls: string[] = []
    const refresh = t.mock.method(internals, 'refreshGtdOrder', async () => { calls.push('reconcile') })
    const cancel = t.mock.method(internals, 'cancelGtd', async (_signal: unknown, row: unknown, reason: unknown) => {
      assert.equal((row as { filled_shares: number }).filled_shares, 2)
      assert.equal(reason, 'weather_entry_approval_missing_or_expired')
      calls.push('cancel'); return 'filled_or_partial'
    })
    const guard = t.mock.method(internals, 'weatherGuardAllowsSubmission', async () => { throw new Error('must not reach network gate') })
    await internals.evaluateSignal(signal, false)
    assert.deepEqual(calls, ['reconcile', 'cancel'])
    await internals.submitGtd(signal, {})
    await internals.submitNoTaker(signal, {}, 3)
    assert.equal(guard.mock.callCount(), 0)
    refresh.mock.restore(); cancel.mock.restore(); guard.mock.restore()
  })

  await t.test('submission gate rereads sources, bucket, price gap, switch and quote age after approval', async () => {
    signal = signals.createSignal(input())!
    service.ensure(signal); await service.drain(); await finish()
    const { ModelAgreementTraderWorker } = await import('@/services/model-agreement-trader/model-agreement-trader-worker')
    const worker = new ModelAgreementTraderWorker() as unknown as {
      entryApprovalForSubmission: (row: ModelAgreementSignalRow, at: number) => unknown
      latestThreeWaySource: () => unknown
      findLine: () => unknown
      targetYesGapValidation: () => unknown
    }
    const previousEnabled = process.env.MODEL_AGREEMENT_TRADER_ENABLED
    const previousReal = process.env.MODEL_AGREEMENT_TRADER_REAL_ORDER_ENABLED
    process.env.MODEL_AGREEMENT_TRADER_ENABLED = 'true'
    process.env.MODEL_AGREEMENT_TRADER_REAL_ORDER_ENABLED = 'true'
    const source = { localDate: signal.local_date, floorTemperatureC: 31 as number | null, targetTemperatureC: 30,
      wuRoundedC: 32, tafTemperatureC: 31, taf: { id: 1, issue_time_utc: signal.taf_issue_time_utc }, modelRoundedC: 31, modelPredictionRoute: 'fusion' }
    const line = { eventSlug: signal.event_slug, noAssetId: signal.execution_asset_id, yesAssetId: signal.yes_asset_id, label: signal.bucket_label }
    let gap = true
    const mocks = [
      t.mock.method(worker, 'latestThreeWaySource', () => source),
      t.mock.method(worker, 'findLine', () => line),
      t.mock.method(worker, 'targetYesGapValidation', () => ({ passed: gap })),
      t.mock.method(signals, 'getCityDayFilledExposure', () => undefined),
      t.mock.method(signals, 'hasOtherAssetExposure', () => false),
    ]
    try {
      assert.ok(worker.entryApprovalForSubmission(signal, Date.now()))
      source.modelRoundedC = 32
      assert.equal(worker.entryApprovalForSubmission(signal, Date.now()), undefined)
      source.modelRoundedC = 31; source.floorTemperatureC = null
      assert.equal(worker.entryApprovalForSubmission(signal, Date.now()), undefined)
      source.floorTemperatureC = 31; line.label = '30°C or higher'
      assert.equal(worker.entryApprovalForSubmission(signal, Date.now()), undefined)
      line.label = signal.bucket_label; gap = false
      assert.equal(worker.entryApprovalForSubmission(signal, Date.now()), undefined)
      gap = true
      assert.equal(worker.entryApprovalForSubmission(signal, Date.now() - 11_000), undefined)
      process.env.MODEL_AGREEMENT_TRADER_REAL_ORDER_ENABLED = 'false'
      assert.equal(worker.entryApprovalForSubmission(signal, Date.now()), undefined)
    } finally {
      for (const mock of mocks) mock.mock.restore()
      if (previousEnabled === undefined) delete process.env.MODEL_AGREEMENT_TRADER_ENABLED
      else process.env.MODEL_AGREEMENT_TRADER_ENABLED = previousEnabled
      if (previousReal === undefined) delete process.env.MODEL_AGREEMENT_TRADER_REAL_ORDER_ENABLED
      else process.env.MODEL_AGREEMENT_TRADER_REAL_ORDER_ENABLED = previousReal
    }
  })

  await t.test('superseded uncertain POST is not replayed into a new paid task', async () => {
    signal = signals.createSignal(input())!
    losePost = true
    service.ensure(signal); await service.drain()
    reviews.revoke(signal.id, 'signal_no_longer_eligible', now)
    const count = submissions.length
    now += 60_000
    service.pump(); await service.drain()
    assert.equal(submissions.length, count)
    assert.equal(reviews.latest(signal.id)?.reason, 'superseded_with_unknown_task_identity')
    now += 20 * 60_000
    service.pump(); await service.drain()
    assert.equal(reviews.latest(signal.id)?.status, 'FAILED')
  })

  await t.test('price flapping preserves a valid weather approval without another task', async () => {
    const candidate = { ...input(), expires_at: new Date(now + 86_400_000).toISOString() }
    signal = signals.createSignal(candidate)!
    const count = submissions.length
    service.ensure(signal); await service.drain(); await finish()
    const first = reviews.latest(signal.id)!
    assert.equal(first.status, 'APPROVED')
    for (let i = 0; i < 300; i++) {
      signals.updateSignal(signal.id, { status: 'invalidated' })
      signal = signals.rearmInvalidatedSignal(signal.id, candidate)!
      service = new WeatherEntryReviewService(client, () => now)
      service.ensure(signal); await service.drain()
      now += 1_000
    }
    assert.equal(reviews.list(signal.id).length, 1)
    assert.equal(service.approval(signal)?.id, first.id)
    signal = signals.createSignal({ ...candidate, signal_key: randomUUID() })!
    service.ensure(signal); await service.drain()
    assert.equal(submissions.length - count, 1)
    assert.match(reviews.latest(signal.id)?.reason ?? '', /^reused_weather_assessment:/)
    assert.ok(service.approval(signal))
  })

  await t.test('only new frozen evidence creates a bounded reassessment', async () => {
    signal = signals.createSignal({ ...input(), expires_at: new Date(now + 86_400_000).toISOString() })!
    const count = submissions.length
    service.ensure(signal); await service.drain(); await finish()
    for (let i = 0; i < 2; i++) {
      signal = signals.refreshSignalInput(signal.id, { ...signal, taf_snapshot_id: i + 10, model_rounded_temperature_c: 32 })!
      now += 20_000
      service.ensure(signal); await service.drain(); await finish()
      assert.ok(service.approval(signal))
    }
    assert.equal(submissions.length - count, 3)
    signal = signals.refreshSignalInput(signal.id, { ...signal, taf_snapshot_id: 99, model_rounded_temperature_c: 32 })!
    service.ensure(signal); await service.drain()
    assert.equal(submissions.length - count, 3)
    assert.equal(reviews.latest(signal.id)?.reason, 'weather_entry_daily_evidence_budget_exhausted')
    assert.equal(service.approval(signal), undefined)
  })

  await t.test('already queued duplicate signals recheck budget before POST', async () => {
    const candidate = input()
    const candidates = Array.from({ length: 4 }, () => signals.createSignal({ ...candidate, signal_key: randomUUID() })!)
    for (const row of candidates) reviews.create(row, entryReviewKey(row), 1, now, null)
    const count = submissions.length
    service.ensure(candidates[0]); await service.drain()
    now += 10 * 60_000
    new WeatherEntryReviewService(client, () => now).ensure(candidates[1])
    assert.equal(submissions.length - count, 1, 'running same-threshold task blocks another worker even after cooldown')
    signal = candidates[0]
    await finish()
    for (const row of candidates.slice(1)) {
      signal = row
      service.ensure(signal); await service.drain(); await finish()
      now += 10 * 60_000
    }
    assert.equal(submissions.length - count, 1)
    assert.equal(reviews.latest(candidates[3].id)?.reason, 'weather_entry_evidence_already_assessed')
  })

  await t.test('revoking a provider failure does not retry it when market recovers', async () => {
    signal = signals.createSignal(input())!
    remoteFailed = true
    service.ensure(signal); await service.drain(); await finish()
    remoteFailed = false
    const count = submissions.length
    reviews.revoke(signal.id, 'no_execution_price_outside_signal_range', now)
    now += REVIEW_TTL_MS
    service = new WeatherEntryReviewService(client, () => now)
    service.ensure(signal); await service.drain()
    assert.equal(submissions.length, count)
    assert.equal(reviews.latest(signal.id)?.status, 'FAILED')
  })
})
