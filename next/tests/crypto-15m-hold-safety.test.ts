import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type WebSocket from 'ws'
import { CryptoFifteenMinuteThresholdService as Service } from '../services/crypto-15m/crypto-15m-threshold-service'
import { CryptoFifteenMinuteSingleEntryHoldEngine as Engine } from '../services/crypto-15m/threshold-engine'
import { CryptoFifteenMinuteReversalController as Controller } from '../services/crypto-15m/reversal-position-controller'
import { cryptoFifteenMinuteThresholdRepository as repo } from '../database/repositories/crypto-15m-threshold-repository'
import { strategyRuntimeControlRepository as controls } from '../database/repositories/strategy-runtime-control-repository'

const config = { asset: 'BTC' as const, strategyKey: 'crypto_15m_btc_13m_67c_single_entry_hold_v2', strategyMode: 'single_entry_hold' as const, bidirectionalStartMinute: 13, targetPrice: .67, buyMaxPrice: .72, realOrdersEnabled: true }
function fixture(conditionId = 'isolated') {
  const market = { asset: 'BTC' as const, eventSlug: 'synthetic', conditionId, upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900000 }
  const engine = new Engine(market, { startMinute: 13, targetPrice: .67, maxSnapshotQuoteAgeMs: 5000 })
  engine.updateAsk('UP', .66, 780000); engine.updateAsk('DOWN', .34, 780000); engine.advance(780000)
  const events: string[] = []
  const reversal = new Controller({ market, requireConfirmedTrades: true, sellSlippage: .2, getBestBid: () => .5,
    submitSell: async () => assert.fail('hold must not sell'), onEvent: event => { events.push(event.type) } })
  const session = { engine, reversal, lastEntry: null as unknown, lastError: null, executionReady: true, pendingEntries: [], processingEntries: false, refreshedCheckpointAtMs: new Set<number>(), bestBids: { UP: .5, DOWN: .5 } }
  return { engine, session, events }
}
function cross(f: ReturnType<typeof fixture>) {
  f.engine.updateAsk('UP', .67, 780100)
  const entry = f.engine.advance(780100)[0]!
  f.session.lastEntry = entry
  return entry
}
class FakeSocket extends EventEmitter {
  readyState = 0
  sent: string[] = []
  send(data: string) { this.sent.push(data) }
  open() { this.readyState = 1; this.emit('open') }
  close() { this.readyState = 3; this.emit('close') }
  terminate() { this.close() }
}
const trade = (status: string, id = 'trade') => JSON.stringify({ event_type: 'trade', market: 'isolated', asset_id: 'up', id, status, size: '1', price: '.67', side: 'BUY', taker_order_id: 'known' })

test('hold User WS retains old-window sessions, accepts only final taker fills and fails closed on disconnect', async t => {
  const sockets: FakeSocket[] = []
  let now = 780100
  const f = fixture(); cross(f)
  const service: any = new Service(config, { now: () => now, onStatus: () => {},
    createWebSocket: () => { const socket = new FakeSocket(); sockets.push(socket); return socket as unknown as WebSocket } })
  service.stopped = false; service.session = f.session
  service.holdSessions.set('isolated', f.session)
  service.userWsCredentials = { apiKey: 'synthetic', secret: 'synthetic', passphrase: 'synthetic' }
  t.after(() => service.stop())
  service.connectUserFeed(); sockets[0].open()
  assert.equal(service.isUserFeedHealthy(), false)
  sockets[0].emit('message', Buffer.from('PONG'))
  assert.equal(service.isUserFeedHealthy(), true)
  f.session.reversal.registerBuyOrder('known', 'up')
  for (const status of ['MATCHED', 'MINED', 'RETRYING', 'FAILED']) sockets[0].emit('message', Buffer.from(trade(status)))
  assert.equal(f.session.reversal.snapshot()[0].confirmedShares, 0)
  service.session = null // next window starts; retained session remains subscribed
  sockets[0].emit('message', Buffer.from(trade('CONFIRMED', 'confirmed')))
  sockets[0].emit('message', Buffer.from(trade('CONFIRMED', 'confirmed')))
  assert.equal(f.session.reversal.snapshot()[0].confirmedShares, 1)
  assert.deepEqual(f.events, ['buy_fill_confirmed'])
  sockets[0].close()
  assert.equal(service.isUserFeedHealthy(), false)
  assert.equal(service.getStatuses()[0].reconciliationRequired, true)
  clearTimeout(service.userReconnectTimer)
  service.connectUserFeed(); sockets[1].open()
  assert.ok(sockets[1].sent.some(raw => raw.includes('isolated')))
  sockets[0].emit('message', Buffer.from(trade('CONFIRMED', 'obsolete-socket')))
  assert.equal(f.session.reversal.snapshot()[0].confirmedShares, 1)
  sockets[1].emit('message', Buffer.from('PONG'))
  now += 31000
  assert.equal(service.isUserFeedHealthy(), false)
  now -= 31000
  sockets[1].emit('message', Buffer.from('{"error":"invalid authentication"}'))
  assert.equal(service.isUserFeedHealthy(), false)
})

