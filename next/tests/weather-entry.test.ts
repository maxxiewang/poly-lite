import { historicalWindow, parsePriceHistory, type HistoryWindow } from '../weather-entry/price-history'
import Database from 'better-sqlite3'
import assert from 'node:assert/strict'
import test from 'node:test'
import { candidates, parseMarket } from '../weather-entry/markets'
import { cities, MarketWatch, type Market } from '../weather-entry/strategy'
import { OrderJournal } from '../weather-entry/journal'
import type { WatchedCityDay, WorkerStatus } from '../weather-entry/status-types'

const minute = 60_000
const market: Market = {
  key: '49:2026-10-19', day: '2026-10-19', slug: 'highest-temperature-in-qingdao-on-october-19-2026',
  // Historical crossing tests use a synthetic 60-minute, 90-cent rule.
  city: { ...cities.find(city => city.id === 49)!, threshold: .90, minutes: 60 },
  buckets: [{ token: '1', conditionId: '1', label: '18°C' }, { token: '2', conditionId: '2', label: '19°C' }],
  preopen: true, accepting: false,
}

function history(floor = .65, omitSecondAfter = Infinity) {
  const watch = new MarketWatch(market)
  for (let index = 0; index < 60; index++) {
    const panel = new Map([['1', index === 10 ? floor : .70]])
    if (index < omitSecondAfter) panel.set('2', .40)
    assert.equal(watch.update(panel, index * minute), undefined)
    if (index === 0) watch.observePreopen()
  }
  return watch
}

const evidence = (minimum = .65, samples = 60) => ({ minimum, samples, fetchedAt: 1, newestAt: 1 })
const diagnosticHistory = (token: string) => evidence(token === '1' ? .65 : .40)
function crossing(watch: MarketWatch, updates: [string, number][], at: number, window: HistoryWindow = evidence()) {
  const signal = watch.update(new Map(updates), at)
  return signal?.reason === 'history_pending' ? watch.qualify(signal, window, at) : signal
}

test('eight cities have explicit thresholds, windows and tiers', () => {
  assert.deepEqual(cities.map(c => [c.id, c.threshold, c.minutes, c.tier]), [
    [49,.80,30,'A'], [6,.80,30,'A'], [18,.80,30,'A'], [36,.79,60,'A'],
    [33,.78,40,'B'], [8,.75,45,'B'], [32,.81,60,'B'], [37,.80,45,'B'],
  ])
  const current = candidates(new Date('2026-10-19T01:00:00Z'), 0, 0)
  assert.equal(current.find(item => item.city.id === 32)?.day, '2026-10-18')
  assert.equal(current.find(item => item.city.id === 49)?.day, '2026-10-19')
  assert.equal(current.find(item => item.city.id === 37)?.day, '2026-10-18')
})

test('65¢ is inclusive and a qualified crossing can be evaluated again after a drop if no order was claimed', () => {
  const watch = history()
  const signal = crossing(watch, [['1', .90]], 60 * minute)
  assert.equal(signal?.reason, 'qualified')
  assert.equal(signal.samples, 60)
  assert.equal(signal.minimum, .65)
  assert.equal(watch.consumed, false)
  assert.equal(watch.update(new Map([['1', .70]]), 61 * minute), undefined)
  const second = crossing(watch, [['1', .91]], 62 * minute)
  assert.equal(second?.reason, 'qualified')
  assert.equal(second.historyAt, 62 * minute)
})

test('an observed crossing waits for a clean rolling window without needing another quote', async () => {
  const { displayCandidate } = await import('../weather-entry/display-candidate')
  const watch = history()
  const trigger = 60 * minute
  const prices = Array.from({ length: 90 }, (_, index) => ({
    t: index * 60, p: index === 20 ? .64 : index < 60 ? .70 : .95,
  }))
  const window = (at: number) => historicalWindow(prices, at, at)
  assert.equal(crossing(watch, [['1', .95]], trigger, window(trigger))?.reason, 'history_below_floor')
  assert.equal(watch.consumed, false)
  assert.equal(watch.update(new Map([['2', .91]]), 61 * minute), undefined)
  assert.equal(watch.qualifyWaiting(window(70 * minute), 70 * minute), undefined)
  const now = 90 * minute
  const candidate = displayCandidate(watch.progress(now, () => window(now)), .90, now)
  assert.equal(candidate?.reason, 'waiting_history_floor')
  assert.equal(candidate.ask, null)
  const signal = watch.qualifyWaiting(window(now), now)
  assert.equal(signal?.bucket?.token, '1')
  assert.equal(signal.ask, .95)
  assert.equal(signal.historyAt, now)
  assert.deepEqual(signal.recovery, { source: 'rolling_window', evidenceAt: trigger })
  assert.equal(watch.consumed, false)
  assert.equal(watch.qualifyWaiting(window(now), now), undefined)
})

test('a drop below threshold or loss of coverage cancels the waiting crossing', () => {
  for (const cancel of [
    (watch: MarketWatch) => watch.update(new Map([['1', .89]]), 61 * minute),
    (watch: MarketWatch) => watch.invalidateToken('1'),
    (watch: MarketWatch) => watch.gap(),
  ]) {
    const watch = history()
    assert.equal(crossing(watch, [['1', .95]], 60 * minute, evidence(.64))?.reason, 'history_below_floor')
    cancel(watch)
    assert.equal(watch.waitingCross, undefined)
    assert.equal(watch.qualifyWaiting(evidence(), 90 * minute), undefined)
    assert.equal(watch.consumed, false)
  }
})

test('cold bucket gaps do not block the candidate, while reconnect and ambiguous hits are guarded', () => {
  const missing = history(.65, 50)
  assert.equal(crossing(missing, [['1', .91], ['2', .40]], 60 * minute)?.reason, 'qualified')
  const gap = history()
  gap.gap()
  assert.equal(gap.openingVerified, false)
  assert.equal(gap.update(new Map([['1', .91], ['2', .40]]), 60 * minute), undefined)
  assert.equal(gap.consumed, false)
  const ambiguous = history()
  assert.equal(ambiguous.update(new Map([['1', .91], ['2', .92]]), 60 * minute)?.reason, 'ambiguous_first_touch')
  assert.equal(ambiguous.consumed, false)
  assert.equal(ambiguous.update(new Map([['1', .89]]), 61 * minute), undefined)
  assert.equal(crossing(ambiguous, [['1', .91]], 62 * minute)?.reason, 'qualified')
})

