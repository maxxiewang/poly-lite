import assert from 'node:assert/strict'
import test from 'node:test'

import { tafHighForLocalDate } from '@/services/aviation-taf-forecast-service'
import {
  clobBookQuote,
  gtdMinimumRestElapsed,
  gtdRestDurationMs,
  isDefinitiveOrderRejection,
  modelPredictionDetails,
  noLimitAllowed,
  noOrderShares,
  openBuyOrderReservedShares,
  remainingNoPositionCapacity,
  roundHalfUp,
  roundedTargetForBucket,
  shouldSweepNoAsk,
  targetYesBidHasMinimumGap,
  threeWayTemperatureFloor,
} from '@/services/model-agreement-trader/model-agreement-trader-worker'
import { orderRecoveryEvidence } from '@/services/polymarket/order-recovery'

test('GTD repricing waits for the minimum maker resting window', () => {
  const now = Date.parse('2026-08-23T12:01:00.000Z')
  assert.equal(gtdMinimumRestElapsed('2026-08-23 12:00:00', now - 1, 60_000), false)
  assert.equal(gtdMinimumRestElapsed('2026-08-23 12:00:00', now, 60_000), true)
  assert.equal(gtdMinimumRestElapsed('invalid', now, 60_000), false)
})

test('GTD stages rest for 60, 120 and then 360 seconds', () => {
  assert.equal(gtdRestDurationMs(0), 60_000)
  assert.equal(gtdRestDurationMs(1), 120_000)
  assert.equal(gtdRestDurationMs(2), 360_000)
  assert.equal(gtdRestDurationMs(8), 360_000)
})

test('fresh book pricing removes the strategy own resting bid', () => {
  const book = {
    bids: [{ price: '0.91', size: '5' }, { price: '0.90', size: '12' }],
    asks: [{ price: '0.95', size: '4' }, { price: '0.93', size: '8' }],
  }
  const withoutOwnOrder = clobBookQuote(book, { price: 0.91, remainingShares: 5 })
  assert.equal(withoutOwnOrder.bid, 0.90)
  assert.equal(withoutOwnOrder.ask, 0.93)
  assert.ok(Math.abs((withoutOwnOrder.spread ?? 0) - 0.03) < 1e-9)

  const sharedLevel = clobBookQuote({ ...book, bids: [{ price: '0.91', size: '8' }] }, { price: 0.91, remainingShares: 5 })
  assert.equal(sharedLevel.bid, 0.91)
  assert.equal(sharedLevel.ask, 0.93)
  assert.ok(Math.abs((sharedLevel.spread ?? 0) - 0.02) < 1e-9)
})

test('model audit keeps fusion, METAR and selected production route', () => {
  assert.deepEqual(modelPredictionDetails({
    response_json: JSON.stringify({
      predictionRoute: 'taf_metar_fusion',
      fusionPredictionC: 32.4,
      metarPredictionC: 31.8,
    }),
  }), {
    route: 'taf_metar_fusion',
    fusionPredictionC: 32.4,
    metarPredictionC: 31.8,
  })
  assert.deepEqual(modelPredictionDetails({ response_json: '{bad json' }), {
    route: null,
    fusionPredictionC: null,
    metarPredictionC: null,
  })
  assert.deepEqual(modelPredictionDetails({ response_json: '{"fusionPredictionC":null,"metarPredictionC":null}' }), {
    route: null,
    fusionPredictionC: null,
    metarPredictionC: null,
  })
})

test('three rounded sources use their conservative minimum as T', () => {
  assert.deepEqual(threeWayTemperatureFloor(89.6, 31, 31.6), {
    wuTemperatureC: 32, wuRoundedC: 32, modelRoundedC: 32,
    floorTemperatureC: 31, targetTemperatureC: 30,
  })
  assert.deepEqual(threeWayTemperatureFloor(95, 36, 34.4), {
    wuTemperatureC: 35, wuRoundedC: 35, modelRoundedC: 34,
    floorTemperatureC: 34, targetTemperatureC: 33,
  })
  assert.deepEqual(threeWayTemperatureFloor(77, 30, 23.9), {
    wuTemperatureC: 25, wuRoundedC: 25, modelRoundedC: 24,
    floorTemperatureC: 24, targetTemperatureC: 23,
  })
  assert.equal(threeWayTemperatureFloor(null, 35, 35), null)
  assert.equal(threeWayTemperatureFloor(95, null, 35), null)
  assert.equal(threeWayTemperatureFloor(95, 35, null), null)
})

test('TAF with multiple TX groups selects only the target local date', () => {
  const raw = 'TAF ZHHH 190000Z 1900/2024 TX35/1907Z TX37/2007Z'
  assert.deepEqual(tafHighForLocalDate(raw, '2026-08-19T00:00:00Z', '2026-08-19', 'Asia/Shanghai'), {
    temperatureC: 35, atUtc: '2026-08-19T07:00:00.000Z',
  })
  assert.deepEqual(tafHighForLocalDate(raw, '2026-08-19T00:00:00Z', '2026-08-20', 'Asia/Shanghai'), {
    temperatureC: 37, atUtc: '2026-08-20T07:00:00.000Z',
  })
})

test('market targets use half-up rounding in the market unit', () => {
  assert.equal(roundHalfUp(32.49), 32)
  assert.equal(roundHalfUp(32.5), 33)
  assert.equal(roundHalfUp(-2.5), -3)
  assert.equal(roundedTargetForBucket(32, 'F'), 90)
  assert.equal(roundedTargetForBucket(32.49, 'C'), 32)
  assert.equal(roundedTargetForBucket(32.5, 'C'), 33)
})