test('hold expiry, cold execution, unhealthy User WS and startup suppression never submit', async t => {
  for (const scenario of ['expired', 'cold', 'disconnected', 'startup']) await t.test(scenario, async t => {
    const f = fixture(); const entry = cross(f)
    f.session.executionReady = scenario !== 'cold'
    t.mock.method(repo, 'claimSingleEntryHoldAttempt', () => ({ claimed: true }))
    t.mock.method(repo, 'markAttemptUncertain', () => true)
    t.mock.method(repo, 'sealSingleEntryHoldMarket', () => ({ sealed: true }))
    t.mock.method(controls, 'recordSuppression', () => true)
    const service: any = new Service(config, { now: () => scenario === 'expired' ? 900000 : 780100,
      isUserFeedHealthy: () => scenario !== 'disconnected', isTradingAllowed: async () => true, onStatus: () => {},
      submitOrder: async () => assert.fail('must not submit') })
    if (scenario === 'startup') service.startupSuppressedWindow = 0
    await service.handleEntry(f.session, entry)
    assert.ok(['control_suppressed', 'order_rejected'].includes(f.engine.currentStatus))
  })
})

test('retry rechecks the in-memory gate after retry audit', async t => {
  const f = fixture(); const entry = cross(f)
  let running = true; let submissions = 0
  t.mock.method(repo, 'claimSingleEntryHoldAttempt', () => ({ claimed: true }))
  t.mock.method(repo, 'recordAttemptRetry', () => { running = false; return true })
  t.mock.method(repo, 'markAttemptUncertain', () => true)
  const service: any = new Service({ ...config, retryOnRejectedEnabled: true, retryMaxPrice: .72 }, {
    now: () => 780100, isStrategyRunning: () => running, isUserFeedHealthy: () => true, isTradingAllowed: async () => true, onStatus: () => {},
    fetchImpl: async () => new Response('{"asks":[{"price":".68"}]}'),
    submitOrder: async () => { submissions++; throw Object.assign(new Error('no orders found to match with FAK order.'), { status: 400 }) },
  })
  await service.handleEntry(f.session, entry)
  assert.equal(submissions, 1)
})

test('failed suppression is retried in background and blocks later entries meanwhile', async t => {
  const f = fixture(); const entry = cross(f)
  let fail = true
  t.mock.method(repo, 'sealSingleEntryHoldMarket', () => { if (fail) throw new Error('synthetic busy'); return { sealed: true } })
  t.mock.method(controls, 'recordSuppression', () => true)
  t.mock.method(console, 'error', () => {})
  const service: any = new Service(config, { now: () => 900001, isUserFeedHealthy: () => true, isTradingAllowed: async () => true, onStatus: () => {}, submitOrder: async () => assert.fail('must not submit') })
  service.suppressEntry(f.session, entry, 'paused')
  assert.equal(service.pendingHoldSeals.size, 1)
  const later = fixture('later'); const laterEntry = cross(later)
  await service.handleEntry(later.session, laterEntry)
  assert.equal(later.engine.currentStatus, 'control_suppressed')
  fail = false; service.stopped = false
  await service.pulse()
  service.stop()
  assert.equal(service.pendingHoldSeals.size, 0)
})