test('an already open market can qualify after observing a full window and a real crossing', () => {
  const watch = new MarketWatch({ ...market, preopen: false, accepting: true })
  for (let index = 0; index < 60; index++) watch.update(new Map([['1', .70], ['2', .40]]), index * minute)
  watch.observePreopen()
  assert.equal(crossing(watch, [['1', .91]], 60 * minute)?.reason, 'qualified')
})

test('Gamma resolves the YES token by outcome name and refuses incomplete bucket sets', () => {
  const candidate = candidates(new Date('2026-10-19T01:00:00Z'), 0, 0).find(item => item.city.id === 49)!
  const event = { slug: candidate.slug, active: true, markets: ['a', 'b'].map((hex, index) => ({
    version: 'v1', outcomes: '["No","Yes"]', clobTokenIds: [String(10 + index), String(20 + index)],
    active: true, acceptingOrders: true, conditionId: '0x' + hex.repeat(64),
  })) }
  const result = parseMarket(candidate, event)
  assert.equal(result?.accepting, true)
  assert.deepEqual(result?.buckets.map(bucket => bucket.token), ['20', '21'])
  assert.equal(result?.buckets[0].signingVersion, 2)
  for (const cityId of [49, 6]) {
    const city = candidates(new Date('2026-12-03T04:00:00Z')).find(item => item.city.id === cityId)!
    const markets = event.markets.map(m => ({ ...m, version: 'v2', positionIds: m.clobTokenIds }))
    assert.deepEqual(parseMarket(city, { slug: city.slug, markets })?.buckets.map(b => b.signingVersion), [3, 3])
    markets[0].positionIds = ['77', '88']
    assert.equal(parseMarket(city, { slug: city.slug, markets })?.buckets[0].token, '88')
    markets[0].version = 'unknown'
    assert.throws(() => parseMarket(city, { slug: city.slug, markets }), /unsupported_market_version/)
  }
  assert.throws(() => parseMarket(candidate, { ...event, markets: event.markets.slice(0, 1) }), /invalid_bucket_set/)
})

test('durable order claims prevent duplicate city days after restart without blocking other city days', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const directory = mkdtempSync(join(tmpdir(), 'weather-entry-test-'))
  const filename = join(directory, 'orders.sqlite')
  try {
    const firstDb = new Database(filename)
    const first = new OrderJournal(firstDb)
    assert.equal(first.claim(market.key, 'sig', '1', 4), 'claimed')
    first.update(market.key, 'unknown', null, {})
    firstDb.close()
    const restartedDb = new Database(filename)
    const restarted = new OrderJournal(restartedDb)
    try {
      assert.equal(restarted.pending()[0].status, 'unknown')
      assert.equal(restarted.hasClaim(market.key), true)
      assert.equal(restarted.hasClaim('3:2026-10-19'), false)
      assert.equal(restarted.claim(market.key, 'sig', '1', 4), 'duplicate_city_day')
      assert.equal(restarted.claim('3:2026-10-19', 'other', '3', 4), 'claimed')
    } finally { restartedDb.close() }
  } finally { rmSync(directory, { recursive: true, force: true }) }
})

test('weather entry requires no cumulative budget and ignores the legacy setting', async () => {
  const { readWeatherEntryConfig } = await import('../weather-entry/config')
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', WEATHER_ENTRY_MAX_PRICE_CENTS: '95', WEATHER_ENTRY_MAX_SPEND_USD: '5' }
  const config = readWeatherEntryConfig(env)
  assert.deepEqual(config.invalid, [])
  assert.equal(config.maxSpendUsd, 5)
  assert.equal(config.gtdShares, 5)
  assert.equal(readWeatherEntryConfig({ ...env, WEATHER_ENTRY_GTD_SHARES: '8' }).gtdShares, 8)
  assert.deepEqual(readWeatherEntryConfig({ ...env, WEATHER_ENTRY_GTD_SHARES: '0' }).invalid, ['WEATHER_ENTRY_GTD_SHARES'])
  assert.deepEqual(readWeatherEntryConfig({ ...env, WEATHER_ENTRY_PILOT_BUDGET_USD: '0' }), config)
})

test('passive GTD improves the bid by one-third of the spread within tick and cap limits', async () => {
  const { weatherEntryGtdPrice } = await import('../weather-entry/execution')
  assert.equal(weatherEntryGtdPrice(.89, .892, .001, .979), .891)
  assert.equal(weatherEntryGtdPrice(.88, .91, .001, .979), .89)
  assert.equal(weatherEntryGtdPrice(.70, .94, .001, .979), .75)
  assert.equal(weatherEntryGtdPrice(.89, .891, .001, .979), null)
  assert.equal(weatherEntryGtdPrice(.94, .98, .01, .95), .95)
  assert.equal(weatherEntryGtdPrice(.95, .98, .01, .95), null)
})

test('paired entry reserves both legs together and retains the GTD id across restart', async () => {
  const { entryGtdOrderIds } = await import('../weather-entry/journal')
  const db = new Database(':memory:')
  try {
    const first = new OrderJournal(db)
    const plan = { price: .89, shares: 5, expiresAt: 1_800_000_000 }
    assert.equal(first.claim('1:day', 'a', '101', 5, plan), 'claimed')
    first.releaseNotSent('1:day')
    assert.deepEqual(first.pendingGtd(), [])
    assert.equal(first.claim('1:day', 'b', '101', 5, plan), 'claimed')
    first.update('1:day', 'acknowledged', 'fak', {})
    first.updateGtd('1:day', 'acknowledged', 'gtd', {})
    const reopened = new OrderJournal(db)
    assert.equal(reopened.claim('1:day', 'c', '101', 5, plan), 'duplicate_city_day')
    assert.equal(reopened.pending()[0].order_id, 'fak')
    assert.deepEqual(reopened.pendingGtd(), [{ ...plan, key: '1:day', token: '101', orderId: 'gtd', status: 'acknowledged' }])
    assert.deepEqual(entryGtdOrderIds(db, '101'), ['gtd'])
    assert.deepEqual(entryGtdOrderIds(db, '102'), [])
    reopened.updateGtd('1:day', 'closed', 'gtd', { filledShares: 2 })
    assert.deepEqual(reopened.pendingGtd(), [])
    assert.equal(reopened.pending()[0].order_id, 'fak')
  } finally { db.close() }
})

