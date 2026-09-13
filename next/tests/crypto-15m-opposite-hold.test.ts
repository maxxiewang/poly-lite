import assert from 'node:assert/strict'
import test from 'node:test'
import { oppositeHoldConfig, OPPOSITE_HOLD_KEYS } from '../services/crypto-15m/opposite-hold-strategy'
import { CryptoFifteenMinuteThresholdService as Service } from '../services/crypto-15m/crypto-15m-threshold-service'
import { CryptoFifteenMinuteSingleEntryHoldEngine as Engine } from '../services/crypto-15m/threshold-engine'
import { cryptoFifteenMinuteThresholdRepository as repo } from '../database/repositories/crypto-15m-threshold-repository'
import { strategyRuntimeControlRepository as controls } from '../database/repositories/strategy-runtime-control-repository'
import { CRYPTO_STRATEGY_CATALOG, strategyDefinition, strategyControlWriteAllowed, RETIRED_HOLD_KEYS } from '../services/strategy-control/strategy-catalog'
import { retirePreviousHold } from '../services/crypto-15m/retire-previous-hold'
import { holdEntryEvidence } from '../services/crypto-strategies/hold-entry-evidence'
import { settlePositionLots } from '../services/crypto-strategies/position-performance'
import { entrySignalEvidence } from '../services/crypto-strategies/entry-signal-evidence'

for (const asset of ['BTC', 'ETH'] as const) {
  for (const signalSide of ['UP', 'DOWN'] as const) {
    test(`${asset}: first ${signalSide} crossing buys the opposite token at its own cap, retains fills and never sells`, async t => {
      const config = oppositeHoldConfig(asset, true, {})
      const start = config.bidirectionalStartMinute! * 60000
      const threshold = config.targetPrice!
      const cap = asset === 'BTC' ? .38 : .37
      const buySide = signalSide === 'UP' ? 'DOWN' : 'UP'
      const buyToken = buySide.toLowerCase()
      const market = { asset, eventSlug: 'synthetic-opposite', conditionId: 'synthetic-market', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900000 }
      let now = start
      const submitted: any[] = []; const claims: any[] = []; const fillAudit: any[] = []
      const locks = new Set<string>()
      t.mock.method(repo, 'claimSingleEntryHoldAttempt', (input: Parameters<typeof repo.claimSingleEntryHoldAttempt>[0]) => {
        claims.push(input)
        const key = `${input.strategyKey}:${input.conditionId}`
        if (locks.has(key)) return { claimed: false }
        locks.add(key); return { claimed: true }
      })
      t.mock.method(repo, 'markAttemptSubmitted', () => true)
      t.mock.method(repo, 'recordReversalEvent', (event: Parameters<typeof repo.recordReversalEvent>[0]) => { fillAudit.push(event); return true })
      const create = async () => {
        const service: any = new Service(config, {
          now: () => now, onStatus: () => {}, isStrategyRunning: () => true, isUserFeedHealthy: () => true,
          isTradingAllowed: async () => true, warmExecution: async () => {},
          fetchImpl: async () => assert.fail('no signal-time REST fetch'),
          submitOrder: async (input, guard) => { guard?.beforeSubmit(); submitted.push(input); return { orderId: 'accepted-opposite' } },
          submitSell: async () => assert.fail('opposite hold must not reverse SELL'),
        })
        t.mock.method(service, 'discoverMarket', async () => market)
        t.mock.method(service, 'hydrateBooks', async () => {})
        await service.prepareCurrentWindow(0)
        return service
      }
      const service = await create()
      const session = service.session
      const engine = session.engine as Engine
      engine.updateAsk(signalSide, threshold - .01, now)
      // Deliberately not the complement of the signal ask: spreads are real.
      engine.updateAsk(buySide, cap + .02, now)
      assert.deepEqual(engine.advance(now), [])
      now += 100
      engine.updateAsk(signalSide, threshold, now)
      const entry = engine.advance(now)[0]!
      assert.equal(entry.outcome, buySide)
      assert.equal(entry.tokenId, buyToken)
      assert.equal(entry.signalOutcome, signalSide)
      assert.equal(entry.signalObservedAsk, threshold)
      assert.equal(entry.executionObservedAsk, cap + .02)
      await service.handleEntry(session, entry)
      assert.deepEqual(submitted, [{ tokenId: buyToken, amount: 1.1, maxSpend: 1.1, maxPrice: cap }])
      assert.equal(claims[0].strategyKey, OPPOSITE_HOLD_KEYS[asset])
      assert.equal(claims[0].maxPrice, threshold)
      assert.equal(claims[0].executionMaxPrice, cap)
      assert.equal(claims[0].entry.signalOutcome, signalSide)
      assert.equal(claims[0].outcome, buySide)
      engine.updateAsk(buySide, threshold, ++now)
      assert.deepEqual(engine.advance(now), [])

      service.handleUserWsMessage(session, JSON.stringify({ event_type: 'trade', market: market.conditionId,
        asset_id: buyToken, taker_order_id: 'accepted-opposite', id: 'confirmed-fill', side: 'BUY', status: 'CONFIRMED', size: '2', price: String(cap) }))
      assert.equal(session.reversal.snapshot().find((position: any) => position.outcome === buySide).confirmedShares, 2)
      assert.equal(fillAudit[0].eventType, 'buy_fill_confirmed')
      assert.equal(fillAudit[0].outcome, buySide)
      const order = { recordId: 'order', strategyKey: OPPOSITE_HOLD_KEYS[asset], conditionId: market.conditionId, exchangeOrderId: 'accepted-opposite', outcome: buySide as 'UP' | 'DOWN' }
      const evidence = holdEntryEvidence(order, [{ ...order, side: 'BUY', exchangeTradeId: 'confirmed-fill', shares: 2, price: cap, createdAt: '2026-09-13T00:00:00Z' }])!
      assert.equal(evidence.shares, 2)
      assert.ok(settlePositionLots(evidence.lots, [], buySide).get('order')!.profitUsd! > 0)
      assert.ok(settlePositionLots(evidence.lots, [], signalSide).get('order')!.profitUsd! < 0)

      // Restarted/duplicate instance has a new engine but the same market lock.
      const duplicate = await create()
      const secondEngine = duplicate.session.engine as Engine
      secondEngine.updateAsk(buySide, threshold - .01, ++now); secondEngine.advance(now)
      secondEngine.updateAsk(buySide, threshold, ++now)
      await duplicate.handleEntry(duplicate.session, secondEngine.advance(now)[0]!)
      assert.equal(submitted.length, 1)
    })
  }
}

