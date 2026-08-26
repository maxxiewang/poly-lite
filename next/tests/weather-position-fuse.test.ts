import assert from 'node:assert/strict'
import test from 'node:test'

import { detectAbnormalWeather } from '@/services/weather-position-fuse/abnormal-weather'
import { sellPostOnlyPrice } from '@/services/weather-position-fuse/clob-book-client'
import { fetchCurrentNoPositions, fetchNoPositionsForEvent } from '@/services/weather-position-fuse/polymarket-position-client'
import { assessTafWeatherRisk } from '@/services/weather-position-fuse/taf-weather-risk'
import { orderRecoveryEvidence, resolveSellOrderFacts } from '@/services/polymarket/order-recovery'
import {
  sellGtdRestDurationMs,
} from '@/services/weather-position-fuse/weather-position-fuse-executor'
import {
  evaluateThreeSourceNoCondition,
  shouldSuppressFuseForCurrentPrice,
} from '@/services/weather-position-fuse/three-source-condition'
import { captureFuseMarketLadder, selectFuseMarketWindow } from '@/services/weather-position-fuse/market-window'
import {
  buyPostOnlyPrice,
  evaluateModelDrivenReverseYes,
  reverseYesExitLimitPrice,
  reverseYesOrderShares,
} from '@/services/weather-position-fuse/model-fuse-reverse-yes-strategy'

test('reverse YES is armed only when the model route moves down into the held bucket', () => {
  const decision = evaluateModelDrivenReverseYes({
    linkedSignal: {
      id: 47,
      modelPredictionC: 30.1,
      modelRoundedTemperatureC: 30,
      expiresAt: '2026-08-28T00:00:00.000Z',
    },
    current: {
      modelPredictionC: 28.4,
      modelRoundedTemperatureC: 28,
      modelPredictionRoute: 'taf_metar_fusion',
      condition: { floorTemperatureC: 28, bucketUpperExclusive: 28.5, marketUnit: 'C' },
    },
    market: { yesAssetId: 'yes-28', noAssetId: 'no-28' },
  })
  assert.equal(decision.eligible, true)
  assert.equal(decision.sourceSignalId, 47)
  assert.equal(decision.entryModelPredictionC, 30.1)
  assert.equal(decision.triggerModelPredictionC, 28.4)
  assert.equal(decision.yesAssetId, 'yes-28')
})

test('reverse YES is not armed when WU or TAF is the sole conservative-floor driver', () => {
  const decision = evaluateModelDrivenReverseYes({
    linkedSignal: { id: 48, modelPredictionC: 30.1, modelRoundedTemperatureC: 30 },
    current: {
      modelPredictionC: 29.4,
      modelRoundedTemperatureC: 29,
      condition: { floorTemperatureC: 28, bucketUpperExclusive: 28.5, marketUnit: 'C' },
    },
    market: { yesAssetId: 'yes-28', noAssetId: 'no-28' },
  })
  assert.equal(decision.eligible, false)
  assert.match(decision.reason, /不是本次.*触发源/)
})

test('reverse YES entry sizing respects five shares and the one-dollar minimum', () => {
  assert.equal(reverseYesOrderShares(0.34), 5)
  assert.equal(reverseYesOrderShares(0.10), 10)
  assert.equal(reverseYesOrderShares(0.06), 16.67)
  assert.ok(reverseYesOrderShares(0.06) * 0.06 >= 1)
})

test('reverse YES uses a resting BUY price and rounds the 2x exit target upward to tick', () => {
  assert.equal(buyPostOnlyPrice({
    bids: [{ price: 0.29, size: 10 }], asks: [{ price: 0.32, size: 10 }], tickSize: 0.01,
  }), 0.30)
  assert.equal(buyPostOnlyPrice({
    bids: [], asks: [{ price: 0.32, size: 10 }], tickSize: 0.01,
  }), 0.31)
  assert.equal(reverseYesExitLimitPrice(0.327, 0.01), 0.66)
  assert.equal(reverseYesExitLimitPrice(0.327, 0.001), 0.654)
})