test('GTD reconciliation cancels only at expiry and records partial terminal fills', async (context) => {
  const { reconcileEntryGtd } = await import('../weather-entry/execution')
  const db = new Database(':memory:')
  const expiresAt = 1_800_000_000
  let now = (expiresAt - 1) * 1000
  context.mock.method(Date, 'now', () => now)
  try {
    const journal = new OrderJournal(db)
    journal.claim('1:day', 'paired', '101', 5, { price: .89, shares: 5, expiresAt })
    journal.updateGtd('1:day', 'acknowledged', 'gtd-id', {})
    journal.claim('2:day', 'unknown', '102', 5, { price: .90, shares: 5, expiresAt })
    const events: string[] = []
    const cancellations: string[] = []
    const orders = {
      reconcile: async ({ orderId }: { orderId: string }) => {
        assert.equal(orderId, 'gtd-id')
        return { terminal: cancellations.length > 0, isOpen: cancellations.length === 0, filledShares: 2, status: 'test' }
      },
      cancel: async ({ orderId }: { orderId: string }) => { cancellations.push(orderId) },
    }
    const run = () => reconcileEntryGtd(journal, (event, fields) => {
      events.push(event)
      if (event === 'gtd_reconciled') assert.equal(fields?.filledShares, 2)
    }, new Set(), journal.pendingGtd(), orders)
    await run()
    assert.deepEqual(cancellations, [])
    now = expiresAt * 1000
    await run()
    assert.deepEqual(cancellations, ['gtd-id'])
    assert.equal(journal.pendingGtd().length, 2)
    await run()
    assert.ok(events.includes('gtd_manual_review'))
    assert.ok(events.includes('gtd_reconciled'))
    assert.deepEqual(journal.pendingGtd().map(claim => claim.key), ['2:day'])
  } finally { db.close() }
})

test('a full-window crossing to 100¢ pauses without consuming the day', () => {
  const watch = history()
  assert.equal(crossing(watch, [['1', 1]], 60 * minute)?.reason, 'ask_above_cap')
  assert.equal(watch.consumed, false)
})

