import assert from 'node:assert/strict'
import test from 'node:test'

import {
  classifyOrderStatus,
  normalizeMatchedShares,
  reconcileOrderState,
  requireAcceptedOrder,
} from '../scripts/polymarket-order-utils.mjs'

test('matched shares accept both decimal shares and six-decimal fixed units', () => {
  assert.equal(normalizeMatchedShares('2.5', 5, '5'), 2.5)
  assert.equal(normalizeMatchedShares('2500000', 5, '5000000'), 2.5)
  assert.equal(normalizeMatchedShares('2500000', undefined, '5000000'), 2.5)
  assert.equal(normalizeMatchedShares('6000000', 5, '5000000'), null)
})

test('official CLOB order statuses distinguish live and terminal states', () => {
  assert.deepEqual(classifyOrderStatus('ORDER_STATUS_LIVE'), {
    status: 'ORDER_STATUS_LIVE', isOpen: true, terminal: false,
  })
  assert.deepEqual(classifyOrderStatus('ORDER_STATUS_CANCELED'), {
    status: 'ORDER_STATUS_CANCELED', isOpen: false, terminal: true,
  })
  assert.deepEqual(classifyOrderStatus('ORDER_STATUS_MATCHED'), {
    status: 'ORDER_STATUS_MATCHED', isOpen: false, terminal: true,
  })
  assert.deepEqual(classifyOrderStatus('future_status'), {
    status: 'FUTURE_STATUS', isOpen: false, terminal: false,
  })
})

test('reconciliation retries a still-live order until cancellation is terminal', async () => {
  const statuses = ['ORDER_STATUS_LIVE', 'ORDER_STATUS_LIVE', 'ORDER_STATUS_CANCELED']
  const delays: number[] = []
  let calls = 0
  const result = await reconcileOrderState(async () => ({
    id: 'order-1',
    status: statuses[calls++],
    sizeMatched: '0',
    price: '0.91',
  }), {
    orderId: 'order-1',
    attempts: 5,
    delay: async (milliseconds: number) => { delays.push(milliseconds) },
  })

  assert.equal(calls, 3)
  assert.deepEqual(delays, [500, 1000])
  assert.equal(result?.terminal, true)
  assert.equal(result?.isOpen, false)
  assert.equal(result?.attempts, 3)
})

test('reconciliation does not invent a terminal state for an unknown status', async () => {
  const result = await reconcileOrderState(async () => ({
    id: 'order-2',
    status: 'ORDER_STATUS_PENDING_REVIEW',
    sizeMatched: '0',
    price: '0.50',
  }), {
    orderId: 'order-2',
    attempts: 2,
    delay: async () => undefined,
  })

  assert.equal(result?.terminal, false)
  assert.equal(result?.isOpen, false)
  assert.equal(result?.attempts, 2)
})

test('structured SDK order rejections become definitive errors', () => {
  assert.throws(() => requireAcceptedOrder({
    ok: false,
    code: 'post_only_would_cross',
    message: 'invalid post-only order: order crosses book',
  }), (error: unknown) => error instanceof Error
    && error.name === 'RequestRejectedError'
    && error.message.includes('post_only_would_cross'))

  const accepted = { ok: true, orderId: 'order-3', status: 'live' }
  assert.equal(requireAcceptedOrder(accepted), accepted)
})