test('replacement configs preserve allocation, fix inverse caps, seed paused, and retire old control keys', () => {
  for (const asset of ['BTC', 'ETH'] as const) {
    const prefix = asset === 'BTC' ? 'CRYPTO_15M_BTC_13M67' : 'CRYPTO_15M_ETH_14M68'
    const config = oppositeHoldConfig(asset, true, {
      [`${prefix}_ORDER_AMOUNT_USD`]: '2.20', [`${prefix}_MAX_SPEND_USD`]: '2.30',
      [`${prefix}_TARGET_PRICE`]: '.99', [`${prefix}_RETRY_ON_REJECTED_ENABLED`]: 'true',
    })
    assert.equal(config.orderAmountUsd, 2.20)
    assert.equal(config.maxSpendUsd, 2.30)
    assert.equal(config.targetPrice, asset === 'BTC' ? .67 : .68)
    assert.equal(config.buyMaxPrice, asset === 'BTC' ? .38 : .37)
    assert.equal(config.retryOnRejectedEnabled, false)
    assert.equal(strategyDefinition(OPPOSITE_HOLD_KEYS[asset])?.initialState, 'paused')
    assert.doesNotThrow(() => new Service(config))
    assert.equal(oppositeHoldConfig(asset, false, {}).realOrdersEnabled, false)
  }
  assert.equal(strategyDefinition('crypto_15m_btc_13m_67c_single_entry_hold_v2'), null)
  assert.equal(strategyDefinition('crypto_15m_eth_14m_68c_single_entry_hold_v3'), null)
  assert.equal(CRYPTO_STRATEGY_CATALOG.filter(strategy => strategy.group === 'crypto_hourly').length, 6)
  assert.throws(() => new Service({ ...oppositeHoldConfig('BTC', true, {}), strategyMode: 'additive_checkpoints' }), /opposite entry requires/)
})

