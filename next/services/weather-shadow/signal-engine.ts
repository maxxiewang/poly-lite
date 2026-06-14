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
  const wasPrepriced = input.newYesLookback != null && input.newYesLookback > config.maxPriorNewYes
  const wasFlatHigh = input.priorNewYesMax != null && input.newYesLookback != null && input.priorNewYesMax >= config.minCurrentPrice

  const reasons: string[] = []
  const conditions = [
    {
      ok: newYesNow >= config.minCurrentPrice,
      reason: `new_yes_current=${newYesNow.toFixed(2)}`,
    },
    {
      ok: oldNoNow >= config.minCurrentPrice,
      reason: `old_no_current=${oldNoNow.toFixed(2)}`,
    },
    {
      ok: newYesRise != null && oldNoRise != null && newYesRise >= config.minNewYesRise && oldNoRise >= config.minOldNoRise,
      reason: `new_yes_rise=${newYesRise?.toFixed(2) ?? 'na'} old_no_rise=${oldNoRise?.toFixed(2) ?? 'na'}`,
    },
    {
      ok: input.newYesLookback != null && input.newYesLookback <= config.maxPriorNewYes && simulatedEntryPrice <= config.maxChasePrice,
      reason: `new_yes_lookback=${input.newYesLookback?.toFixed(2) ?? 'na'} entry=${simulatedEntryPrice.toFixed(2)}`,
    },
  ]

  conditions.forEach((condition) => {
    if (condition.ok) reasons.push(condition.reason)
  })

  if (!conditions.every((condition) => condition.ok)) return null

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
    score: 100,
    reasons,
    snapshot: input.snapshot,
  }
}