test('status reader preserves order details and filters log history by local city day', async () => {
  const { readDashboard } = await import('../weather-entry/status-reader')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const directory = mkdtempSync(join(tmpdir(), 'weather-entry-status-'))
  const filename = join(directory, 'orders.sqlite')
  assert.equal(readDashboard(undefined).state, 'unconfigured')
  assert.equal(readDashboard(filename).state, 'waiting')
  const db = new Database(filename)
  db.exec("CREATE TABLE existing_project_table (id INTEGER PRIMARY KEY)")
  assert.equal(readDashboard(filename).state, 'waiting')
  const journal = new OrderJournal(db)
  try {
    const runId = 'test-run'
    journal.writeStatus({ runId, phase: 'running', connected: true, lastMessageAt: Date.now(), lastDiscoveryAt: Date.now(),
      subscribedAssets: 36, inFlight: 0, maxPrice: .95, markets: [49, 3].map(cityId => ({
        key: cityId + ':2026-10-19', cityId, day: '2026-10-19', slug: market.slug, threshold: .90,
        accepting: true, openingVerified: false, outcome: null, bucketCount: 2, quotedCount: 2,
        decision: { event: 'first_touch', at: '2026-10-19T10:00:00Z', reason: 'history_below_floor', bucket: '18°C',
          latestBelowFloor: { sampleAt: 1000, sourceAt: 900, price: .64 } },
        leadingBucket: '18°C', leadingAsk: .70, bucketProgress: history().progress(60 * minute, diagnosticHistory),
      })) })
    journal.writeBlockedStatus({ runId: 'other-run', phase: 'blocked', connected: false, lastMessageAt: null,
      lastDiscoveryAt: null, subscribedAssets: 0, inFlight: 0, maxPrice: null, markets: [] })
    const now = new Date().toISOString()
    const historyFloorEvidence = { below: [{ sampleAt: 1000, sourceAt: 900, price: .64 }] }
    for (let index = 0; index < 102; index++) {
      journal.recordEvent(now, runId, 'first_touch', {
        cityId: 49, day: '2026-10-19', historySamples: 60,
        historyFloorEvidence: index === 101 ? historyFloorEvidence : undefined,
      })
    }
    journal.recordEvent(now, runId, 'order_result_unknown', { cityDay: '3:2026-10-19', errorCategory: 'execution_timeout' })
    journal.claim('49:2026-10-19', 'sig', '1', 4)
    journal.update('49:2026-10-19', 'closed', 'test-order', { fill: 'partial', filledShares: 2, averageFillPrice: .90 })
    const first = readDashboard(filename, { city: 49, day: '2026-10-19', event: 'first_touch' })
    assert.equal(first.status?.runId, runId)
    assert.equal(first.orders[0].maxSpendUsd, 4)
    assert.equal(first.status?.markets[0].bucketProgress, undefined)
    assert.deepEqual(first.status?.markets[0].decision?.latestBelowFloor, { sampleAt: 1000, sourceAt: 900, price: .64 })
    assert.equal(first.events[0].fields.historyFloorEvidence, undefined)
    const detail = readDashboard(filename, { city: 49, day: '2026-10-19', detail: true })
    assert.deepEqual(detail.status?.markets.map(m => m.cityId), [49])
    assert.equal(detail.events.length, 100)
    assert.equal(detail.events.every(row => row.cityKey === '49:2026-10-19'), true)
    assert.deepEqual(detail.events[0].fields.historyFloorEvidence, historyFloorEvidence)
    assert.equal(detail.status?.markets[0].bucketProgress?.[0].samples, 60)
    assert.equal(first.orders[0].details?.filledShares, 2)
    assert.equal(first.events.length, 100)
    assert.equal(first.hasMoreEvents, true)
    const second = readDashboard(filename, { city: 49, before: first.events.at(-1)?.id })
    assert.equal(second.events.length, 2)
    assert.equal(second.hasMoreEvents, false)
    assert.equal(readDashboard(filename, { city: 3 }).events[0].event, 'order_result_unknown')
    const summary = readDashboard(filename, { summary: true })
    assert.deepEqual(summary.status, first.status)
    assert.deepEqual(summary.events, [])
    assert.deepEqual(summary.orders, [])
    assert.equal(summary.hasMoreEvents, false)
  } finally { assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'existing_project_table'").get()); db.close(); rmSync(directory, { recursive: true, force: true }) }
})

test('delayed stream messages keep coverage when ordered, while invalid timestamps still break coverage', async () => {
  const { assessStreamTimestamp } = await import('../weather-entry/stream-time')
  const now = 1793693139392
  assert.equal(assessStreamTimestamp('1793693006609', now, true).action, 'accept')
  assert.equal(assessStreamTimestamp('1793693006609', now, false).action, 'accept')
  assert.equal(assessStreamTimestamp(now - 15_000, now, false, now - 5_000).action, 'ignore_older_update')
  assert.equal(assessStreamTimestamp(now - 15_000, now, false, now - 16_000).action, 'accept')
  assert.equal(assessStreamTimestamp(now + 1001, now, true).action, 'market_gap')
  assert.equal(assessStreamTimestamp(null, now, true).action, 'market_gap')
  assert.equal(assessStreamTimestamp(now - 20, now, true, now - 10).action, 'ignore_snapshot')
  assert.equal(assessStreamTimestamp(now - 20, now, false, now - 10).action, 'ignore_older_update')
})

test('target gaps do not consume a city day, and REST seed only starts forward coverage', () => {
  const watch = history()
  watch.invalidateToken('1')
  assert.equal(watch.seedQuote('1', .92, 60 * minute), true)
  assert.equal(watch.update(new Map([['1', .93]]), 61 * minute), undefined)
  watch.update(new Map([['1', .70]]), 62 * minute)
  assert.equal(crossing(watch, [['1', .92]], 63 * minute, evidence(.65, 1))?.reason, 'history_incomplete')
  assert.equal(watch.consumed, false)
  for (let i = 64; i < 124; i++) watch.update(new Map([['1', .70]]), i * minute)
  assert.equal(crossing(watch, [['1', .92]], 124 * minute)?.reason, 'qualified')
})

test('only transient reads get one retry, with a separate timeout per request', async () => {
  const { readWithRetry } = await import('../weather-entry/execution')
  let attempts = 0, retries = 0
  const read = async (timeout: number) => {
    assert.equal(timeout, 1_750)
    if (++attempts === 1) throw new DOMException('timeout', 'TimeoutError')
    return 'recovered'
  }
  assert.equal(await readWithRetry(read, () => retries++), 'recovered')
  assert.equal(attempts, 2)
  assert.equal(retries, 1)
  await assert.rejects(readWithRetry(async () => { throw new Error('invalid_book_identity') },
    () => retries++), /invalid_book_identity/)
  assert.equal(retries, 1)
  await assert.rejects(readWithRetry(async () => { throw new DOMException('timeout', 'TimeoutError') },
    () => retries++), /timeout/)
  assert.equal(retries, 2)
  const disconnected = Object.assign(new Error('connection reset'), { code: 'ECONNRESET' })
  await assert.rejects(readWithRetry(async () => { throw disconnected }, () => retries++), /connection reset/)
  assert.equal(retries, 3)
  const rateLimited = Object.assign(new Error('gamma_http_error'), { status: 429, retryAfter: '30' })
  await assert.rejects(readWithRetry(async () => { throw rateLimited }, () => retries++), /gamma_http_error/)
  assert.equal(retries, 3)
})

test('expired queued warmups are removed and a stalled active warmup does not block the replacement daemon', async t => {
  const { EventEmitter } = await import('node:events')
  const { PassThrough } = await import('node:stream')
  const childProcess = require('node:child_process') as typeof import('node:child_process')
  const spawned: { child: InstanceType<typeof EventEmitter>; requests: string[] }[] = []
  const killed: number[] = []
  t.mock.method(childProcess, 'spawn', () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() })
    const index = spawned.length
    const requests: string[] = []
    spawned.push({ child, requests })
    child.stdin.on('data', data => {
      const request = JSON.parse(String(data))
      requests.push(request.input.conditionId)
      if (index === 1) {
        // A late close from the old daemon must not reject the new request.
        spawned[0].child.emit('close', 1)
        child.stdout.write(JSON.stringify({ id: request.id, ok: true, response: { warmed: true } }) + '\n')
      }
    })
    return Object.assign(child, { kill: () => { killed.push(index); return true } })
  })
  const { warmPolymarketBuyExecution } = await import('../services/polymarket/fak-order-client')
  const active = warmPolymarketBuyExecution({ conditionId: 'stalled-warm' }, 60)
  const activeTimeout = assert.rejects(active, /warm_execution_timeout/)
  assert.equal(warmPolymarketBuyExecution({ conditionId: 'stalled-warm' }, 60), active)
  const queued = assert.rejects(warmPolymarketBuyExecution({ conditionId: 'expired-in-queue' }, 10), /warm_queue_timeout/)
  const replacement = warmPolymarketBuyExecution({ conditionId: 'replacement-warm' }, 250)
  await queued
  assert.deepEqual(killed, [])
  await activeTimeout
  assert.deepEqual(await replacement, { warmed: true })
  assert.deepEqual(killed, [0])
  assert.deepEqual(spawned.map(daemon => daemon.requests), [['stalled-warm'], ['replacement-warm']])

  await t.test('price increases above trigger are allowed below global cap, but 98 cents is rejected', async subtest => {
    const { handleSignal } = await import('../weather-entry/execution')
    const buckets = market.buckets.map((bucket, index) => ({ ...bucket, signingVersion: 2 as const, conditionId: '0x' + String(index + 1).repeat(64) }))
    const activeMarket = { ...market, day: candidates(new Date()).find(c => c.city.id === market.city.id)!.day, accepting: true, buckets }
    let bookReads = 0
    let testAsk: string | undefined
    let testBid: string | undefined
    subtest.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.startsWith('https://gamma-api.')) return Response.json([{
        slug: market.slug, active: true, markets: buckets.map(bucket => ({
          version: 'v1', conditionId: bucket.conditionId, outcomes: ['Yes', 'No'], clobTokenIds: [bucket.token, bucket.token + '0'],
          active: true, acceptingOrders: true,
        })),
      }])
      assert.match(url, /\/book\?/)
      bookReads++
      return Response.json({
        asset_id: buckets[0].token, timestamp: String(Date.now()),
        asks: [{ price: testAsk ?? (bookReads === 1 ? '.94' : '.95'), size: '10' }],
        bids: [{ price: testBid ?? (bookReads === 1 ? '.90' : '.60'), size: '10' }],
        min_order_size: '5', tick_size: '.01',
      })
    })
    const db = new Database(':memory:')
    try {
      const journal = new OrderJournal(db)
      const reasons: string[] = []
      const watch = new MarketWatch(activeMarket)
      const at = Date.now()
      watch.update(new Map([[buckets[0].token, .70]]), at - 1)
      const first = crossing(watch, [[buckets[0].token, .91]], at)
      assert.equal(first?.reason, 'qualified')
      await handleSignal(first, { journal, maxPrice: .98, maxSpendUsd: 5, maxSpreadCents: 30 },
        cap => { assert.equal(cap, .97); throw new Error('stop before live submission') },
        (event, fields) => { if (event === 'pre_submit') reasons.push(String(fields?.reason)) })
      assert.deepEqual(reasons, ['ready'])
      assert.equal(journal.hasClaim(market.key), false)
      assert.equal(watch.consumed, false)
      watch.update(new Map([[buckets[0].token, .70]]), at + 1)
      assert.equal(crossing(watch, [[buckets[0].token, .96]], at + 2)?.reason, 'qualified')
      reasons.length = 0
      bookReads = 0
      await handleSignal({ market: activeMarket, bucket: buckets[0], ask: .96, at: Date.now(),
        samples: 60, minimum: .65, openingVerified: false, reason: 'qualified' },
      { journal, maxPrice: .98, maxSpendUsd: 5, maxSpreadCents: 30 },
      () => { throw new Error('stop before live submission') },
      (event, fields) => { if (event === 'pre_submit') reasons.push(String(fields?.reason)) })
      assert.equal(bookReads, 1)
      assert.deepEqual(reasons, ['ready'])
      assert.equal(journal.pending().length, 0)
      testAsk = '.98'; bookReads = 0; reasons.length = 0;
      await handleSignal(first, { journal, maxPrice: .98, maxSpendUsd: 5, maxSpreadCents: 30 },
        () => { throw new Error('must not pass price boundary') },
        (event, fields) => { if (event === 'pre_submit') reasons.push(String(fields?.reason)) });
      assert.deepEqual(reasons, ['ask_above_cap']);
      assert.equal(journal.hasClaim(market.key), false);
      for (const [ask, bid, expected] of [
        ['.95','.60','bid_at_or_below_60'],
        ['.95','.61','spread_above_cap'],
        ['.95','.65','ready'],
        ['.95','.80','ready'],
      ]) {
        testAsk=ask; testBid=bid; bookReads=0; reasons.length=0;
        await handleSignal(first, {journal,maxPrice:.98,maxSpendUsd:5,maxSpreadCents:30},
          () => { throw new Error('stop before live submission') },
          (event,fields) => {if(event==='pre_submit') reasons.push(String(fields?.reason))});
        assert.deepEqual(reasons,[expected]);
        assert.equal(journal.hasClaim(market.key),false);
      }
      const signals: string[] = []
      for (let attempt = 0; attempt < 2; attempt++) {
        await handleSignal(first, { journal, maxPrice: .98, maxSpendUsd: 5, maxSpreadCents: 30 },
          () => undefined, event => signals.push(event))
      }
      assert.equal(signals.filter(event => event === 'signal_detected').length, 1)
      assert.equal(journal.signal(activeMarket.key)?.bucket, buckets[0].label)
      assert.equal(journal.hasClaim(activeMarket.key), false)
      assert.equal(journal.pendingGtd().length, 0)
      // City midnight must reject before any network reads or order reservation.
      reasons.length=0; bookReads=0;
      await handleSignal({...first,market:{...activeMarket,day:'2000-01-01'}},
        {journal,maxPrice:.98,maxSpendUsd:5,maxSpreadCents:30},()=>undefined,
        (event,fields)=>{if(event==='pre_submit') reasons.push(String(fields?.reason))});
      assert.deepEqual(reasons,['not_local_today']); assert.equal(bookReads,0);

    } finally { db.close() }
  })
  spawned[1].child.emit('close', 0)
})

