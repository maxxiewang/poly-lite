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
  earlyMinFastRise: number
  earlyMinBurstRise: number
  minNewYesConfirmPrice: number
  minNewYesConfirmRise: number
  minFastRise: number
  minBurstRise: number
  minNewYesRise: number
  minOldYesFall: number
  minOldNoRise: number
  maxPriorNewYes: number
  minOldYesHistoryMedian30m: number
  minOldYesHistorySampleCount30m: number
  minScoreToLog: number
  flashCrashMaxChasePrice: number
  flashCrashMinYesLookback: number
  flashCrashFastNoMidRiseMin: number
  flashCrashFast30NoMidRiseMin: number
}

export const defaultWeatherShadowSignalConfig: WeatherShadowSignalConfig = {
  maxNotionalUsd: 1,
  maxChasePrice: 0.85,
  earlyMaxChasePrice: 0.8,
  maxSignalBid: 0.9,
  minCurrentPrice: 0.55,
  earlyMinOldNoPrice: 0.45,
  earlyMinNewYesPrice: 0.4,
  earlyMinRise: 0.3,
  earlyMinFastRise: 0.3,
  earlyMinBurstRise: 0.3,
  minNewYesConfirmPrice: 0.5,
  minNewYesConfirmRise: 0.05,
  minFastRise: 0.3,
  minBurstRise: 0.3,
  minNewYesRise: 0.3,
  minOldYesFall: 0.2,
  minOldNoRise: 0.3,
  maxPriorNewYes: 0.65,
  minOldYesHistoryMedian30m: 0.55,
  minOldYesHistorySampleCount30m: 20,
  minScoreToLog: 70,
  flashCrashMaxChasePrice: 0.9,
  flashCrashMinYesLookback: 0.1,
  flashCrashFastNoMidRiseMin: 0.4,
  flashCrashFast30NoMidRiseMin: 0.3,
}

export type WeatherShadowFlashCrashStrategy =
  | 'no_mid_fast_rise'
  | 'no_mid_fast_rise_30'
  | 'no_mid_fast_reverse_yes_40'
  | 'no_mid_fast_reverse_yes_30'

export type FlashWindowFrame = {
  windowSeconds: 3 | 5 | 10 | 15 | 20
  current: {
    yesBid: number | null
    yesAsk: number | null
    noBid: number | null
    noAsk: number | null
  }
  lookback: {
    yesBid: number | null
    yesAsk: number | null
    noBid: number | null
    noAsk: number | null
  }
  rollingNoMidRise?: {
    from: number
    now: number
    rise: number
    fromAt: string
    nowAt: string
    fromBid: number
    fromAsk: number
    nowBid: number
    nowAsk: number
    bidRise: number
    askRise: number
    elapsedMs: number
    yesFromBid?: number | null
    yesFromAsk?: number | null
    yesFromAt?: string | null
    yesNowBid?: number | null
    yesNowAsk?: number | null
    yesNowAt?: string | null
  } | null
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
  oldNoLookback15s?: number | null
  newYesLookback15s?: number | null
  oldNoLookback5s?: number | null
  newYesLookback5s?: number | null
  priorNewYesMax: number | null
  oldYesHistoryMedian30m: number | null
  oldYesHistorySampleCount30m: number
  crossAgeSeconds: number | null
  snapshot: unknown
}

export type WeatherShadowFlashCrashEvaluationInput = {
  signalKey: string
  cityName: string
  cityId?: number | null
  eventId: string
  eventSlug: string
  eventTitle: string
  line: WeatherShadowLineState
  frame: FlashWindowFrame
  nextNoBid: number | null
  isEffectiveLowestLine: boolean
  windowSeconds: 3 | 5 | 10 | 15 | 20
  snapshot: unknown
}

function diff(current: number | null, previous: number | null) {
  return current == null || previous == null ? null : current - previous
}

function fall(current: number | null, previous: number | null) {
  return current == null || previous == null ? null : previous - current
}