test('fuse SELL GTD stages rest for 60, 120 and 360 seconds', () => {
  assert.equal(sellGtdRestDurationMs(1), 60_000)
  assert.equal(sellGtdRestDurationMs(2), 120_000)
  assert.equal(sellGtdRestDurationMs(3), 360_000)
  assert.equal(sellGtdRestDurationMs(9), 360_000)
})

test('fuse audit captures two lower and three upper temperature books by parsed bucket order', () => {
  const labels = ['31°C', '27°C', '30°C', '29°C', '33°C or higher', '28°C', '32°C']
  const lines = labels.map((label) => ({ label, yesAssetId: `yes-${label}`, noAssetId: `no-${label}` }))
  const ladder = captureFuseMarketLadder(lines, (assetId) => ({
    bestBid: assetId.startsWith('yes') ? 0.25 : 0.74,
    bestAsk: assetId.startsWith('yes') ? 0.26 : 0.75,
    updatedAt: 123456,
    connected: true,
  }), '2026-08-26T12:00:00.000Z')
  const window = selectFuseMarketWindow(ladder, 'no-29°C')
  assert.ok(window)
  assert.equal(window.capturedAt, '2026-08-26T12:00:00.000Z')
  assert.deepEqual(window.lines.map((line) => [line.relativeOffset, line.label]), [
    [-2, '27°C'], [-1, '28°C'], [0, '29°C'], [1, '30°C'], [2, '31°C'], [3, '32°C'],
  ])
  assert.equal(window.lines[0].yes.updatedAt, 123456)
  assert.equal(window.lines[0].no.connected, true)
})

test('three-source condition fuse exits only when the floor enters the held NO bucket', () => {
  assert.equal(evaluateThreeSourceNoCondition({
    bucketLabel: '18°C', wuForecastHighF: 66.2, tafTemperatureC: 19, modelPredictionC: 19,
  }).status, 'supported')
  assert.equal(evaluateThreeSourceNoCondition({
    bucketLabel: '18°C', wuForecastHighF: 66.2, tafTemperatureC: 19, modelPredictionC: 20,
  }).status, 'supported')
  const capeTown = evaluateThreeSourceNoCondition({
    bucketLabel: '18°C', wuForecastHighF: 66.2, tafTemperatureC: 19, modelPredictionC: 18,
  })
  assert.equal(capeTown.status, 'invalid')
  assert.equal(capeTown.floorTemperatureC, 18)
  assert.equal(capeTown.currentTargetTemperatureC, 17)
})

test('three-source condition fuse fails open on incomplete or unsupported evidence', () => {
  assert.equal(evaluateThreeSourceNoCondition({
    bucketLabel: '18°C', wuForecastHighF: null, tafTemperatureC: 19, modelPredictionC: 18,
  }).status, 'unknown')
  assert.equal(evaluateThreeSourceNoCondition({
    bucketLabel: '30°C or higher', wuForecastHighF: 89.6, tafTemperatureC: 32, modelPredictionC: 32,
  }).status, 'unknown')
})

test('shared fuse exit is suppressed when the held NO current price is at least 99c', () => {
  assert.equal(shouldSuppressFuseForCurrentPrice(0.9899), false)
  assert.equal(shouldSuppressFuseForCurrentPrice(0.99), true)
  assert.equal(shouldSuppressFuseForCurrentPrice(1), true)
  assert.equal(shouldSuppressFuseForCurrentPrice(null), false)
})

test('abnormal weather fuse matches station weather but ignores vicinity and clouds', () => {
  const matches = detectAbnormalWeather('SPECI ZBAA 240345Z 02008MPS 3000 +TSRA SQ BKN020CB 22/21 Q1008=')
  assert.deepEqual(matches.map((item) => item.token), ['+TSRA', 'SQ'])

  assert.deepEqual(detectAbnormalWeather('METAR ZBAA 240400Z 02004MPS VCTS VCSH -RA BKN020 OVC040 23/21 Q1008='), [])
  assert.deepEqual(detectAbnormalWeather('METAR ZBAA 240430Z 02004MPS TSRAGR SHRA GR 22/21 Q1008=').map((item) => item.kind), ['thunderstorm', 'showers', 'hail'])
})

