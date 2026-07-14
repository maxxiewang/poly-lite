export type WeatherShadowManualLabel =
  | 'true_switch'
  | 'fake_switch'
  | 'too_late'
  | 'flat_already'
  | 'bad_liquidity'
  | 'unclear'

export type WeatherShadowSignalStatus = 'candidate' | 'paper_open' | 'paper_done' | 'ignored'

export type WeatherShadowOrderStatus = 'skipped' | 'pending' | 'submitted' | 'failed'

export type WeatherShadowLineState = {
  label: string
  tempC: number
  marketId: string
  yesAssetId: string
  noAssetId: string
  yesBid: number | null
  yesAsk: number | null
  yesPrice: number | null
  noBid: number | null
  noAsk: number | null
  noPrice: number | null
}

export type WeatherShadowSignalInput = {
  signalKey: string
  cityName: string
  cityId?: number | null
  eventId: string
  eventSlug: string
  eventTitle: string
  oldLineLabel: string
  newLineLabel: string
  oldTempC: number | null
  newTempC: number | null
  oldYesAssetId: string
  oldNoAssetId: string
  newYesAssetId: string
  newNoAssetId?: string | null
  oldYesNow: number | null
  oldNoNow: number | null
  newYesNow: number | null
  newNoNow?: number | null
  oldYesLookback: number | null
  oldNoLookback: number | null
  newYesLookback: number | null
  newNoLookback?: number | null
  oldYesFall: number | null
  oldNoRise: number | null
  newYesRise: number | null
  crossAgeSeconds: number | null
  oldYesHistoryMedian30m: number | null
  oldYesHistorySampleCount30m: number
  oldYesHistoryRequiredCount30m: number
  wasPrepriced: boolean
  wasFlatHigh: boolean
  simulatedEntryPrice: number | null
  maxNotionalUsd: number
  score: number
  reasons: string[]
  snapshot: unknown
  triggeredAt?: string
}

export type WeatherShadowRejectedInput = {
  rejectedKey: string
  cityName: string
  eventSlug: string
  oldLineLabel: string
  newLineLabel: string
  score: number
  passed: number
  total: number
  reasons: string[]
  missing: string[]
  snapshot: unknown
  rejectedAt?: string
}

export type WeatherShadowFollowupInput = {
  signalId: number
  secondsAfter: number
  checkedAt?: string
  oldYesPrice: number | null
  oldNoPrice: number | null
  newYesPrice: number | null
  newNoPrice: number | null
  exitBidPrice: number | null
  paperPnl: number | null
  snapshot: unknown
}

export type WeatherShadowOrderInput = {
  signalId: number
  signalKey: string
  signalType: 'early' | 'formal' | 'flash_crash' | 'unknown'
  cityName: string
  eventSlug: string
  oldLineLabel: string
  newLineLabel: string
  tokenId: string
  side: 'BUY' | 'SELL'
  outcome: 'YES' | 'NO'
  orderType: string
  status: WeatherShadowOrderStatus
  notionalUsd: number
  maxSpendUsd: number
  priceCap: number | null
  observedAsk: number | null
  reason: string | null
  response: unknown
  error: string | null
  attemptedAt?: string
}

export type WeatherShadowReverseYesOrderLeg = 'entry_buy' | 'exit_sell'
export type WeatherShadowReverseYesOrderStatus = 'pending' | 'live' | 'filled' | 'cancelled' | 'failed'

export type WeatherShadowReverseYesOrderInput = {
  signalId: number
  parentOrderId?: number | null
  leg: WeatherShadowReverseYesOrderLeg
  exchangeOrderId: string | null
  tokenId: string
  side: 'BUY' | 'SELL'
  limitPrice: number
  requestedShares: number
  filledShares?: number
  averageFillPrice?: number | null
  status: WeatherShadowReverseYesOrderStatus
  cancelRequestedAt?: string | null
  response?: unknown
  error?: string | null
}

export type FlashTradeConfirmationStatus = 'pending' | 'confirmed' | 'unconfirmed'

export type FlashTradeConfirmationInput = {
  signalId: number
  status: FlashTradeConfirmationStatus
  targetNoPrice: number | null
  targetYesPrice: number | null
  priceBand: number
  minNotional: number
  preWindowJson: unknown
  postWindowJson?: unknown
  matchedTradesJson: unknown
  checkedAt?: string | null
}

export type WeatherShadowRuntimeStatus = {
  enabled: boolean
  startedAt: string | null
  lastHeartbeatAt: string | null
  lastError: string | null
  details?: WeatherShadowRuntimeDetails
}

export type WeatherShadowVolatileMarket = {
  city: string
  eventSlug: string
  line: string
  range: number
  lowBid: number
  highBid: number
  matchedRules: string[]
  windowStartAt: string
  windowEndAt: string
  detectedAt: string
  yesBid: number | null
  yesAsk: number | null
  noBid: number | null
  noAsk: number | null
}

export type WeatherShadowRuntimeDetails = {
  regions: string[]
  switchEngineEnabled: boolean
  wsStatus: 'idle' | 'connecting' | 'open' | 'closed' | 'error'
  lastDiscoveryAt: string | null
  discoveredCityCount: number
  localActiveHoursEnabled: boolean
  skippedInactiveLocalTimeCityCount: number
  skippedInactiveLocalTimeCities: string[]
  discoveredGroupCount: number
  subscribedAssetCount: number
  lastWsOpenAt: string | null
  lastWsMessageAt: string | null
  wsMessageCount: number
  evaluatedPairCount: number
  trailingEvaluateCount: number
  armedPairCount: number
  missingLookbackCount: number
  belowScoreCount: number
  signalCount: number
  lastSignalAt: string | null
  lastEvalSummaryAt: string | null
  lastSnapshotAt: string | null
  snapshotAssetCount: number
  topRejected: Array<{
    city: string
    eventSlug: string
    oldLine: string
    newLine: string
    score: number
    passed: number
    total: number
    reasons: string[]
    missing: string[]
  }>
  flashCrashLineCount?: number
  flashCrashYesVolatileCount?: number
  flashCrashYesVolatile?: WeatherShadowVolatileMarket[]
  flashCrashNoVolatileCount?: number
  flashCrashNoVolatile?: WeatherShadowVolatileMarket[]
}
