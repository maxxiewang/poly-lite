import assert from 'node:assert/strict'
import test from 'node:test'

import type { WeatherModelInferenceRow, WeatherModelTriggerType } from '@/database/repositories/weather-model-inference-repository'
import type { ParsedMetarObservation } from '@/services/metar-trader/aviation-metar-client'
import { assessSpeciImpact } from '@/services/weather-position-fuse/speci-impact'

const config = { enabled: true, countThreshold: 3 }

function observation(id: number, correction = false) {
  return {
    identityKey: `RKPK:2026-08-27T0${id}:00:00.000Z:SPECI`,
    contentHash: `speci-${id}${correction ? '-cor' : ''}`,
    observedAt: `2026-08-27T0${id}:00:00.000Z`,
    raw: `SPECI RKPK 270${id}00Z 18004KT 9999 SCT020 29/25 Q1008=`,
    metarType: 'SPECI',
    isCorrection: correction,
  } as ParsedMetarObservation
}

function inference(id: number, triggerType: WeatherModelTriggerType, predicted: number, rounded: number) {
  return {
    id,
    trigger_type: triggerType,
    trigger_source_id: id,
    trigger_content_hash: triggerType.startsWith('SPECI') ? `speci-${id}` : `metar-${id}`,
    trigger_observed_at_utc: `2026-08-27T0${id}:00:00.000Z`,
    metar_observation_id: id,
    predicted_tmax_c: predicted,
    rounded_tmax: rounded,
    status: 'succeeded',
  } as WeatherModelInferenceRow
}

test('第一份 SPECI 令模型主路跨温度档时立即触发 SPECI 冲击', () => {
  const result = assessSpeciImpact({
    observations: [observation(2)],
    inferences: [
      inference(1, 'METAR_NEW', 31.4, 31),
      inference(2, 'SPECI_NEW', 31.6, 32),
    ],
    config,
  })
  assert.equal(result.status, 'risk')
  assert.equal(result.cause, 'model_bucket_shift')
  assert.equal(result.code, 'SPECI_MODEL_BUCKET_SHIFT')
  assert.match(result.reason!, /31°C档.*32°C档/)
})

test('单份 SPECI 未令模型跨档时不熔断', () => {
  const result = assessSpeciImpact({
    observations: [observation(2)],
    inferences: [
      inference(1, 'METAR_NEW', 31.1, 31),
      inference(2, 'SPECI_NEW', 31.4, 31),
    ],
    config,
  })
  assert.equal(result.status, 'clear')
  assert.equal(result.speciCount, 1)
})

test('有效去重 SPECI 达到三份时直接触发频次冲击', () => {
  const result = assessSpeciImpact({
    observations: [observation(1), observation(2), observation(3)],
    inferences: [],
    config,
  })
  assert.equal(result.status, 'risk')
  assert.equal(result.cause, 'frequency')
  assert.equal(result.code, 'SPECI_FREQUENCY')
  assert.equal(result.speciCount, 3)
})

test('同一时次的 SPECI 修正报不会重复累计', () => {
  const original = observation(1)
  const corrected = { ...observation(1, true), identityKey: original.identityKey }
  const result = assessSpeciImpact({ observations: [original, corrected], inferences: [], config })
  assert.equal(result.status, 'clear')
  assert.equal(result.speciCount, 1)
})

test('开关关闭时不产生 SPECI 冲击', () => {
  const result = assessSpeciImpact({
    observations: [observation(1), observation(2), observation(3)],
    inferences: [],
    config: { enabled: false, countThreshold: 3 },
  })
  assert.equal(result.status, 'clear')
})
