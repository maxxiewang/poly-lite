import { submitFuseDecision, type FuseDecision, type FuseDecisionRequest } from '@/services/weather-agent/weather-agent-client'
import type { PolymarketCurrentPosition } from './polymarket-position-client'
import type { SpeciImpactAssessment } from './speci-impact'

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
  const { assessment, position } = input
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

export async function decideSpeciFuse(
  input: SpeciFuseDecisionInput,
  requestId: string,
): Promise<FuseDecision> {
  const request = buildFuseDecisionRequest(input, requestId)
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