test('stale and out-of-order quotes cannot arm or trigger a hold entry', () => {
  const f = fixture()
  f.engine.updateAsk('UP', .67, 786000)
  assert.deepEqual(f.engine.advance(786000), [])
  f.engine.updateAsk('UP', .60, 780100)
  assert.equal(f.engine.getQuote('UP').updatedAtMs, 786000)
  f.engine.updateAsk('UP', .60, 787000); f.engine.advance(787000)
  f.engine.updateAsk('UP', .67, 787100)
  assert.deepEqual(f.engine.advance(899000), [])
})

test('coalesced simultaneous crossings do not invent a direction; delayed REST cannot overwrite WS', async () => {
  const f = fixture()
  let complete!: (response: Response) => void
  const response = new Promise<Response>(resolve => { complete = resolve })
  let now = 780100
  const service: any = new Service({ ...config, realOrdersEnabled: false }, { now: () => now, onStatus: () => {}, fetchImpl: async () => response })
  service.session = f.session
  const hydration = service.hydrateBook(f.session, 'UP', 'up')
  now = 780200
  service.handleWsMessage(JSON.stringify({ event_type: 'price_change', timestamp: now, price_changes: [{ asset_id: 'up', best_ask: '.67' }, { asset_id: 'down', best_ask: '.67' }] }))
  assert.equal(f.session.lastEntry, null)
  complete(new Response('{"asks":[{"price":".40"}]}')); await hydration
  assert.equal(f.engine.getQuote('UP').ask, .67)
  assert.equal(f.engine.getQuote('UP').updatedAtMs, now)
})

test('hold preparation fails closed until execution warm-up succeeds', async t => {
  let fail = true; let sockets = 0
  const f = fixture()
  const service: any = new Service(config, {
    now: () => 600000, onStatus: () => {}, warmExecution: async () => { if (fail) throw new Error('synthetic warm failure') },
    createWebSocket: () => { sockets++; return new FakeSocket() as unknown as WebSocket },
  })
  service.stopped = false
  service.userWsCredentials = { apiKey: 'test', secret: 'test', passphrase: 'test' }
  t.mock.method(console, 'error', () => {})
  t.mock.method(service, 'discoverMarket', async () => f.engine.market)
  t.mock.method(service, 'hydrateBooks', async () => {})
  t.after(() => service.stop())
  await service.prepareCurrentWindow(0)
  assert.equal(service.session, null)
  assert.equal(sockets, 0)
  fail = false
  await service.prepareCurrentWindow(0)
  assert.equal(service.session.executionReady, true)
  assert.equal(sockets, 2)
})

test('starting after the hold signal window begins consumes that window without reconstructing missed crossings', async t => {
  const service: any = new Service(config, { now: () => 780100, onStatus: () => {} })
  service.userWsCredentials = { apiKey: 'test', secret: 'test', passphrase: 'test' }
  t.mock.method(service, 'pulse', async () => {})
  await service.startAfterReady()
  service.stop()
  assert.equal(service.startupSuppressedWindow, 0)
})

test('final fill audit failures retain evidence and retry outside the fill callback', async t => {
  const f = fixture()
  let fail = true; let saved = 0
  const service: any = new Service(config, {
    now: () => 600000, onStatus: () => {}, isTradingAllowed: async () => true,
    warmExecution: async () => {}, createWebSocket: () => new FakeSocket() as unknown as WebSocket,
  })
  t.after(() => service.stop())
  t.mock.method(service, 'discoverMarket', async () => f.engine.market)
  t.mock.method(service, 'hydrateBooks', async () => {})
  t.mock.method(repo, 'recordReversalEvent', (input: { eventType: string }) => {
    assert.equal(input.eventType, 'buy_fill_confirmed')
    if (fail) throw new Error('synthetic busy')
    saved++; return true
  })
  service.stopped = false; service.activeWindowStartMs = 0
  service.userWsCredentials = { apiKey: 'test', secret: 'test', passphrase: 'test' }
  await service.prepareCurrentWindow(0)
  const controller = service.session.reversal as Controller
  controller.registerBuyOrder('known', 'up')
  controller.ingestTrade({ status: 'CONFIRMED', tradeId: 'final', orderIds: ['known'], tokenId: 'up', side: 'BUY', shares: 1, price: .67 })
  assert.equal(service.pendingHoldEvents.size, 1)
  assert.equal(controller.snapshot()[0].confirmedShares, 1)
  fail = false
  await service.pulse()
  assert.equal(service.pendingHoldEvents.size, 0)
  assert.equal(saved, 1)
})
