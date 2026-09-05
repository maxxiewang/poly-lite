import { submitFuseDecision, type FuseDecision, type FuseDecisionRequest } from '@/services/weather-agent/weather-agent-client'
import type { PolymarketCurrentPosition } from './polymarket-position-client'
import type { SpeciImpactAssessment } from './speci-impact'

export type PositionRiskType = 'speci_impact' | 'abnormal_weather' | 'signal_condition_invalidated'

/**
 * A frozen risk question.  The deterministic safety layer owns trigger
 * detection and numeric calculations; the Agent only decides HOLD or EXIT.
 */
export type PositionRiskDecisionInput = {
  stationIcao: string
  cityName: string
  localDate: string
  bucketLabel: string
  marketEndAt: string | null
  bestBid: number | null
  bestAsk: number | null
  fused: boolean
  position: PolymarketCurrentPosition
  risk: {
    type: PositionRiskType
    reason: string
    latestReport: string
    frozenFacts?: Record<string, unknown>
    speciCount?: number
    countThreshold?: number
    isBucketShift?: boolean
    previousPredictionC?: number | null
    currentPredictionC?: number | null
    triggerType?: string
  }
}

export type SpeciFuseDecisionInput = {
  stationIcao: string
  cityName: string
  localDate: string
  bucketLabel: string
  marketEndAt: string | null
  bestBid: number | null
  bestAsk: number | null
  fused: boolean
  countThreshold: number
  latestReport: string
  position: PolymarketCurrentPosition
  assessment: SpeciImpactAssessment
}

function finite(value: number | null | undefined) {
  return value != null && Number.isFinite(value) ? value : null
}

export function buildFuseDecisionRequest(
  input: SpeciFuseDecisionInput,
  requestId: string,
): FuseDecisionRequest {
  return buildPositionRiskDecisionRequest({
    stationIcao: input.stationIcao,
    cityName: input.cityName,
    localDate: input.localDate,
    bucketLabel: input.bucketLabel,
    marketEndAt: input.marketEndAt,
    bestBid: input.bestBid,
    bestAsk: input.bestAsk,
    fused: input.fused,
    position: input.position,
    risk: {
      type: 'speci_impact',
      reason: input.assessment.reason ?? 'SPECI 冲击风险',
      latestReport: input.latestReport,
      speciCount: input.assessment.speciCount,
      countThreshold: input.countThreshold,
      isBucketShift: input.assessment.cause === 'model_bucket_shift',
      previousPredictionC: finite(input.assessment.previousInference?.predicted_tmax_c),
      currentPredictionC: finite(input.assessment.currentInference?.predicted_tmax_c),
      triggerType: input.assessment.currentInference?.trigger_type ?? 'SPECI_NEW',
      frozenFacts: { assessment: input.assessment },
    },
  }, requestId)
}

export function buildPositionRiskDecisionRequest(
  input: PositionRiskDecisionInput,
  requestId: string,
): FuseDecisionRequest {
  const { risk, position } = input
  return {
    request_id: requestId,
    station: input.stationIcao,
    city_name: input.cityName,
    local_date: input.localDate,
    position: {
      asset_id: position.asset,
      bucket_label: input.bucketLabel,
      size: position.size,
      average_price: finite(position.avgPrice) ?? 0,
      current_price: finite(position.curPrice) ?? 0,
      expires_at: input.marketEndAt,
    },
    market: {
      best_bid: input.bestBid,
      best_ask: input.bestAsk,
      fused: input.fused,
    },
    speci: {
      speci_count: Math.max(0, Math.floor(risk.speciCount ?? 0)),
      count_threshold: Math.max(1, Math.floor(risk.countThreshold ?? 1)),
      is_bucket_shift: Boolean(risk.isBucketShift),
      previous_prediction_c: finite(risk.previousPredictionC),
      current_prediction_c: finite(risk.currentPredictionC),
      trigger_type: risk.triggerType ?? risk.type.toUpperCase(),
      latest_report: risk.latestReport,
      risk_type: risk.type,
      trigger_reason: risk.reason,
      frozen_facts: risk.frozenFacts ?? {},
    },
  }
}

export async function decideSpeciFuse(
  input: SpeciFuseDecisionInput,
  requestId: string,
): Promise<FuseDecision> {
  return decidePositionRisk({
    stationIcao: input.stationIcao,
    cityName: input.cityName,
    localDate: input.localDate,
    bucketLabel: input.bucketLabel,
    marketEndAt: input.marketEndAt,
    bestBid: input.bestBid,
    bestAsk: input.bestAsk,
    fused: input.fused,
    position: input.position,
    risk: {
      type: 'speci_impact',
      reason: input.assessment.reason ?? 'SPECI 冲击风险',
      latestReport: input.latestReport,
      speciCount: input.assessment.speciCount,
      countThreshold: input.countThreshold,
      isBucketShift: input.assessment.cause === 'model_bucket_shift',
      previousPredictionC: finite(input.assessment.previousInference?.predicted_tmax_c),
      currentPredictionC: finite(input.assessment.currentInference?.predicted_tmax_c),
      triggerType: input.assessment.currentInference?.trigger_type ?? 'SPECI_NEW',
      frozenFacts: { assessment: input.assessment },
    },
  }, requestId)
}

export async function decidePositionRisk(
  input: PositionRiskDecisionInput,
  requestId: string,
): Promise<FuseDecision> {
  const request = buildPositionRiskDecisionRequest(input, requestId)
  try {
    return await submitFuseDecision(request)
  } catch (error) {
    // The weather-agent already fails safe to exit after bounded reconnects,
    // but a transport-level failure here must still protect the position.
    const message = error instanceof Error ? error.message : String(error)
    return {
      action: 'exit',
      reason: `熔断决策请求失败，按兜底规则退出：${message}`,
      recheck_in_minutes: null,
    }
  }
}
