import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildFuseDecisionRequest,
  buildPositionRiskDecisionRequest,
  decideSpeciFuse,
  type SpeciFuseDecisionInput,
} from '@/services/weather-position-fuse/speci-fuse-decision'
import type { PolymarketCurrentPosition } from '@/services/weather-position-fuse/polymarket-position-client'

function position(): PolymarketCurrentPosition {
  return {
    proxyWallet: '0x1111111111111111111111111111111111111111',
    asset: 'no-30',
    conditionId: 'condition',
    size: 5,
    avgPrice: 0.85,
    curPrice: 0.82,
    outcome: 'No',
    title: 'Weather',
    slug: 'line',
    eventSlug: 'highest-temperature-in-beijing-on-september-4',
  }
}

function input(): SpeciFuseDecisionInput {
  return {
    stationIcao: 'ZBAA',
    cityName: 'Beijing',
    localDate: '2026-09-04',
    bucketLabel: '30C',
    marketEndAt: '2026-09-04T23:59:59Z',
    bestBid: 0.80,
    bestAsk: 0.83,
    fused: false,
    countThreshold: 3,
    latestReport: 'SPECI ZBAA 040900Z 18006KT 9999 TSRA SCT030CB 31/24 Q1008=',
    position: position(),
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

test('buildFuseDecisionRequest 组装持仓、盘口与 SPECI 上下文', () => {
  const request = buildFuseDecisionRequest(input(), 'req-1')
  assert.equal(request.request_id, 'req-1')
  assert.equal(request.station, 'ZBAA')
  assert.equal(request.position.asset_id, 'no-30')
  assert.equal(request.position.bucket_label, '30C')
  assert.equal(request.position.expires_at, '2026-09-04T23:59:59Z')
  assert.equal(request.market.fused, false)
  assert.equal(request.speci.is_bucket_shift, true)
  assert.equal(request.speci.previous_prediction_c, 30.2)
  assert.equal(request.speci.current_prediction_c, 30.8)
  assert.equal(request.speci.trigger_type, 'SPECI_NEW')
  assert.match(request.speci.latest_report, /SPECI ZBAA/)
})

test('通用风险裁决保留确定性触发类型和冻结事实', () => {
  const request = buildPositionRiskDecisionRequest({
    stationIcao: 'ZBAA',
    cityName: 'Beijing',
    localDate: '2026-09-04',
    bucketLabel: '30C',
    marketEndAt: null,
    bestBid: 0.8,
    bestAsk: 0.83,
    fused: true,
    position: position(),
    risk: {
      type: 'signal_condition_invalidated',
      reason: '三源下限已进入持仓档',
      latestReport: '{"condition":"invalid"}',
      triggerType: 'THREE_SOURCE_CONDITION_INVALIDATED',
      frozenFacts: { floorTemperatureC: 30, bucket: '30C' },
    },
  }, 'condition-1')

  assert.equal(request.speci.risk_type, 'signal_condition_invalidated')
  assert.equal(request.speci.trigger_reason, '三源下限已进入持仓档')
  assert.deepEqual(request.speci.frozen_facts, { floorTemperatureC: 30, bucket: '30C' })
  assert.equal(request.speci.count_threshold, 1)
})

test('decideSpeciFuse 网络失败时兜底 exit', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => {
    globalThis.fetch = originalFetch
  })
  globalThis.fetch = async () => {
    throw new Error('connection refused')
  }

  const decision = await decideSpeciFuse(input(), 'req-1')
  assert.equal(decision.action, 'exit')
  assert.match(decision.reason, /兜底/)
})
