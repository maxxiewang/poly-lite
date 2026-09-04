import { submitCityFuseDecision, type CityFuseDecision, type CityFuseDecisionRequest } from '@/services/weather-agent/weather-agent-client'
import type { SpeciImpactAssessment } from './speci-impact'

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
  const { assessment } = input
  return {
    request_id: requestId,
    station: input.stationIcao,
    city_name: input.cityName,
    local_date: input.localDate,
    speci: {
      speci_count: assessment.speciCount,
      count_threshold: input.countThreshold,
      is_bucket_shift: assessment.cause === 'model_bucket_shift',
      previous_prediction_c: finite(assessment.previousInference?.predicted_tmax_c),
      current_prediction_c: finite(assessment.currentInference?.predicted_tmax_c),
      trigger_type: assessment.currentInference?.trigger_type ?? 'SPECI_NEW',
      latest_report: input.latestReport,
    },
  }
}

export async function decideCityFuse(
  input: CityFuseDecisionInput,
  requestId: string,
): Promise<CityFuseDecision> {
  const request = buildCityFuseDecisionRequest(input, requestId)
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