test('TAF weather fuse assigns TEMPO risks to the city local market day', () => {
  const beijing = assessTafWeatherRisk(
    'TAF ZBAA 242104Z 2500/2606 04004MPS 6000 NSC TX30/2506Z TX26/2606Z TN22/2521Z TEMPO 2508/2512 TSRA SCT040CB BKN040 TEMPO 2522/2604 2800 -SHRA BR',
    '2026-08-24T21:04:00Z',
    '2026-08-25',
    'Asia/Shanghai',
  )
  assert.equal(beijing.status, 'risk')
  assert.deepEqual(beijing.riskWindows.map((window) => ({
    group: window.groupType,
    codes: window.abnormal.map((item) => item.token),
  })), [{ group: 'TEMPO', codes: ['TSRA'] }])
  assert.equal(beijing.riskWindows[0].fromUtc, '2026-08-25T08:00:00.000Z')
  assert.equal(beijing.riskWindows[0].toUtc, '2026-08-25T12:00:00.000Z')
})

test('TAF weather fuse includes probability risks but ignores ordinary rain, mist and CB alone', () => {
  const risk = assessTafWeatherRisk(
    'TAF AMD ZBAA 242100Z 2500/2606 5000 -RA BR BKN020CB PROB30 TEMPO 2508/2510 TSRA BKN020CB',
    '2026-08-24T21:00:00Z',
    '2026-08-25',
    'Asia/Shanghai',
  )
  assert.equal(risk.reportType, 'amd')
  assert.equal(risk.status, 'risk')
  assert.deepEqual(risk.riskWindows.flatMap((window) => window.abnormal.map((item) => item.token)), ['TSRA'])

  const clear = assessTafWeatherRisk(
    'TAF ZBAA 242100Z 2500/2606 5000 -RA BR SCT020CB BKN040',
    '2026-08-24T21:00:00Z',
    '2026-08-25',
    'Asia/Shanghai',
  )
  assert.equal(clear.status, 'clear')
})

test('TAF weather fuse does not assign a next-local-day risk to today', () => {
  const assessment = assessTafWeatherRisk(
    'TAF ZBAA 242104Z 2500/2606 6000 NSC TEMPO 2522/2604 -SHRA BR',
    '2026-08-24T21:04:00Z',
    '2026-08-25',
    'Asia/Shanghai',
  )
  assert.equal(assessment.status, 'clear')
})

test('TAF prevailing risk ends when a permanent FM group replaces it', () => {
  const assessment = assessTafWeatherRisk(
    'TAF ZBAA 242100Z 2500/2606 4000 TSRA BKN020CB FM251200 9999 NSC',
    '2026-08-24T21:00:00Z',
    '2026-08-26',
    'Asia/Shanghai',
  )
  assert.equal(assessment.status, 'clear')
})

test('SELL maker pricing improves the external NO ask without crossing the bid', () => {
  assert.equal(sellPostOnlyPrice({
    bids: [{ price: 0.60, size: 10 }], asks: [{ price: 0.65, size: 10 }], tickSize: 0.01,
  }), 0.64)
  assert.equal(sellPostOnlyPrice({
    bids: [{ price: 0.60, size: 10 }], asks: [{ price: 0.61, size: 10 }], tickSize: 0.01,
  }), 0.61)
  assert.equal(sellPostOnlyPrice({
    bids: [{ price: 0.612, size: 10 }], asks: [{ price: 0.618, size: 10 }], tickSize: 0.001,
  }), 0.617)
})

