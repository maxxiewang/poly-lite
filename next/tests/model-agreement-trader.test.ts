import assert from 'node:assert/strict'
import test from 'node:test'

import type { WeatherModelInferenceRow } from '@/database/repositories/weather-model-inference-repository'
import {
  modelPredictions,
  noOrderShares,
  roundHalfUp,
  roundedTargetForBucket,
} from '@/services/model-agreement-trader/model-agreement-trader-worker'
import { evaluateModelAgreementWeatherRisk } from '@/services/model-agreement-trader/model-agreement-weather-risk-filter'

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

test('station-specific weather risk blocks only matching audited regimes', () => {
  const blocked = evaluateModelAgreementWeatherRisk('ZSQD', {
    observed_precipitation_6h: true,
  })
  assert.equal(blocked.blocked, true)
  assert.equal(blocked.matches[0]?.label, '过去6小时实况降水')
  assert.match(blocked.reason ?? '', /历史样本37/)

  assert.equal(evaluateModelAgreementWeatherRisk('ZSQD', {
    humid_80pct: true,
  }).blocked, false)
  const weakerEvidence = evaluateModelAgreementWeatherRisk('LEMD', {
    taf_amended_or_corrected: true,
  })
  assert.equal(weakerEvidence.blocked, true)
  assert.match(weakerEvidence.reason ?? '', /无明显证据/)
})

test('each audited station has one independently evaluated correction', () => {
  const result = evaluateModelAgreementWeatherRisk('ZGGG', {
    taf_precipitation: true,
    taf_thunderstorm: true,
  })
  assert.equal(result.matches.length, 1)
  assert.match(result.reason ?? '', /TAF预报雷暴/)
})

test('SBGR is tradable on routine reports but SPECI is database-only', () => {
  assert.equal(evaluateModelAgreementWeatherRisk('SBGR', {
    low_cloud_2000ft: false,
  }, { triggerType: 'METAR_NEW' }).blocked, false)

  for (const triggerType of ['SPECI_NEW', 'SPECI_COR']) {
    const result = evaluateModelAgreementWeatherRisk('SBGR', {
      low_cloud_2000ft: false,
    }, { triggerType })
    assert.equal(result.blocked, true)
    assert.match(result.reason ?? '', /speci_market_repricing_filter/)
    assert.match(result.reason ?? '', new RegExp(triggerType))
  }
})

test('SBGR low cloud remains blocked even on routine METAR', () => {
  const result = evaluateModelAgreementWeatherRisk('SBGR', {
    low_cloud_2000ft: true,
  }, { triggerType: 'METAR_NEW' })
  assert.equal(result.blocked, true)
  assert.match(result.reason ?? '', /云底≤2000英尺/)
})
