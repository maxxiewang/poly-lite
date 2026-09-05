import { submitCityFuseDecision, type CityFuseDecision, type CityFuseDecisionRequest } from '@/services/weather-agent/weather-agent-client'
import type { SpeciImpactAssessment } from './speci-impact'
import type { PositionRiskType } from './speci-fuse-decision'

export type CityRiskDecisionInput = {
  stationIcao: string
  cityName: string
  localDate: string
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

export type CityFuseDecisionInput = {
  stationIcao: string
  cityName: string
  localDate: string
  countThreshold: number
  latestReport: string
  assessment: SpeciImpactAssessment
}

function finite(value: number | null | undefined) {
  return value != null && Number.isFinite(value) ? value : null
}

export function buildCityFuseDecisionRequest(
  input: CityFuseDecisionInput,
  requestId: string,
): CityFuseDecisionRequest {
  return buildCityRiskDecisionRequest({
    stationIcao: input.stationIcao,
    cityName: input.cityName,
    localDate: input.localDate,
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

export function buildCityRiskDecisionRequest(
  input: CityRiskDecisionInput,
  requestId: string,
): CityFuseDecisionRequest {
  const { risk } = input
  return {
    request_id: requestId,
    station: input.stationIcao,
    city_name: input.cityName,
    local_date: input.localDate,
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

export async function decideCityFuse(
  input: CityFuseDecisionInput,
  requestId: string,
): Promise<CityFuseDecision> {
  return decideCityRisk({
    stationIcao: input.stationIcao,
    cityName: input.cityName,
    localDate: input.localDate,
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

export async function decideCityRisk(
  input: CityRiskDecisionInput,
  requestId: string,
): Promise<CityFuseDecision> {
  const request = buildCityRiskDecisionRequest(input, requestId)
  try {
    return await submitCityFuseDecision(request)
  } catch (error) {
    // Fail safe to FUSE: a transport failure must not leave the city buying.
    const message = error instanceof Error ? error.message : String(error)
    return {
      action: 'fuse',
      reason: `城市熔断决策请求失败，按兜底规则熔断：${message}`,
      recheck_in_minutes: null,
    }
  }
}
