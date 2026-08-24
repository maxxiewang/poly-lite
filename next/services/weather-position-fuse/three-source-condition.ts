import { threeWayTemperatureFloor, roundedTargetForBucket } from '@/services/model-agreement-trader/model-agreement-trader-worker'
import { parseTemperatureBucket } from '@/services/metar-trader/metar-temperature-state'

export const CONDITION_FUSE_CURRENT_PRICE_CUTOFF = 0.99

export function shouldSuppressConditionFuseForCurrentPrice(currentPrice: number | null) {
  return currentPrice != null
    && Number.isFinite(currentPrice)
    && currentPrice >= CONDITION_FUSE_CURRENT_PRICE_CUTOFF
}

export type ThreeSourceConditionResult = {
  status: 'supported' | 'invalid' | 'unknown'
  reason: string
  floorTemperatureC: number | null
  currentTargetTemperatureC: number | null
  marketFloorTemperature: number | null
  bucketUpperExclusive: number | null
  marketUnit: 'C' | 'F' | null
}

/**
 * A NO thesis remains supported when the conservative three-source floor is
 * above every temperature represented by the held bucket. A higher floor is
 * safer and must not be treated as invalid merely because T-1 moved upward.
 */
export function evaluateThreeSourceNoCondition(input: {
  bucketLabel: string
  wuForecastHighF: number | null
  tafTemperatureC: number | null
  modelPredictionC: number | null
}): ThreeSourceConditionResult {
  const floor = threeWayTemperatureFloor(input.wuForecastHighF, input.tafTemperatureC, input.modelPredictionC)
  const bucket = parseTemperatureBucket(input.bucketLabel)
  if (!floor || !bucket || !Number.isFinite(bucket.upperExclusive)) {
    return {
      status: 'unknown',
      reason: !floor ? '三源数据不完整' : !bucket ? '无法解析持仓温度档' : '无有限上界的温度档不能自动判断 NO 条件',
      floorTemperatureC: floor?.floorTemperatureC ?? null,
      currentTargetTemperatureC: floor?.targetTemperatureC ?? null,
      marketFloorTemperature: null,
      bucketUpperExclusive: bucket && Number.isFinite(bucket.upperExclusive) ? bucket.upperExclusive : null,
      marketUnit: bucket?.unit ?? null,
    }
  }

  const marketFloorTemperature = roundedTargetForBucket(floor.floorTemperatureC, bucket.unit)
  const invalid = marketFloorTemperature < bucket.upperExclusive
  return {
    status: invalid ? 'invalid' : 'supported',
    reason: invalid
      ? `当前三源下限 ${marketFloorTemperature}°${bucket.unit} 已进入或低于持仓档 ${input.bucketLabel}`
      : `当前三源下限 ${marketFloorTemperature}°${bucket.unit} 仍高于持仓档 ${input.bucketLabel}`,
    floorTemperatureC: floor.floorTemperatureC,
    currentTargetTemperatureC: floor.targetTemperatureC,
    marketFloorTemperature,
    bucketUpperExclusive: bucket.upperExclusive,
    marketUnit: bucket.unit,
  }
}
