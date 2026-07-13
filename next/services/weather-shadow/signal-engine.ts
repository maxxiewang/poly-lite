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
  flashCrashDualDropMinYesBidDropRatio: number
  flashCrashDualDropMinYesAskDropRatio: number
  flashCrashDualDropMinYesBidFall: number
  flashCrashDualDropMinYesAskFall: number
  flashCrashBidAskAmountMinDrop: number
  flashCrashNoBidAskRiseMinBidRise: number
  flashCrashNoBidAskRiseMinAskRise: number
  flashCrashNoBidAskRiseMinMidRise: number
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
  flashCrashDualDropMinYesBidDropRatio: 0.25,
  flashCrashDualDropMinYesAskDropRatio: 0.15,
  flashCrashDualDropMinYesBidFall: 0.1,
  flashCrashDualDropMinYesAskFall: 0.1,
  flashCrashBidAskAmountMinDrop: 0.15,
  flashCrashNoBidAskRiseMinBidRise: 0.1,
  flashCrashNoBidAskRiseMinAskRise: 0.1,
  flashCrashNoBidAskRiseMinMidRise: 0.15,
  flashCrashFastNoMidRiseMin: 0.4,
  flashCrashFast30NoMidRiseMin: 0.3,
}

export type WeatherShadowFlashCrashStrategy =
  | 'bid_ask_amount_drop'
  | 'no_bid_ask_rise'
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
  strategy: WeatherShadowFlashCrashStrategy = 'bid_ask_amount_drop',
): WeatherShadowSignalInput | null {
  const yesNow = input.frame.current.yesBid
  const yesAskNow = input.frame.current.yesAsk
  const noNow = input.frame.current.noBid
  const noAskNow = input.frame.current.noAsk
  const entry = input.frame.current.noAsk
  if (noNow == null) return null

  const yesFall = yesNow == null || input.frame.lookback.yesBid == null ? null : input.frame.lookback.yesBid - yesNow
  const yesDropRatio = yesFall == null || input.frame.lookback.yesBid == null || input.frame.lookback.yesBid <= 0 ? null : yesFall / input.frame.lookback.yesBid
  const yesAskFall = yesAskNow == null || input.frame.lookback.yesAsk == null ? null : input.frame.lookback.yesAsk - yesAskNow
  const yesAskDropRatio = yesAskFall == null || input.frame.lookback.yesAsk == null || input.frame.lookback.yesAsk <= 0 ? null : yesAskFall / input.frame.lookback.yesAsk
  const noBidRise = input.frame.lookback.noBid == null ? null : noNow - input.frame.lookback.noBid
  const noAskRise = noAskNow == null || input.frame.lookback.noAsk == null ? null : noAskNow - input.frame.lookback.noAsk
  const noMidNow = noAskNow == null ? null : (noNow + noAskNow) / 2
  const noMidLookback = input.frame.lookback.noBid == null || input.frame.lookback.noAsk == null ? null : (input.frame.lookback.noBid + input.frame.lookback.noAsk) / 2
  const noMidRise = noMidNow == null || noMidLookback == null ? null : noMidNow - noMidLookback
  const strategyConditions =
    strategy === 'bid_ask_amount_drop'
      ? [
          {
            ok: yesFall != null && yesFall >= config.flashCrashBidAskAmountMinDrop,
            reason: `flash_yes_drop_${input.windowSeconds}s from=${input.frame.lookback.yesBid?.toFixed(2) ?? 'na'} now=${yesNow?.toFixed(2) ?? 'na'} fall=${yesFall?.toFixed(2) ?? 'na'} ratio=${yesDropRatio?.toFixed(2) ?? 'na'}`,
          },
          {
            ok: yesAskFall != null && yesAskFall >= config.flashCrashBidAskAmountMinDrop,
            reason: `flash_yes_ask_drop_${input.windowSeconds}s from=${input.frame.lookback.yesAsk?.toFixed(2) ?? 'na'} now=${yesAskNow?.toFixed(2) ?? 'na'} fall=${yesAskFall?.toFixed(2) ?? 'na'} ratio=${yesAskDropRatio?.toFixed(2) ?? 'na'}`,
          },
        ]
      : strategy === 'no_bid_ask_rise'
        ? [
            {
              ok: noBidRise != null && noBidRise > config.flashCrashNoBidAskRiseMinBidRise,
              reason: `flash_no_bid_rise_${input.windowSeconds}s from=${input.frame.lookback.noBid?.toFixed(2) ?? 'na'} now=${noNow.toFixed(2)} rise=${noBidRise?.toFixed(2) ?? 'na'}`,
            },
            {
              ok: noAskRise != null && noAskRise > config.flashCrashNoBidAskRiseMinAskRise,
              reason: `flash_no_ask_rise_${input.windowSeconds}s from=${input.frame.lookback.noAsk?.toFixed(2) ?? 'na'} now=${noAskNow?.toFixed(2) ?? 'na'} rise=${noAskRise?.toFixed(2) ?? 'na'}`,
            },
            {
              ok: noMidRise != null && noMidRise >= config.flashCrashNoBidAskRiseMinMidRise,
              reason: `flash_no_mid_rise_${input.windowSeconds}s from=${noMidLookback?.toFixed(2) ?? 'na'} now=${noMidNow?.toFixed(2) ?? 'na'} rise=${noMidRise?.toFixed(2) ?? 'na'}`,
            },
          ]
        : strategy === 'no_mid_fast_rise' || strategy === 'no_mid_fast_rise_30' || strategy === 'no_mid_fast_reverse_yes_40' || strategy === 'no_mid_fast_reverse_yes_30'
          ? [
              {
                ok:
                  input.frame.rollingNoMidRise != null &&
                  input.frame.rollingNoMidRise.rise >=
                    (strategy === 'no_mid_fast_rise_30' || strategy === 'no_mid_fast_reverse_yes_30'
                      ? config.flashCrashFast30NoMidRiseMin
                      : config.flashCrashFastNoMidRiseMin),
                reason: `flash_no_mid_fast_rise_${input.windowSeconds}s from=${input.frame.rollingNoMidRise?.from.toFixed(2) ?? 'na'} now=${input.frame.rollingNoMidRise?.now.toFixed(2) ?? 'na'} rise=${input.frame.rollingNoMidRise?.rise.toFixed(2) ?? 'na'} from_at=${input.frame.rollingNoMidRise?.fromAt ?? 'na'} now_at=${input.frame.rollingNoMidRise?.nowAt ?? 'na'}`,
              },
            ]
        : [
          {
            ok: yesDropRatio != null && yesFall != null && yesDropRatio >= config.flashCrashDualDropMinYesBidDropRatio && yesFall > config.flashCrashDualDropMinYesBidFall,
            reason: `flash_yes_drop_${input.windowSeconds}s from=${input.frame.lookback.yesBid?.toFixed(2) ?? 'na'} now=${yesNow?.toFixed(2) ?? 'na'} fall=${yesFall?.toFixed(2) ?? 'na'} ratio=${yesDropRatio?.toFixed(2) ?? 'na'}`,
          },
          {
            ok: yesAskFall != null && yesAskDropRatio != null && yesAskDropRatio >= config.flashCrashDualDropMinYesAskDropRatio && yesAskFall > config.flashCrashDualDropMinYesAskFall,
            reason: `flash_yes_ask_drop_${input.windowSeconds}s from=${input.frame.lookback.yesAsk?.toFixed(2) ?? 'na'} now=${yesAskNow?.toFixed(2) ?? 'na'} fall=${yesAskFall?.toFixed(2) ?? 'na'} ratio=${yesAskDropRatio?.toFixed(2) ?? 'na'}`,
          },
        ]
  const conditions = [
    ...strategyConditions,
    ...(strategy === 'no_mid_fast_rise' || strategy === 'no_mid_fast_rise_30' || strategy === 'no_mid_fast_reverse_yes_40' || strategy === 'no_mid_fast_reverse_yes_30'
      ? []
      : [{
          ok: input.nextNoBid != null && noNow > input.nextNoBid,
          reason: `flash_next_no_bid_higher current=${noNow.toFixed(2)} next=${input.nextNoBid?.toFixed(2) ?? 'na'}`,
        }]),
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
  if (strategy === 'bid_ask_amount_drop') {
    const amountTier = yesFall == null || yesAskFall == null ? null : Math.min(yesFall, yesAskFall)
    reasons.push(`flash_bid_ask_amount_drop_min=${amountTier == null ? 'na' : amountTier.toFixed(2)}`)
    reasons.push(`flash_bid_ask_amount_drop_tier=${amountTier == null ? 'na' : amountTier >= 0.3 ? '30c' : amountTier >= 0.2 ? '20c' : '15c'}`)
  }
  const noSpread = noAskNow == null ? null : noAskNow - noNow
  if (strategy === 'no_bid_ask_rise') {
    reasons.push(`flash_no_bid_ask_rise_min=${Math.min(noBidRise ?? 0, noAskRise ?? 0).toFixed(2)}`)
    reasons.push(`flash_no_mid_rise=${noMidRise?.toFixed(2) ?? 'na'}`)
  }
  if (strategy === 'no_mid_fast_rise' || strategy === 'no_mid_fast_rise_30' || strategy === 'no_mid_fast_reverse_yes_40' || strategy === 'no_mid_fast_reverse_yes_30') {
    reasons.push(`flash_no_mid_fast_rise=${input.frame.rollingNoMidRise?.rise.toFixed(2) ?? 'na'}`)
  }
  reasons.push(`flash_yes_ask=${yesAskNow == null ? 'na' : yesAskNow.toFixed(2)}`)
  reasons.push(`flash_yes_bid=${input.frame.current.yesBid == null ? 'na' : input.frame.current.yesBid.toFixed(2)}`)
  reasons.push(`flash_no_spread=${noSpread?.toFixed(2) ?? 'na'}`)
  if (!reasons.some((reason) => reason.startsWith(`flash_yes_ask_drop_${input.windowSeconds}s `))) {
    reasons.push(
      `flash_yes_ask_drop_${input.windowSeconds}s from=${input.frame.lookback.yesAsk?.toFixed(2) ?? 'na'} now=${yesAskNow?.toFixed(2) ?? 'na'} fall=${yesAskFall?.toFixed(2) ?? 'na'} ratio=${yesAskDropRatio?.toFixed(2) ?? 'na'}`,
    )
  }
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
    oldYesFall: yesFall,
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