test('NO order sizing keeps five shares unless they cost less than one dollar', () => {
  assert.equal(noOrderShares(0.25), 5)
  assert.equal(noOrderShares(0.20), 5)
  assert.equal(noOrderShares(0.06), 16.67)
  assert.ok(noOrderShares(0.06) * 0.06 >= 1)
})

test('NO position capacity counts real positions and all live BUY reservations', () => {
  const tokenId = 'beijing-28-no'
  assert.equal(openBuyOrderReservedShares({
    openOrders: [
      { tokenId, side: 'BUY', originalSize: '2.25', sizeMatched: '0.25' },
      { asset_id: tokenId, side: 'BUY', original_size: '1500000', size_matched: '500000' },
      { tokenId, side: 'SELL', originalSize: '9' },
      { tokenId: 'another-token', side: 'BUY', originalSize: '9' },
    ],
  }, tokenId), 3.75)
  assert.equal(remainingNoPositionCapacity(5, 0), 0)
  assert.equal(remainingNoPositionCapacity(3, 0), 2)
  assert.equal(remainingNoPositionCapacity(1, 3.75), 0.25)
})

test('NO position capacity fails closed on malformed open-order evidence', () => {
  assert.throws(() => openBuyOrderReservedShares({}, 'beijing-28-no'), /unexpected payload/)
  assert.throws(() => remainingNoPositionCapacity(-1, 0), /Invalid NO position limit inputs/)
})

test('only confirmed client-side order rejections are safe to retry', () => {
  const businessRejection = Object.assign(new Error('post-only mode rejected'), { name: 'RequestRejectedError' })
  const badRequest = Object.assign(new Error('bad request'), { name: 'RequestRejectedError', status: 400 })
  const serverFailure = Object.assign(new Error('internal server error'), { name: 'RequestRejectedError', status: 500 })
  assert.equal(isDefinitiveOrderRejection(businessRejection), true)
  assert.equal(isDefinitiveOrderRejection(badRequest), true)
  assert.equal(isDefinitiveOrderRejection(serverFailure), false)
  assert.equal(isDefinitiveOrderRejection(new Error('socket closed')), false)
})

test('NO execution has no 50c floor but must remain strictly below 95c', () => {
  assert.equal(noLimitAllowed(0), false)
  assert.equal(noLimitAllowed(0.01), true)
  assert.equal(noLimitAllowed(0.40), true)
  assert.equal(noLimitAllowed(0.50), true)
  assert.equal(noLimitAllowed(0.501), true)
  assert.equal(noLimitAllowed(0.949), true)
  assert.equal(noLimitAllowed(0.95), false)
  assert.equal(noLimitAllowed(0.983), false)
  assert.equal(noLimitAllowed(0.999), false)
})

test('target YES bid must be at least 10c below the highest YES bid regardless of rank', () => {
  assert.equal(targetYesBidHasMinimumGap(0.60, [0.80, 0.70, 0.60, 0.40]), true)
  assert.equal(targetYesBidHasMinimumGap(0.70, [0.80, 0.70, 0.60, 0.40]), true)
  assert.equal(targetYesBidHasMinimumGap(0.71, [0.80, 0.71, 0.40]), false)
  assert.equal(targetYesBidHasMinimumGap(0.40, [0.50, 0.40]), true)
  assert.equal(targetYesBidHasMinimumGap(0.40, [0.49, 0.40]), false)
  assert.equal(targetYesBidHasMinimumGap(0.60, [0.60, 0.60, 0.60]), false)
  assert.equal(targetYesBidHasMinimumGap(null, [0.80, 0.70, null]), false)
})

test('NO ask is swept only below 90c after three cancellations and at most a 10c spread', () => {
  assert.equal(shouldSweepNoAsk(2, 0.04, 0.80), false)
  assert.equal(shouldSweepNoAsk(3, 0.10, 0.899), true)
  assert.equal(shouldSweepNoAsk(4, 0.10, 0.80), true)
  assert.equal(shouldSweepNoAsk(3, 0.101, 0.80), false)
  assert.equal(shouldSweepNoAsk(3, null, 0.80), false)
  assert.equal(shouldSweepNoAsk(3, 0.04, 0.90), false)
  assert.equal(shouldSweepNoAsk(3, 0.04, 0.94), false)
})

test('failed cancellation recovery requires no open order and detects exact-order fills', () => {
  assert.deepEqual(orderRecoveryEvidence({ openOrders: [], trades: [] }, 'order-1'), {
    hasOpenOrder: false, filledShares: 0, averageFillPrice: null,
  })
  assert.equal(orderRecoveryEvidence({
    openOrders: [{ id: 'another-order' }], trades: [],
  }, 'order-1').hasOpenOrder, true)

  const maker = orderRecoveryEvidence({
    openOrders: [],
    trades: [{ makerOrders: [{ orderId: 'order-1', matchedAmount: '2.5', price: '0.92' }] }],
  }, 'order-1')
  assert.equal(maker.filledShares, 2.5)
  assert.ok(Math.abs((maker.averageFillPrice ?? 0) - 0.92) < 1e-9)

  const taker = orderRecoveryEvidence({
    openOrders: [], trades: [{ taker_order_id: 'order-1', size: '3', price: '0.93' }],
  }, 'order-1')
  assert.equal(taker.filledShares, 3)
  assert.ok(Math.abs((taker.averageFillPrice ?? 0) - 0.93) < 1e-9)
})