function bestMomentum(
  windows: Array<{ window: '5s' | '15s' | '35s'; oldNoRise: number | null; newYesRise: number | null; threshold: number; strict?: boolean }>,
) {
  return windows.find((item) => {
    const oldNoOk = item.oldNoRise != null && (item.strict ? item.oldNoRise > item.threshold : item.oldNoRise >= item.threshold)
    const newYesOk = item.newYesRise != null && (item.strict ? item.newYesRise > item.threshold : item.newYesRise >= item.threshold)
    return oldNoOk || newYesOk
  }) ?? null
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
  const oldNoRise15s = diff(oldNoNow, input.oldNoLookback15s ?? null)
  const newYesRise15s = diff(newYesNow, input.newYesLookback15s ?? null)
  const oldNoRise5s = diff(oldNoNow, input.oldNoLookback5s ?? null)
  const newYesRise5s = diff(newYesNow, input.newYesLookback5s ?? null)
  const simulatedEntryPrice = input.oldLine.noAsk ?? oldNoNow
  const wasPrepriced = input.oldNoLookback != null && input.oldNoLookback > config.maxPriorNewYes
  const wasFlatHigh = input.priorNewYesMax != null && input.newYesLookback != null && input.priorNewYesMax >= config.minCurrentPrice
  const hasMomentumSample = [oldNoRise, newYesRise, oldNoRise15s, newYesRise15s, oldNoRise5s, newYesRise5s].some((value) => value != null)
  if (!hasMomentumSample) return null
  const formalMomentum = bestMomentum([
    { window: '5s', oldNoRise: oldNoRise5s, newYesRise: newYesRise5s, threshold: config.minBurstRise, strict: true },
    { window: '15s', oldNoRise: oldNoRise15s, newYesRise: newYesRise15s, threshold: config.minFastRise, strict: true },
    { window: '35s', oldNoRise, newYesRise, threshold: config.minOldNoRise, strict: true },
  ])
  const earlyMomentum = bestMomentum([
    { window: '5s', oldNoRise: oldNoRise5s, newYesRise: newYesRise5s, threshold: config.earlyMinBurstRise, strict: true },
    { window: '15s', oldNoRise: oldNoRise15s, newYesRise: newYesRise15s, threshold: config.earlyMinFastRise, strict: true },
    { window: '35s', oldNoRise, newYesRise, threshold: config.earlyMinRise, strict: true },
  ])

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
      ok: Boolean(formalMomentum),
      reason: `momentum_window=${formalMomentum?.window ?? 'na'} new_yes_rise=${formalMomentum?.newYesRise?.toFixed(2) ?? 'na'} old_no_rise=${formalMomentum?.oldNoRise?.toFixed(2) ?? 'na'}`,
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
      ok: Boolean(earlyMomentum),
      reason: `early_momentum_window=${earlyMomentum?.window ?? 'na'} new_yes_rise=${earlyMomentum?.newYesRise?.toFixed(2) ?? 'na'} old_no_rise=${earlyMomentum?.oldNoRise?.toFixed(2) ?? 'na'}`,
    },
    {
      ok: simulatedEntryPrice <= config.earlyMaxChasePrice,
      reason: `early_entry=${simulatedEntryPrice.toFixed(2)}`,
    },
  ]
  const oldYesHistoryOk =
    input.oldYesHistorySampleCount30m >= config.minOldYesHistorySampleCount30m &&
    input.oldYesHistoryMedian30m != null &&
    input.oldYesHistoryMedian30m >= config.minOldYesHistoryMedian30m
  const historyCondition = {
    ok: oldYesHistoryOk,
    reason: `old_yes_history_30m_median=${input.oldYesHistoryMedian30m?.toFixed(2) ?? 'na'} samples=${input.oldYesHistorySampleCount30m}`,
  }
  formalConditions.push(historyCondition)
  earlyConditions.push(historyCondition)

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
    oldYesHistoryMedian30m: input.oldYesHistoryMedian30m,
    oldYesHistorySampleCount30m: input.oldYesHistorySampleCount30m,
    oldYesHistoryRequiredCount30m: config.minOldYesHistorySampleCount30m,
    wasPrepriced,
    wasFlatHigh,
    simulatedEntryPrice,
    maxNotionalUsd: config.maxNotionalUsd,
    score: isFormal ? 100 : 70,
    reasons,
    snapshot: input.snapshot,
  }
}