test('live progress and crossing use the supplied historical window, not the live ask history', () => {
  const watch = history()
  const [candidate, other] = watch.progress(60 * minute, diagnosticHistory)
  assert.deepEqual([candidate.samples, candidate.minimum, candidate.reason], [60, .65, 'awaiting_cross'])
  assert.equal(other.reason, 'below_floor')
  watch.invalidateToken('2', 'stale')
  assert.equal(watch.progress(60 * minute, diagnosticHistory)[1].gapReason, 'stale')
  assert.equal(watch.progress(60 * minute, diagnosticHistory)[0].samples, 60)
  const signal = crossing(watch, [['1', .90]], 60 * minute)
  assert.equal(signal?.samples, candidate.samples)
  assert.equal(signal?.minimum, candidate.minimum)
})

test('prices-history checks the original as-of sixty minutes and rejects unavailable or conflicting data', () => {
  const end = 1793776658
  const points = Array.from({ length: 60 }, (_, i) => ({ t: end - (60 - i) * 60, p: i === 20 ? .86 : .90 }))
  const payload = { history: [...points, { t: end, p: .01 }, { t: end + 60, p: .01 }].reverse() }
  const parsed = parsePriceHistory(payload)
  const full = historicalWindow(parsed, end * 1000, end * 1000 + 500)
  assert.equal(full.samples, 60)
  assert.equal(full.minimum, .86)
  const missing = historicalWindow(parsed.filter(point => point.t > end - 3600), end * 1000, end * 1000 + 500)
  assert.equal(missing.samples, 59)
  assert.equal(historicalWindow(parsed.filter(point => point.t < end - 7 * 60), end * 1000, end * 1000).samples, 58)
  assert.throws(() => parsePriceHistory({ history: [points[0], { ...points[0], p: .5 }] }), /conflicting_price_history/)
})