test('a paused replacement consumes its original crossing without claiming or buying either side', async t => {
  const config = oppositeHoldConfig('BTC', true, {})
  const market = { asset: 'BTC' as const, eventSlug: 'paused', conditionId: 'paused', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900000 }
  const engine = new Engine(market, { entrySide: 'opposite', startMinute: 13, targetPrice: .67, maxSnapshotQuoteAgeMs: 5000 })
  engine.updateAsk('UP', .66, 780000); engine.advance(780000)
  engine.updateAsk('UP', .67, 780100); const entry = engine.advance(780100)[0]!
  let sealed = 0
  t.mock.method(repo, 'sealSingleEntryHoldMarket', () => { sealed++; return { sealed: true } })
  t.mock.method(repo, 'claimSingleEntryHoldAttempt', () => assert.fail('paused entry cannot claim'))
  t.mock.method(controls, 'recordSuppression', (input: Parameters<typeof controls.recordSuppression>[0]) => { assert.equal(input.outcome, 'DOWN'); return true })
  const service: any = new Service(config, { isStrategyRunning: () => false, isUserFeedHealthy: () => true, now: () => 780100,
    onStatus: () => {}, submitOrder: async () => assert.fail('paused entry cannot submit') })
  await service.handleEntry({ engine, executionReady: true, lastError: null, lastEntry: entry }, entry)
  assert.equal(sealed, 1)
  assert.equal(engine.currentStatus, 'control_suppressed')
  assert.deepEqual(engine.advance(780200), [])
})

test('signal audit evidence distinguishes the trigger from the BUY and degrades safely for legacy rows', () => {
  assert.deepEqual(entrySignalEvidence('{"signalOutcome":"UP","signalObservedAsk":0.67,"outcome":"DOWN"}'), { signalOutcome: 'UP', signalObservedAsk: .67 })
  for (const raw of [null, 'broken', 'null', '{}', '{"signalOutcome":"unknown"}']) {
    assert.deepEqual(entrySignalEvidence(raw), { signalOutcome: null, signalObservedAsk: null })
  }
})

test('retired strategies can only be paused and replacement startup uses the audited control writer', t => {
  const writes: any[] = []
  t.mock.method(controls, 'listForKeys', () => [{ strategy_key: RETIRED_HOLD_KEYS.BTC }] as any)
  t.mock.method(controls, 'setState', (input: Parameters<typeof controls.setState>[0]) => { writes.push(input); return {} as any })
  retirePreviousHold('BTC')
  assert.equal(writes.length, 1)
  assert.equal(writes[0].strategyKey, RETIRED_HOLD_KEYS.BTC)
  assert.equal(writes[0].state, 'paused')
  assert.ok(writes[0].changedBy && writes[0].reason)
  for (const key of Object.values(RETIRED_HOLD_KEYS)) {
    assert.equal(strategyControlWriteAllowed(key, 'paused'), true)
    assert.equal(strategyControlWriteAllowed(key, 'running'), false)
  }
  assert.equal(strategyControlWriteAllowed('unknown', 'paused'), false)
})

test('an opposite hold zero-match consumes the opportunity without using the retired retry range', async t => {
  const config = oppositeHoldConfig('BTC', true, {})
  const market = { asset: 'BTC' as const, eventSlug: 'zero-match', conditionId: 'zero-match', upTokenId: 'up', downTokenId: 'down', windowStartMs: 0, windowEndMs: 900000 }
  const engine = new Engine(market, { entrySide: 'opposite', startMinute: 13, targetPrice: .67, maxSnapshotQuoteAgeMs: 5000 })
  engine.updateAsk('UP', .66, 780000); engine.advance(780000)
  engine.updateAsk('UP', .67, 780100); const entry = engine.advance(780100)[0]!
  let submits = 0
  t.mock.method(repo, 'claimSingleEntryHoldAttempt', () => ({ claimed: true }))
  t.mock.method(repo, 'markAttemptRejected', () => true)
  const service: any = new Service(config, {
    now: () => 780100, isStrategyRunning: () => true, isUserFeedHealthy: () => true, isTradingAllowed: async () => true, onStatus: () => {},
    fetchImpl: async () => assert.fail('new strategy must not inherit old retry'),
    submitOrder: async input => { submits++; assert.equal(input.tokenId, 'down'); assert.equal(input.maxPrice, .38); throw Object.assign(new Error('no orders found to match with FAK order.'), { status: 400 }) },
  })
  await service.handleEntry({ engine, executionReady: true, lastError: null, lastEntry: entry }, entry)
  assert.equal(submits, 1)
  assert.equal(engine.currentStatus, 'order_rejected')
  engine.updateAsk('DOWN', .66, 780200); engine.advance(780200)
  engine.updateAsk('DOWN', .67, 780300)
  assert.deepEqual(engine.advance(780300), [])
})
