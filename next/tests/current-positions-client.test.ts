import assert from 'node:assert/strict'
import test from 'node:test'

import { fetchCurrentPolymarketPositions, normalizeCurrentPosition } from '@/services/polymarket/current-positions-client'

test('current position normalization rejects dust and preserves dashboard metrics', () => {
  assert.equal(normalizeCurrentPosition({ asset: 'dust', conditionId: 'condition', size: 0.01 }), null)
  assert.deepEqual(normalizeCurrentPosition({
    asset: 'token', conditionId: 'condition', size: '12.5', avgPrice: '0.42', initialValue: 5.25,
    currentValue: 6.5, cashPnl: 1.25, percentPnl: 23.81, curPrice: 0.52,
    title: 'Weather market', slug: 'weather-line', eventSlug: 'weather-event', outcome: 'No', endDate: '2026-08-25',
  }), {
    asset: 'token', conditionId: 'condition', size: 12.5, avgPrice: 0.42, initialValue: 5.25,
    currentValue: 6.5, cashPnl: 1.25, percentPnl: 23.81, curPrice: 0.52,
    title: 'Weather market', slug: 'weather-line', eventSlug: 'weather-event', outcome: 'No', endDate: '2026-08-25',
  })
})

test('current positions request explicitly excludes redeemable history and sorts by current value', async () => {
  let requestedUrl = ''
  const fetchImpl: typeof fetch = async (input) => {
    requestedUrl = String(input)
    return new Response(JSON.stringify([
      { asset: 'small', conditionId: 'condition-1', size: 2, currentValue: 1, title: 'Small' },
      { asset: 'large', conditionId: 'condition-2', size: 2, currentValue: 4, title: 'Large' },
    ]), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  const positions = await fetchCurrentPolymarketPositions('0x1111111111111111111111111111111111111111', { fetchImpl })
  const url = new URL(requestedUrl)
  assert.equal(url.searchParams.get('redeemable'), 'false')
  assert.equal(url.searchParams.get('includeArchived'), 'true')
  assert.equal(url.searchParams.get('sizeThreshold'), '0.01')
  assert.deepEqual(positions.map((position) => position.asset), ['large', 'small'])
})

test('stop enrollment rejects a possibly truncated positions snapshot', async () => {
  await assert.rejects(fetchCurrentPolymarketPositions('0x1111111111111111111111111111111111111111',{
    rejectTruncated:true,fetchImpl:async () => new Response(JSON.stringify(Array(500).fill({}))),
  }),/truncated/)
})
