import type { WeatherShadowLineState, WeatherShadowSignalInput } from './types'

export type WeatherShadowSignalConfig = {
  maxNotionalUsd: number
  maxChasePrice: number
  minCurrentPrice: number
  minNewYesRise: number
  minOldYesFall: number
  minOldNoRise: number
  maxPriorNewYes: number
  minScoreToLog: number
}

export const defaultWeatherShadowSignalConfig: WeatherShadowSignalConfig = {
  maxNotionalUsd: 1,
  maxChasePrice: 0.85,
  minCurrentPrice: 0.7,
  minNewYesRise: 0.25,
  minOldYesFall: 0.2,
  minOldNoRise: 0.2,
  maxPriorNewYes: 0.65,
  minScoreToLog: 70,
}

export type WeatherShadowLinePairEvaluationInput = {
  signalKey: string
  cityName: string
  cityId?: number | null
  eventId: string
  eventSlug: string
  eventTitle: string
  oldLine: WeatherShadowLineState
  newLine: WeatherShadowLineState
  oldYesLookback: number | null
  oldNoLookback: number | null
  newYesLookback: number | null
  newNoLookback?: number | null
  priorNewYesMax: number | null
  crossAgeSeconds: number | null
  snapshot: unknown
}

function diff(current: number | null, previous: number | null) {
  return current == null || previous == null ? null : current - previous
}

function fall(current: number | null, previous: number | null) {
  return current == null || previous == null ? null : previous - current
}

export function evaluateWeatherShadowLinePair(
  input: WeatherShadowLinePairEvaluationInput,
  config: WeatherShadowSignalConfig = defaultWeatherShadowSignalConfig,
): WeatherShadowSignalInput | null {
  const oldYesNow = input.oldLine.yesPrice
  const oldNoNow = input.oldLine.noPrice
  const newYesNow = input.newLine.yesPrice
  const newNoNow = input.newLine.noPrice
  if (oldYesNow == null || oldNoNow == null || newYesNow == null) return null

  const oldYesFall = fall(oldYesNow, input.oldYesLookback)
  const oldNoRise = diff(oldNoNow, input.oldNoLookback)
  const newYesRise = diff(newYesNow, input.newYesLookback)
  const simulatedEntryPrice = input.newLine.yesAsk ?? newYesNow
  const wasPrepriced = input.priorNewYesMax != null && input.priorNewYesMax > config.maxPriorNewYes
  const wasFlatHigh = input.priorNewYesMax != null && input.newYesLookback != null && input.priorNewYesMax >= config.minCurrentPrice

  let score = 0
  const reasons: string[] = []

  if (newYesNow >= config.minCurrentPrice) {
    score += 15
    reasons.push(`new_yes_current=${newYesNow.toFixed(2)}`)
  }
  if (oldNoNow >= config.minCurrentPrice) {
    score += 15
    reasons.push(`old_no_current=${oldNoNow.toFixed(2)}`)
  }
  if (newYesNow > oldYesNow) {
    score += 15
    reasons.push('new_yes_crossed_above_old_yes')
  }
  if (newYesRise != null && newYesRise >= config.minNewYesRise) {
    score += 15
    reasons.push(`new_yes_rise=${newYesRise.toFixed(2)}`)
  }
  if (oldYesFall != null && oldYesFall >= config.minOldYesFall) {
    score += 15
    reasons.push(`old_yes_fall=${oldYesFall.toFixed(2)}`)
  }
  if (oldNoRise != null && oldNoRise >= config.minOldNoRise) {
    score += 15
    reasons.push(`old_no_rise=${oldNoRise.toFixed(2)}`)
  }
  if (!wasPrepriced) {
    score += 10
    reasons.push(`new_yes_not_prepriced_max=${input.priorNewYesMax?.toFixed(2) ?? 'na'}`)
  }
  if (simulatedEntryPrice <= config.maxChasePrice) {
    score += 10
    reasons.push(`entry_under_cap=${simulatedEntryPrice.toFixed(2)}`)
  } else {
    score -= 30
    reasons.push(`entry_too_high=${simulatedEntryPrice.toFixed(2)}`)
  }
  if (wasPrepriced) {
    score -= 20
    reasons.push(`new_yes_may_be_prepriced=${input.priorNewYesMax?.toFixed(2)}`)
  }
  if (wasFlatHigh) {
    score -= 15
    reasons.push('new_yes_flat_high_before_cross')
  }

  if (score < config.minScoreToLog) return null

  return {
    signalKey: input.signalKey,
    cityName: input.cityName,
    cityId: input.cityId ?? null,
    eventId: input.eventId,
    eventSlug: input.eventSlug,
    eventTitle: input.eventTitle,
    oldLineLabel: input.oldLine.label,
    newLineLabel: input.newLine.label,
    oldTempC: input.oldLine.tempC,
    newTempC: input.newLine.tempC,
    oldYesAssetId: input.oldLine.yesAssetId,
    oldNoAssetId: input.oldLine.noAssetId,
    newYesAssetId: input.newLine.yesAssetId,
    newNoAssetId: input.newLine.noAssetId,
    oldYesNow,
    oldNoNow,
    newYesNow,
    newNoNow,
    oldYesLookback: input.oldYesLookback,
    oldNoLookback: input.oldNoLookback,
    newYesLookback: input.newYesLookback,
    newNoLookback: input.newNoLookback ?? null,
    oldYesFall,
    oldNoRise,
    newYesRise,
    crossAgeSeconds: input.crossAgeSeconds,
    wasPrepriced,
    wasFlatHigh,
    simulatedEntryPrice,
    maxNotionalUsd: config.maxNotionalUsd,
    score,
    reasons,
    snapshot: input.snapshot,
  }
}
