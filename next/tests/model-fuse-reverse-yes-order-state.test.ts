import assert from 'node:assert/strict'
import test from 'node:test'

import {
  normalizeReverseYesMatchedShares,
  reverseYesEntryRestDurationMs,
  reverseYesExchangeOrderId,
  reverseYesExchangeState,
} from '@/services/weather-position-fuse/model-fuse-reverse-yes-order-state'

test('解析直接及嵌套交易所订单号', () => {
  assert.equal(reverseYesExchangeOrderId({ orderId: 'direct-id' }), 'direct-id')
  assert.equal(reverseYesExchangeOrderId({ order: { order_id: 'nested-id' } }), 'nested-id')
  assert.equal(reverseYesExchangeOrderId({}), null)
})

test('兼容 decimal shares 和旧版 6 位定点 shares', () => {
  assert.equal(normalizeReverseYesMatchedShares(2.5, 5), 2.5)
  assert.equal(normalizeReverseYesMatchedShares(2_500_000, 5), 2.5)
  assert.equal(normalizeReverseYesMatchedShares(50_000_000, 5), null)
})

test('归一化活动订单与部分成交', () => {
  const state = reverseYesExchangeState({
    isOpen: true,
    filledShares: 2,
    averageFillPrice: 0.31,
    openOrder: { status: 'LIVE', sizeMatched: '2000000', price: '0.31' },
  }, 5)
  assert.deepEqual(state, {
    filledShares: 2,
    averageFillPrice: 0.31,
    isOpen: true,
    terminal: false,
    status: 'live',
  })
})

test('归一化已完全成交订单', () => {
  const state = reverseYesExchangeState({ status: 'MATCHED', sizeMatched: 5, price: 0.34 }, 5)
  assert.equal(state.filledShares, 5)
  assert.equal(state.averageFillPrice, 0.34)
  assert.equal(state.isOpen, false)
  assert.equal(state.terminal, true)
})

test('matched 回包即使省略 sizeMatched 也按完整成交恢复', () => {
  const state = reverseYesExchangeState({ status: 'matched', orderId: 'matched-without-size', price: 0.33 }, 5)
  assert.equal(state.filledShares, 5)
  assert.equal(state.terminal, true)
})

test('入场三次 GTD 使用 60/120/360 秒等待', () => {
  assert.equal(reverseYesEntryRestDurationMs(1), 60_000)
  assert.equal(reverseYesEntryRestDurationMs(2), 120_000)
  assert.equal(reverseYesEntryRestDurationMs(3), 360_000)
  assert.equal(reverseYesEntryRestDurationMs(9), 360_000)
})