export function evaluateWeatherShadowFlashCrashLine(
  input: WeatherShadowFlashCrashEvaluationInput,
  config: WeatherShadowSignalConfig = defaultWeatherShadowSignalConfig,
  strategy: WeatherShadowFlashCrashStrategy,
): WeatherShadowSignalInput | null {
  const yesNow = input.frame.current.yesBid
  const yesAskNow = input.frame.current.yesAsk
  const noNow = input.frame.current.noBid
  const noAskNow = input.frame.current.noAsk
  const entry = input.frame.current.noAsk
  if (noNow == null) return null

  const noBidRise = input.frame.lookback.noBid == null ? null : noNow - input.frame.lookback.noBid
  const conditions = [
    {
      ok:
        input.frame.rollingNoMidRise != null &&
        input.frame.rollingNoMidRise.rise >=
          (strategy === 'no_mid_fast_rise_30' || strategy === 'no_mid_fast_reverse_yes_30'
            ? config.flashCrashFast30NoMidRiseMin
            : config.flashCrashFastNoMidRiseMin),
      reason: `flash_no_mid_fast_rise_${input.windowSeconds}s from=${input.frame.rollingNoMidRise?.from.toFixed(2) ?? 'na'} now=${input.frame.rollingNoMidRise?.now.toFixed(2) ?? 'na'} rise=${input.frame.rollingNoMidRise?.rise.toFixed(2) ?? 'na'} from_at=${input.frame.rollingNoMidRise?.fromAt ?? 'na'} now_at=${input.frame.rollingNoMidRise?.nowAt ?? 'na'}`,
    },
    {
      ok: input.isEffectiveLowestLine,
      reason: `flash_is_lowest_line=${input.isEffectiveLowestLine ? 'true' : 'false'}`,
    },
  ]
  if (!conditions.every((condition) => condition.ok)) return null

  const reasons = conditions.map((condition) => condition.reason)
  reasons.unshift('signal_type=flash_crash')
  reasons.push(`flash_strategy=${strategy}`)
  reasons.push(`flash_window=${input.windowSeconds}s`)
  reasons.push(`flash_entry=${entry == null ? 'na' : entry.toFixed(2)}`)
  const noSpread = noAskNow == null ? null : noAskNow - noNow
  reasons.push(`flash_no_mid_fast_rise=${input.frame.rollingNoMidRise?.rise.toFixed(2) ?? 'na'}`)
  reasons.push(`flash_yes_ask=${yesAskNow == null ? 'na' : yesAskNow.toFixed(2)}`)
  reasons.push(`flash_yes_bid=${input.frame.current.yesBid == null ? 'na' : input.frame.current.yesBid.toFixed(2)}`)
  reasons.push(`flash_no_spread=${noSpread?.toFixed(2) ?? 'na'}`)
  reasons.push(
    `flash_no_bid_rise_${input.windowSeconds}s from=${input.frame.lookback.noBid?.toFixed(2) ?? 'na'} now=${noNow.toFixed(2)} rise=${noBidRise?.toFixed(2) ?? 'na'}`,
  )

  return {
    signalKey: `${input.signalKey}:flash_crash:${strategy}:${input.windowSeconds}s`,
    cityName: input.cityName,
    cityId: input.cityId ?? null,
    eventId: input.eventId,
    eventSlug: input.eventSlug,
    eventTitle: input.eventTitle,
    oldLineLabel: input.line.label,
    newLineLabel: input.line.label,
    oldTempC: input.line.tempC,
    newTempC: input.line.tempC,
    oldYesAssetId: input.line.yesAssetId,
    oldNoAssetId: input.line.noAssetId,
    newYesAssetId: input.line.yesAssetId,
    newNoAssetId: input.line.noAssetId,
    oldYesNow: yesNow,
    oldNoNow: noNow,
    newYesNow: yesNow,
    newNoNow: noNow,
    oldYesLookback: input.frame.lookback.yesBid,
    oldNoLookback: input.frame.lookback.noBid,
    newYesLookback: input.frame.lookback.yesBid,
    newNoLookback: null,
    oldYesFall: null,
    oldNoRise: noBidRise,
    newYesRise: null,
    crossAgeSeconds: null,
    oldYesHistoryMedian30m: null,
    oldYesHistorySampleCount30m: 0,
    oldYesHistoryRequiredCount30m: 0,
    wasPrepriced: false,
    wasFlatHigh: false,
    simulatedEntryPrice: entry,
    maxNotionalUsd: config.maxNotionalUsd,
    score: 100,
    reasons,
    snapshot: input.snapshot,
  }
}