test('floor diagnostics preserve low sample times, the carried source price and the first recovery after the last low', async () => {
  const { handleSignal } = await import('../weather-entry/execution')
  const end = 1793776658
  const points = Array.from({ length: 60 }, (_, i) => ({
    t: end - (60 - i) * 60 - (i === 20 ? 5 : 0),
    p: i === 10 ? .60 : i === 20 ? .64 : i === 22 ? .65 : .90,
  })).filter((_, i) => i !== 21)
  points.push({ t: end, p: .01 })
  const at = end * 1000
  const window = historicalWindow(points, at, at + 500, .65)
  const lastLowAt = at - 40 * minute
  const expected = {
    below: [
      { sampleAt: at - 50 * minute, sourceAt: at - 50 * minute, price: .60 },
      { sampleAt: lastLowAt, sourceAt: lastLowAt - 5_000, price: .64 },
      { sampleAt: lastLowAt + minute, sourceAt: lastLowAt - 5_000, price: .64 },
    ],
    recovered: { sampleAt: lastLowAt + 2 * minute, sourceAt: lastLowAt + 2 * minute, price: .65 },
  }
  assert.equal(window.samples, 60)
  assert.deepEqual(window.floorEvidence, expected)
  const watch = new MarketWatch(market)
  watch.update(new Map([['1', .89]]), at - 10)
  const signal = crossing(watch, [['1', .95]], at, window)
  assert.equal(signal?.reason, 'history_below_floor')
  // The dashboard must expose the latest low source quote even without a new crossing decision.
  const progress = watch.progress(at, () => window)
  assert.deepEqual(progress.find(p => p.label === signal?.bucket?.label)?.latestBelowFloor,
    { sampleAt: lastLowAt + minute, sourceAt: lastLowAt - 5_000, price: .64 })
  const db = new Database(':memory:')
  try {
    const fields: Record<string, unknown>[] = []
    await handleSignal(signal, { journal: new OrderJournal(db), maxPrice: .98, maxSpendUsd: 5, maxSpreadCents: 30 },
      () => { throw new Error('rejected history must stop before the order guard') },
      (event, payload) => { if (event === 'first_touch' && payload) fields.push(payload) })
    assert.equal(fields[0]?.historyAt, at)
    assert.equal(fields[0]?.historyWindowStartAt, at - 60 * minute)
    assert.deepEqual(fields[0]?.historyFloorEvidence, expected)
  } finally { db.close() }
})

test('one live low-to-high crossing can qualify with API history after startup', () => {
  const watch = new MarketWatch({ ...market, accepting: true })
  watch.update(new Map([['1', .89]]), 59 * minute)
  assert.equal(crossing(watch, [['1', .92]], 60 * minute)?.reason, 'qualified')
})

test('history prefetch shares a single request per token and expires cached coverage', async context => {
  const { PriceHistoryCache } = await import('../weather-entry/price-history')
  const now = Date.now()
  const end = Math.floor(now / 1000)
  let requests = 0
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    requests++
    const endpoint = new URL(url)
    assert.equal(endpoint.origin + endpoint.pathname, 'https://data-api.polymarket.com/v2/prices-history')
    assert.equal(endpoint.searchParams.get('token_id'), '123')
    assert.equal(endpoint.searchParams.get('bucket_seconds'), '60')
    assert.equal(Number(endpoint.searchParams.get('end')) - Number(endpoint.searchParams.get('start')), 3962)
    return Response.json({
      data: Array.from({ length: 61 }, (_, i) => ({ timestamp: end - (61 - i) * 60, price: .86, resolution_seconds: 60 })),
      pagination: { next_cursor: null },
    })
  })
  const cache = new PriceHistoryCache()
  await Promise.all([cache.refresh('123'), cache.refresh('123')])
  assert.equal(requests, 1)
  assert.equal(cache.window('123', end * 1000).samples, 60)
  assert.equal(cache.window('123', end * 1000, now + 125_000).samples, 0)
  cache.prune(new Map())
  assert.equal(cache.window('123', end * 1000).samples, 0)
})

test('Data API history follows cursors and does not turn bucket starts or settlement into known prices', async context => {
  const { fetchDataApiPriceHistory, historicalWindow } = await import('../weather-entry/price-history')
  const end = 12_000
  const signal = new AbortController().signal
  const request = context.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
    const url = new URL(input)
    assert.equal(url.origin + url.pathname, 'https://data-api.polymarket.com/v2/prices-history')
    assert.equal(url.searchParams.get('token_id'), '123')
    assert.equal(url.searchParams.get('start'), String(end - 3962))
    assert.equal(url.searchParams.get('end'), String(end))
    assert.equal(url.searchParams.get('bucket_seconds'), '60')
    assert.equal(options.signal, signal)
    const cursor = url.searchParams.get('cursor')
    if (cursor === null) return Response.json({
      data: [{ timestamp: end - 3660, price: .66, resolution_seconds: 60 }],
      pagination: { next_cursor: 'page2' },
    })
    assert.equal(cursor, 'page2')
    return Response.json({
      data: [{ timestamp: end - 3600, price: .64, resolution_seconds: 60 },
        { timestamp: end - 1, price: 0, resolution_seconds: 0 }],
      pagination: { next_cursor: null },
    })
  })
  const history = await fetchDataApiPriceHistory('123', end, signal)
  assert.equal(request.mock.callCount(), 2)
  assert.deepEqual(history, {
    points: [{ t: end - 3601, p: .66 }, { t: end - 3541, p: .64 }],
    exactPoints: [{ t: end - 1, p: 0 }],
  })
  assert.deepEqual(historicalWindow(history.points, end * 1000, end * 1000, .65).floorEvidence?.below[0],
    { sampleAt: (end - 3540) * 1000, sourceAt: (end - 3541) * 1000, price: .64 })
})

test('Data API history rejects coarse buckets, bad prices, and a repeated cursor', async context => {
  const { fetchDataApiPriceHistory } = await import('../weather-entry/price-history')
  let data: unknown[] = [{ timestamp: 9000, price: .9, resolution_seconds: 300 }]
  let cursor: string | null = null
  context.mock.method(globalThis, 'fetch', async () => Response.json({ data, pagination: { next_cursor: cursor } }))
  await assert.rejects(fetchDataApiPriceHistory('123', 12_000), /invalid_price_history/)
  data = [{ timestamp: 9000, price: '0.9', resolution_seconds: 60 }]
  await assert.rejects(fetchDataApiPriceHistory('123', 12_000), /invalid_price_history/)
  data = []
  cursor = 'repeat'
  await assert.rejects(fetchDataApiPriceHistory('123', 12_000), /invalid_price_history/)
  context.mock.method(globalThis, 'fetch', async () => Response.json({ data: [], pagination: { has_more: true, next_cursor: null } }))
  await assert.rejects(fetchDataApiPriceHistory('123', 12_000), /invalid_price_history/)
})

