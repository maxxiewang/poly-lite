import assert from 'node:assert/strict'
import test from 'node:test'

import type { WeatherModelInferenceRow } from '@/database/repositories/weather-model-inference-repository'
import {
  modelPredictions,
  noLimitAllowed,
  noOrderShares,
  roundHalfUp,
  roundedTargetForBucket,
  shouldSweepNoAsk,
} from '@/services/model-agreement-trader/model-agreement-trader-worker'

function inference(response: unknown): WeatherModelInferenceRow {
  return {
    id: 1,
    inference_key: 'test',
    station_icao: 'ZBAA',
    city_id: 1,
    local_date: '2026-08-10',
    local_hour: 12,
    trigger_type: 'MANUAL',
    trigger_source_id: null,
    trigger_content_hash: 'test',
    trigger_observed_at_utc: null,
    trigger_received_at_utc: new Date().toISOString(),
    model_version: 'test',
    feature_schema_version: null,
    taf_snapshot_id: null,
    metar_observation_id: null,
    predicted_tmax_c: null,
    rounded_tmax: null,
    max_temperature_so_far_c: null,
    status: 'succeeded',
    latency_ms: 1,
    error: null,
    request_json: '{}',
    response_json: JSON.stringify(response),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
}

test('agreement follows the one-decimal UI representation', () => {
  assert.equal(modelPredictions(inference({ fusionPredictionC: 32.04, metarPredictionC: 32.03 }))?.target, 32)
  assert.equal(modelPredictions(inference({ fusionPredictionC: 32.04, metarPredictionC: 32.06 })), null)
  assert.equal(modelPredictions(inference({ fusionPredictionC: 36.1, metarPredictionC: 36.1 })), null)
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

test('NO execution limits are restricted to 5c through 50c inclusive', () => {
  assert.equal(noLimitAllowed(0.04), false)
  assert.equal(noLimitAllowed(0.05), true)
  assert.equal(noLimitAllowed(0.50), true)
  assert.equal(noLimitAllowed(0.51), false)
})

test('NO ask is swept only after two cancellations and at most a 10c spread', () => {
  assert.equal(shouldSweepNoAsk(1, 0.04), false)
  assert.equal(shouldSweepNoAsk(2, 0.10), true)
  assert.equal(shouldSweepNoAsk(3, 0.10), true)
  assert.equal(shouldSweepNoAsk(2, 0.101), false)
  assert.equal(shouldSweepNoAsk(2, null), false)
})