test('event position lookup requests sizeThreshold zero and returns only NO assets', async () => {
  let requestedUrl = ''
  const fetchImpl: typeof fetch = async (input) => {
    requestedUrl = String(input)
    return new Response(JSON.stringify([
      { proxyWallet: '0x1111111111111111111111111111111111111111', asset: 'no-token', conditionId: 'condition', size: 0.25, avgPrice: 0.8, curPrice: 0.99, outcome: 'No', title: 'Weather', slug: 'line', eventSlug: 'event' },
      { proxyWallet: '0x1111111111111111111111111111111111111111', asset: 'yes-token', conditionId: 'condition', size: 10, avgPrice: 0.2, outcome: 'Yes', title: 'Weather', slug: 'line', eventSlug: 'event' },
    ]), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  const positions = await fetchNoPositionsForEvent('0x1111111111111111111111111111111111111111', 123, { fetchImpl })
  assert.equal(positions.length, 1)
  assert.equal(positions[0].asset, 'no-token')
  assert.equal(positions[0].curPrice, 0.99)
  const url = new URL(requestedUrl)
  assert.equal(url.searchParams.get('eventId'), '123')
  assert.equal(url.searchParams.get('sizeThreshold'), '0')
})

test('portfolio position lookup fetches all current NO assets in one request', async () => {
  let requestedUrl = ''
  const fetchImpl: typeof fetch = async (input) => {
    requestedUrl = String(input)
    return new Response(JSON.stringify([
      { asset: 'beijing-no', conditionId: 'beijing-condition', size: 5, outcome: 'No', eventSlug: 'beijing-weather' },
      { asset: 'shanghai-no', conditionId: 'shanghai-condition', size: 3, outcome: 'NO', eventSlug: 'shanghai-weather' },
      { asset: 'ignored-yes', conditionId: 'other-condition', size: 9, outcome: 'Yes', eventSlug: 'other' },
    ]), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  const positions = await fetchCurrentNoPositions('0x1111111111111111111111111111111111111111', { fetchImpl })
  assert.deepEqual(positions.map((position) => position.asset), ['beijing-no', 'shanghai-no'])
  const url = new URL(requestedUrl)
  assert.equal(url.searchParams.has('eventId'), false)
  assert.equal(url.searchParams.get('redeemable'), 'false')
  assert.equal(url.searchParams.get('sizeThreshold'), '0')
})

test('SELL audit permits a retry when no open order, trade or position change exists', () => {
  const evidence = orderRecoveryEvidence({ openOrders: [], trades: [] }, 'sell-1')
  assert.deepEqual(resolveSellOrderFacts({
    requestedShares: 5,
    positionBefore: 5,
    positionAfter: 5,
    evidence,
  }), {
    confirmedClosed: true,
    filledShares: 0,
    remainingShares: 5,
    reason: 'closed_without_fill',
  })
})

test('SELL audit blocks another order while any token order remains open', () => {
  const evidence = orderRecoveryEvidence({ openOrders: [{ id: 'sell-1' }], trades: [] }, 'sell-1')
  const result = resolveSellOrderFacts({
    requestedShares: 5,
    positionBefore: 5,
    positionAfter: 5,
    evidence,
  })
  assert.equal(result.confirmedClosed, false)
  assert.equal(result.reason, 'open_order')
})

test('SELL audit uses exact trades and position changes instead of persisted remaining size', () => {
  const tradeEvidence = orderRecoveryEvidence({
    openOrders: [],
    trades: [{ makerOrders: [{ orderId: 'sell-1', matchedAmount: '3', price: '0.89' }] }],
  }, 'sell-1')
  assert.deepEqual(resolveSellOrderFacts({
    requestedShares: 5,
    positionBefore: 5,
    // Position data may lag the CLOB trade feed; never re-sell confirmed fills.
    positionAfter: 5,
    evidence: tradeEvidence,
  }), {
    confirmedClosed: true,
    filledShares: 3,
    remainingShares: 2,
    reason: 'closed_with_trade',
  })

  const positionEvidence = orderRecoveryEvidence({ openOrders: [], trades: [] }, 'sell-2')
  assert.deepEqual(resolveSellOrderFacts({
    requestedShares: 5,
    positionBefore: 5,
    positionAfter: 2,
    evidence: positionEvidence,
  }), {
    confirmedClosed: true,
    filledShares: 3,
    remainingShares: 2,
    reason: 'closed_with_position_change',
  })
})
