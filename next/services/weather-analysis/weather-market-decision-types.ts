export type WeatherMarketNwpInput = {
  label: string
  freshness?: string | null
  hourly?: Array<{
    localTime: string
    temperatureC: number | null
    cloudCoverPct?: number | null
    precipitationMm?: number | null
    relativeHumidityPct?: number | null
    dewPointC?: number | null
    windSpeedKph?: number | null
    windDirectionDeg?: number | null
    windGustKph?: number | null
    pressureMslHpa?: number | null
  }>
}

export type WeatherMarketLine = {
  marketId?: string | null
  eventTitle?: string | null
  label: string
  question?: string | null
  yesAssetId?: string | null
  noAssetId?: string | null
  yesPrice?: number | null
  noPrice?: number | null
  lastTradePrice?: number | null
  yesBestAsk?: number | null
  volume?: number | null
  liquidity?: number | null
  acceptingOrders?: boolean | null
  updatedAt?: string | null
}

export type WeatherMarketDecisionResult = {
  weatherState?: {
    observedTrend: string
    dominantMechanism: string
    mechanismStatus: string
    tafSignal: string
    nwpSignal: string
    relativeBias: string
    evidence: string[]
  }
  terminalForecast?: {
    expectedPeakTimeLocal: string
    expectedPeakRangeC: [number | null, number | null]
    bucketProbabilities: Array<{
      bucket: string
      probabilityPct: number
    }>
    mainScenario: string
    alternativeScenario: string
  }
  analysis: {
    weatherSummary: string
    expectedPeakRangeC: [number | null, number | null]
    likelyBuckets: string[]
    marketSummary: string
    keyEvidence: string[]
    risks: string[]
  }
  investmentCase?: {
    opportunityClass: 'HIGH_PROBABILITY' | 'INFORMATION_EDGE' | 'ASYMMETRIC_VALUE' | 'CONDITIONAL_SETUP' | 'NONE'
    thesisType: 'CONSENSUS_CONFIRMATION' | 'OBSERVATION_EDGE' | 'FORECAST_DIVERGENCE' | 'PRICE_ASYMMETRY' | 'TRIGGER_SETUP' | 'NONE'
    bucket: string
    side: 'YES' | 'NO' | null
    estimatedProbabilityRangePct: [number | null, number | null]
    executablePriceCents: number | null
    edgeRangePct: [number | null, number | null]
    whyNow: string
    catalyst: string
    invalidation: string
  }
  decision: {
    action: 'TRADE' | 'WATCH' | 'NO_TRADE'
    confidence: 'high' | 'medium' | 'low'
    summary: string
    recheckWhen: string
  }
  trade: {
    bucket: string
    side: 'YES' | 'NO'
    buyPriceCents: number | null
    reason: string
  } | null
  analyzedAt: string
  modelName: string
  source: 'llm' | 'fallback'
  inputCounts: {
    metar: number
    taf: number
    nwp: number
    market: number
  }
}

export type WeatherMarketDecisionRequest = {
  cityId: number
  metarRaw: string[]
  tafRaw: string[]
  nwpData: WeatherMarketNwpInput[]
  marketLines: WeatherMarketLine[]
}

export type WeatherMarketDecisionResponse = {
  success: boolean
  data?: WeatherMarketDecisionResult
  error?: string
  detail?: string
}
