import type { WeatherShadowLineState, WeatherShadowSignalInput } from './types'

export type WeatherShadowSignalConfig = {
  maxNotionalUsd: number
  maxChasePrice: number
  earlyMaxChasePrice: number
  maxSignalBid: number
  minCurrentPrice: number
  earlyMinOldNoPrice: number
  earlyMinNewYesPrice: number
  earlyMinRise: number
  minNewYesConfirmPrice: number
  minNewYesConfirmRise: number
  minNewYesRise: number
  minOldYesFall: number
  minOldNoRise: number
  maxPriorNewYes: number
  minScoreToLog: number
}

export const defaultWeatherShadowSignalConfig: WeatherShadowSignalConfig = {
  maxNotionalUsd: 1,
  maxChasePrice: 0.85,
  earlyMaxChasePrice: 0.8,
  maxSignalBid: 0.9,
  minCurrentPrice: 0.55,
  earlyMinOldNoPrice: 0.45,
  earlyMinNewYesPrice: 0.4,
  earlyMinRise: 0.1,
  minNewYesConfirmPrice: 0.5,
  minNewYesConfirmRise: 0.05,
  minNewYesRise: 0.15,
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
  const simulatedEntryPrice = input.oldLine.noAsk ?? oldNoNow
  const wasPrepriced = input.oldNoLookback != null && input.oldNoLookback > config.maxPriorNewYes
  const wasFlatHigh = input.priorNewYesMax != null && input.newYesLookback != null && input.priorNewYesMax >= config.minCurrentPrice
  const hasMomentumSample = oldNoRise != null || newYesRise != null
  if (!hasMomentumSample) return null

  const formalConditions = [
    {
      ok: oldNoNow >= config.minCurrentPrice,
      reason: `old_no_current=${oldNoNow.toFixed(2)}`,
    },
    {
      ok: newYesNow >= config.minNewYesConfirmPrice && (newYesRise == null || newYesRise >= config.minNewYesConfirmRise),
      reason: `new_yes_confirm=${newYesNow.toFixed(2)} new_yes_rise=${newYesRise?.toFixed(2) ?? 'na'}`,
    },
    {
      ok:
        (oldNoRise != null && oldNoRise >= config.minOldNoRise) ||
        (newYesRise != null && newYesRise >= config.minNewYesRise),
      reason: `new_yes_rise=${newYesRise?.toFixed(2) ?? 'na'} old_no_rise=${oldNoRise?.toFixed(2) ?? 'na'}`,
    },
    {
      ok: simulatedEntryPrice <= config.maxChasePrice,
      reason: `entry=${simulatedEntryPrice.toFixed(2)}`,
    },
  ]

  const earlyConditions = [
    {
      ok: oldNoNow >= config.earlyMinOldNoPrice,
      reason: `early_old_no_current=${oldNoNow.toFixed(2)}`,
    },
    {
      ok: newYesNow >= config.earlyMinNewYesPrice,
      reason: `early_new_yes_current=${newYesNow.toFixed(2)}`,
    },
    {
      ok:
        (oldNoRise != null && oldNoRise >= config.earlyMinRise) ||
        (newYesRise != null && newYesRise >= config.earlyMinRise),
      reason: `early_rise new_yes_rise=${newYesRise?.toFixed(2) ?? 'na'} old_no_rise=${oldNoRise?.toFixed(2) ?? 'na'}`,
    },
    {
      ok: simulatedEntryPrice <= config.earlyMaxChasePrice,
      reason: `early_entry=${simulatedEntryPrice.toFixed(2)}`,
    },
  ]

  const isFormal = formalConditions.every((condition) => condition.ok)
  const isEarly = earlyConditions.every((condition) => condition.ok)
  if (!isFormal && !isEarly) return null

  const reasons = (isFormal ? formalConditions : earlyConditions)
    .filter((condition) => condition.ok)
    .map((condition) => condition.reason)
  reasons.unshift(`signal_type=${isFormal ? 'formal' : 'early'}`)

  return {
    signalKey: `${input.signalKey}:${isFormal ? 'formal' : 'early'}`,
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
    score: isFormal ? 100 : 70,
    reasons,
    snapshot: input.snapshot,
  }
}