test('diagnostic candidate retains the last nearby ask across gaps without restoring a trading quote', async () => {
  const { displayCandidate } = await import('../weather-entry/display-candidate')
  const watch = new MarketWatch({ ...market, city: { ...market.city, threshold: .92 } })
  watch.update(new Map([['1', .90], ['2', .001]]), minute)
  const before = displayCandidate(watch.progress(minute, diagnosticHistory), .92, minute)
  assert.equal(before?.label, '18°C')
  watch.invalidateToken('1', 'stale')
  const after = displayCandidate(watch.progress(2 * minute, diagnosticHistory), .92, 2 * minute)
  assert.equal(after?.label, '18°C')
  assert.equal(after?.ask, null)
  assert.equal(after?.lastSeenAsk, .90)
  assert.equal(watch.currentAsk('1', 2 * minute), null)
  assert.equal(displayCandidate(watch.progress(12 * minute, diagnosticHistory), .92, 12 * minute), null)
  watch.update(new Map([['1', .93]]), 13 * minute)
  assert.equal(displayCandidate(watch.progress(13 * minute, diagnosticHistory), .92, 13 * minute)?.reason, 'above_threshold')
})

test('watch lights distinguish current opportunities, blocked or uncertain states, and ended city days', async () => {
  const { marketWatchLight } = await import('../weather-entry/display-candidate')
  const status: WorkerStatus = { runId: 'test', phase: 'running', connected: true, lastMessageAt: 0, lastDiscoveryAt: 0,
    subscribedAssets: 11, inFlight: 0, maxPrice: .98, markets: [] }
  const closest = { label: '18°C', ask: .86, samples: 60, minimum: .65, lastQuoteAt: 0, gapCount: 0, reason: 'awaiting_cross' as const }
  const watched: WatchedCityDay = { key: market.key, cityId: 49, day: market.day, slug: market.slug, threshold: .90,
    accepting: true, openingVerified: true, outcome: null, bucketCount: 11, quotedCount: 11,
    leadingBucket: closest.label, leadingAsk: closest.ask, closest }
  assert.deepEqual(marketWatchLight(watched, status, false), { color: 'yellow', label: '卖一未达门槛' })
  assert.equal(marketWatchLight({ ...watched, closest: null }, status, false).color, 'gray')
  const above = { ...closest, reason: 'above_threshold' as const, ask: .93 }
  assert.equal(marketWatchLight({ ...watched, closest: above }, status, false).color, 'yellow')
  const check = (bid: number, age = 0) => marketWatchLight({ ...watched, closest: {
    ...above, historyFetchedAt: Date.now(), bookCheck: { bid, ask: .93, fetchedAt: Date.now() - age },
  } }, { ...status, maxSpreadCents: 30 }, false)
  assert.equal(check(.8).color, 'green')
  assert.equal(check(.6).label, '等待买一恢复')
  assert.equal(check(.61).label, '价差不合格')
  assert.equal(check(.8, 31000).color, 'yellow')
  assert.equal(marketWatchLight({ ...watched, closest: { ...closest, minimum: .64 } }, status, false).color, 'yellow')
  assert.equal(marketWatchLight({ ...watched, closest: { ...closest, ask: null } }, status, false).color, 'yellow')
  assert.equal(marketWatchLight(watched, status, true).color, 'yellow')
  assert.equal(marketWatchLight({ ...watched, consumed: true }, status, false).color, 'red')
  assert.deepEqual(marketWatchLight({ ...watched, consumed: true,
    decision: { event: 'order_reconciled', reason: 'pending', at: '', bucket: closest.label } }, status, false),
  { color: 'yellow', label: '成交待核对' })
})

test('history recovery needs a recent below-to-above pair and rejects an isolated high', async () => {
  const { recentHistoricalCross } = await import('../weather-entry/price-history')
  const end = 1793776658
  const prices = [{ t: end - 120, p: .90 }, { t: end - 60, p: .93 }, { t: end, p: .95 }]
  assert.deepEqual(recentHistoricalCross(prices, .92, end * 1000), { at: (end - 60) * 1000, previousPrice: .90, price: .93 })
  assert.equal(recentHistoricalCross(prices.slice(1), .92, end * 1000), null)
  assert.equal(recentHistoricalCross(prices, .92, (end + 241) * 1000), null)
  assert.equal(recentHistoricalCross(prices, .92, end * 1000, (end - 120) * 1000), null)
  assert.ok(recentHistoricalCross(prices, .92, end * 1000, (end - 121) * 1000))
  assert.equal(recentHistoricalCross([...prices, { t: end + 1, p: .90 }], .92, (end + 1) * 1000), null)
})

test('recovery distinguishes a confirmed amount rejection from claimed or previously evaluated city days', () => {
  const db = new Database(':memory:')
  try {
    const journal = new OrderJournal(db)
    journal.recordEvent(new Date().toISOString(), 'old', 'first_touch',
      { cityDay: market.key, reason: 'history_below_floor' })
    assert.equal(journal.hasFinalSignal(market.key), false)
    const ambiguousAt = new Date().toISOString()
    journal.recordEvent(ambiguousAt, 'old', 'first_touch', { cityDay: market.key, reason: 'ambiguous_first_touch' })
    assert.equal(journal.hasFinalSignal(market.key), false)
    assert.equal(journal.lastAmbiguousCrossAt(market.key), Date.parse(ambiguousAt))
    journal.recordEvent(new Date().toISOString(), 'old', 'first_touch',
      { cityDay: market.key, reason: 'qualified' })
    journal.recordEvent(new Date().toISOString(), 'old', 'pre_submit',
      { cityDay: market.key, token: '1', reason: 'budget_below_minimum_size', maxSpendUsd: 4, minimumNotionalAtCapUsd: 4.6 })
    assert.equal(journal.hasFinalSignal(market.key), true)
    assert.equal(journal.canRecover(market.key), true)
    assert.ok(journal.findBudgetBlockedSignal(market.key, '1', 5))
    assert.equal(journal.findBudgetBlockedSignal(market.key, '2', 5), undefined)
    assert.equal(journal.findBudgetBlockedSignal(market.key, '1', 4.5), undefined)
    journal.recordEvent(new Date().toISOString(), 'new', 'recovery_evaluated', { cityDay: market.key })
    assert.equal(journal.canRecover(market.key), false)
    const key = '3:2026-10-19'
    assert.equal(journal.claim(key, 'other', '2', 5), 'claimed')
    journal.update(key, 'unknown', null, {})
    assert.equal(journal.canRecover(key), false)
  } finally { db.close() }
})

