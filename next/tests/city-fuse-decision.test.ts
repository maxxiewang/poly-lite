import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildCityFuseDecisionRequest,
  buildCityRiskDecisionRequest,
  decideCityFuse,
  type CityFuseDecisionInput,
} from '@/services/weather-position-fuse/city-fuse-decision'

function input(): CityFuseDecisionInput {
  return {
    stationIcao: 'ZBAA',
    cityName: 'Beijing',
    localDate: '2026-09-04',
    countThreshold: 3,
    latestReport: 'SPECI ZBAA 040900Z 18006KT 9999 TSRA SCT030CB 31/24 Q1008=',
    assessment: {
      status: 'risk',
      cause: 'model_bucket_shift',
      code: 'SPECI_MODEL_BUCKET_SHIFT',
      reason: 'SPECI 触发后模型主路跨档',
      speciCount: 3,
      observation: null,
      currentInference: {
        id: 7,
        trigger_type: 'SPECI_NEW',
        trigger_source_id: 12,
        trigger_content_hash: 'hash',
        trigger_observed_at_utc: '2026-09-04T09:00:00Z',
        metar_observation_id: 3,
        predicted_tmax_c: 30.8,
        rounded_tmax: 31,
        status: 'succeeded',
      },
      previousInference: {
        id: 6,
        trigger_type: 'SPECI_NEW',
        trigger_source_id: 11,
        trigger_content_hash: 'hash-old',
        trigger_observed_at_utc: '2026-09-04T08:00:00Z',
        metar_observation_id: 2,
        predicted_tmax_c: 30.2,
        rounded_tmax: 30,
        status: 'succeeded',
      },
    },
  }
}

test('buildCityFuseDecisionRequest 组装城市与 SPECI 上下文', () => {
  const request = buildCityFuseDecisionRequest(input(), 'req-1')
  assert.equal(request.request_id, 'req-1')
  assert.equal(request.station, 'ZBAA')
  assert.equal(request.city_name, 'Beijing')
  assert.equal(request.speci.is_bucket_shift, true)
  assert.equal(request.speci.current_prediction_c, 30.8)
  assert.match(request.speci.latest_report, /SPECI ZBAA/)
})

test('通用城市风险裁决不把异常 METAR 伪装成 SPECI', () => {
  const request = buildCityRiskDecisionRequest({
    stationIcao: 'ZBAA',
    cityName: 'Beijing',
    localDate: '2026-09-04',
    risk: {
      type: 'abnormal_weather',
      reason: '机场实况出现雷暴',
      latestReport: 'ZBAA 040900Z 18006KT 9999 TSRA SCT030CB 31/24 Q1008',
      triggerType: 'METAR',
      frozenFacts: { tokens: ['TSRA'] },
    },
  }, 'abnormal-1')

  assert.equal(request.speci.risk_type, 'abnormal_weather')
  assert.equal(request.speci.trigger_type, 'METAR')
  assert.deepEqual(request.speci.frozen_facts, { tokens: ['TSRA'] })
})

test('decideCityFuse 网络失败时兜底 fuse', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => {
    globalThis.fetch = originalFetch
  })
  globalThis.fetch = async () => {
    throw new Error('connection refused')
  }

  const decision = await decideCityFuse(input(), 'req-1')
  assert.equal(decision.action, 'fuse')
  assert.match(decision.reason, /兜底/)
})
