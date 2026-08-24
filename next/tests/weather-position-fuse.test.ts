import assert from 'node:assert/strict'
import test from 'node:test'

import { detectAbnormalWeather } from '@/services/weather-position-fuse/abnormal-weather'
import { sellPostOnlyPrice } from '@/services/weather-position-fuse/clob-book-client'
import { fetchNoPositionsForEvent } from '@/services/weather-position-fuse/polymarket-position-client'
import {
  evaluateThreeSourceNoCondition,
  shouldSuppressConditionFuseForCurrentPrice,
} from '@/services/weather-position-fuse/three-source-condition'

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

test('three-source condition fuse is suppressed when the held NO current price is at least 99c', () => {
  assert.equal(shouldSuppressConditionFuseForCurrentPrice(0.9899), false)
  assert.equal(shouldSuppressConditionFuseForCurrentPrice(0.99), true)
  assert.equal(shouldSuppressConditionFuseForCurrentPrice(1), true)
  assert.equal(shouldSuppressConditionFuseForCurrentPrice(null), false)
})

test('abnormal weather fuse matches station weather but ignores vicinity and clouds', () => {
  const matches = detectAbnormalWeather('SPECI ZBAA 240345Z 02008MPS 3000 +TSRA SQ BKN020CB 22/21 Q1008=')
  assert.deepEqual(matches.map((item) => item.token), ['+TSRA', 'SQ'])

  assert.deepEqual(detectAbnormalWeather('METAR ZBAA 240400Z 02004MPS VCTS VCSH -RA BKN020 OVC040 23/21 Q1008='), [])
  assert.deepEqual(detectAbnormalWeather('METAR ZBAA 240430Z 02004MPS TSRAGR SHRA GR 22/21 Q1008=').map((item) => item.kind), ['thunderstorm', 'showers', 'hail'])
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