test('legacy book and cumulative budget rejections can be recovered once without reopening an order claim', () => {
  const db = new Database(':memory:')
  try {
    const journal = new OrderJournal(db)
    const now = new Date().toISOString()
    const fields = { cityDay: market.key, token: '1' }
    journal.recordEvent(now, 'old', 'recovery_evaluated', fields)
    assert.equal(journal.canRecover(market.key), false)
    journal.recordEvent(now, 'old', 'execution_skipped', { ...fields, reason: 'book_stale_after_warm' })
    assert.ok(journal.findLegacyBlockedSignal(market.key, '1'))
    assert.equal(journal.findLegacyBlockedSignal(market.key, '2'), undefined)
    assert.equal(journal.canRecover(market.key), true)
    journal.recordEvent(now, 'intermediate', 'recovery_evaluated', fields)
    journal.recordEvent(now, 'intermediate', 'pre_submit', {
      ...fields, reason: 'book_timestamp_stale', bookAgeMs: 63_710, bookRefreshes: 1,
    })
    assert.equal(journal.canRecover(market.key), true)
    journal.recordEvent(now, 'new', 'recovery_evaluated', fields)
    assert.equal(journal.canRecover(market.key), false)
    journal.recordEvent(now, 'new', 'pre_submit', { ...fields, reason: 'invalid_book_timestamp', bookAgeMs: -1_200 })
    assert.equal(journal.canRecover(market.key), false)
    const blockedAt = new Date(Date.parse(now) + 1000).toISOString()
    journal.recordEvent(blockedAt, 'new', 'order_claim', { ...fields, reason: 'pilot_budget_exhausted' })
    assert.deepEqual(journal.findLegacyBlockedSignal(market.key, '1'), { at: blockedAt })
    assert.equal(journal.canRecover(market.key), true)
    journal.recordEvent(blockedAt, 'current', 'recovery_evaluated', fields)
    assert.equal(journal.canRecover(market.key), false)
    journal.claim(market.key, 'sig', '1', 5)
    assert.equal(journal.canRecover(market.key), false)
  } finally { db.close() }
})

test('a recent retryable pre-submit skip allows one recovery but an existing claim or unknown submit blocks it', () => {
  const db = new Database(':memory:')
  try {
    const journal = new OrderJournal(db)
    const now = Date.parse('2026-10-19T10:00:00Z')
    const at = new Date(now).toISOString()
    const fields = { cityDay: market.key, token: '1', conditionId: '1', comparisonMaxPrice: .95, retryablePreSubmit: true }
    journal.recordEvent(at, 'first', 'recovery_evaluated', { cityDay: market.key, token: '1' })
    journal.recordEvent(at, 'first', 'execution_skipped', fields)
    assert.deepEqual(journal.findPreSubmitRetry(market.key, now + minute), { at, token: '1', conditionId: '1', cap: .95, notBefore: null, historyAt: null })
    assert.equal(journal.canRecover(market.key, now + minute), true)
    assert.equal(journal.findPreSubmitRetry(market.key, now + 5 * minute + 1), undefined)
    journal.recordEvent(at, 'second', 'recovery_evaluated', { cityDay: market.key, token: '1', reason: 'pre_submit_retry' })
    assert.equal(journal.findPreSubmitRetry(market.key, now + minute), undefined)
    assert.equal(journal.canRecover(market.key, now + minute), false)
    journal.recordEvent(at, 'second', 'order_result_unknown', fields)
    assert.equal(journal.findPreSubmitRetry(market.key, now + minute), undefined)
    journal.recordEvent(at, 'third', 'execution_skipped', fields)
    assert.equal(journal.claim(market.key, 'sig', '1', 5), 'claimed')
    assert.equal(journal.findPreSubmitRetry(market.key, now + minute), undefined)
  } finally { db.close() }
})

 test('retired trigger-price rejection recovers after restart but never after a claim', () => {
 const db = new Database(':memory:');
 try {
 const j = new OrderJournal(db); const key = market.key;
 j.recordEvent(new Date().toISOString(), 'old', 'pre_submit', { cityDay:key, token:'1', reason:'ask_above_cap', comparisonMaxPrice:.91, globalMaxPrice:.98 });
 assert.ok(j.findLegacyBlockedSignal(key,'1')); assert.equal(j.canRecover(key),true);
 j.claim(key,'sig','1',5); assert.equal(j.canRecover(key),false);
 } finally { db.close(); }
 });

test('price cap wait survives repeated recovery, restart and deleted logs, but never an order claim', () => {
  const db = new Database(':memory:')
  try {
    let j = new OrderJournal(db)
    const f = { cityDay: market.key, token: '1', conditionId: '1' }
    const at = '2026-11-15T05:37:31Z'
    j.recordEvent(at, 'old', 'recovery_evaluated', f)
    j.recordEvent(at, 'old', 'pre_submit', {...f, reason:'ask_above_cap', bestAsk:.99, comparisonMaxPrice:.98})
    assert.equal(j.canRecover(market.key), true)
    j.recordEvent(at, 'retry', 'recovery_evaluated', f)
    assert.equal(j.canRecover(market.key), true)
    db.prepare('DELETE FROM weather_entry_events').run()
    j = new OrderJournal(db)
    assert.deepEqual(j.findPriceWait(market.key,'1'), {at,token:'1',conditionId:'1'})
    assert.equal(j.findPriceWait(market.key,'2'), undefined)
    j.claim(market.key,'sig','1',5)
    assert.equal(j.canRecover(market.key), false)
    assert.equal(j.findPriceWait(market.key), undefined)
  } finally { db.close() }
})

test('old global cap rejection is imported at startup', () => {
 const db = new Database(':memory:')
 try {
 new OrderJournal(db)
 db.prepare('INSERT INTO weather_entry_events (at,run_id,event,city_key,fields) VALUES (?,?,?,?,?)').run(
 '2026-11-15T05:37:31Z','old','pre_submit',market.key,JSON.stringify({token:'1',conditionId:'1',reason:'ask_above_cap'}))
 assert.ok(new OrderJournal(db).findPriceWait(market.key,'1'))
 } finally {db.close()}
})
