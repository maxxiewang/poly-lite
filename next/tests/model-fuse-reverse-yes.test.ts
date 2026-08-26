import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buyPostOnlyPrice,
  evaluateModelDrivenReverseYes,
  reverseYesAskAllowed,
  reverseYesExitLimitPrice,
  reverseYesOrderShares,
} from '@/services/weather-position-fuse/model-fuse-reverse-yes-strategy'

function conditionSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    linkedSignal: {
      id: 91,
      modelPredictionC: 30.1,
      modelRoundedTemperatureC: 30,
      expiresAt: '2026-08-28T00:00:00.000Z',
    },
    current: {
      modelPredictionC: 28.4,
      modelRoundedTemperatureC: 28,
      modelPredictionRoute: 'taf_metar_fusion',
      condition: {
        floorTemperatureC: 28,
        bucketUpperExclusive: 28.5,
        marketUnit: 'C',
      },
    },
    market: { yesAssetId: 'yes-28', noAssetId: 'no-28' },
    ...overrides,
  }
}

test('模型主路从持仓档上方向下进入持仓档时允许生成反向 YES', () => {
  const decision = evaluateModelDrivenReverseYes(conditionSnapshot())
  assert.equal(decision.eligible, true)
  assert.equal(decision.sourceSignalId, 91)
  assert.equal(decision.yesAssetId, 'yes-28')
  assert.equal(decision.entryModelPredictionC, 30.1)
  assert.equal(decision.triggerModelPredictionC, 28.4)
})

test('模型虽下移但不是三源下限触发源时不生成反向 YES', () => {
  const snapshot = conditionSnapshot()
  snapshot.current.condition.floorTemperatureC = 27
  const decision = evaluateModelDrivenReverseYes(snapshot)
  assert.equal(decision.eligible, false)
  assert.match(decision.reason, /不是本次三源保守下限/)
})

test('模型没有相对开仓时下移时不生成反向 YES', () => {
  const snapshot = conditionSnapshot()
  snapshot.current.modelPredictionC = 30.2
  snapshot.current.modelRoundedTemperatureC = 30
  snapshot.current.condition.floorTemperatureC = 30
  const decision = evaluateModelDrivenReverseYes(snapshot)
  assert.equal(decision.eligible, false)
  assert.match(decision.reason, /没有相对开仓时下移/)
})

test('当前模型尚未进入持仓档时不生成反向 YES', () => {
  const snapshot = conditionSnapshot()
  snapshot.current.modelPredictionC = 29.2
  snapshot.current.modelRoundedTemperatureC = 29
  snapshot.current.condition.floorTemperatureC = 29
  const decision = evaluateModelDrivenReverseYes(snapshot)
  assert.equal(decision.eligible, false)
  assert.match(decision.reason, /尚未进入持仓温度档/)
})

test('YES ask 必须严格低于 35c', () => {
  assert.equal(reverseYesAskAllowed(0.34), true)
  assert.equal(reverseYesAskAllowed(0.349), true)
  assert.equal(reverseYesAskAllowed(0.35), false)
  assert.equal(reverseYesAskAllowed(0.36), false)
  assert.equal(reverseYesAskAllowed(null), false)
})

test('BUY YES maker 价格停留在盘口内且不会吃 ask', () => {
  assert.equal(buyPostOnlyPrice({
    bids: [{ price: 0.3, size: 100 }],
    asks: [{ price: 0.32, size: 100 }],
    tickSize: 0.01,
  }), 0.31)
  assert.equal(buyPostOnlyPrice({
    bids: [{ price: 0.31, size: 100 }],
    asks: [{ price: 0.32, size: 100 }],
    tickSize: 0.01,
  }), 0.31)
})

test('反向 YES 数量至少 5 shares 且至少 1 美元', () => {
  assert.equal(reverseYesOrderShares(0.34), 5)
  assert.equal(reverseYesOrderShares(0.2), 5)
  assert.equal(reverseYesOrderShares(0.1), 10)
  assert.equal(reverseYesOrderShares(0.06), 16.67)
  assert.ok(reverseYesOrderShares(0.06) * 0.06 >= 1)
})

test('SELL YES 按成交均价两倍并向上对齐市场 tick', () => {
  assert.equal(reverseYesExitLimitPrice(0.34, 0.01), 0.68)
  assert.equal(reverseYesExitLimitPrice(0.327, 0.01), 0.66)
  assert.equal(reverseYesExitLimitPrice(0.327, 0.001), 0.654)
})
