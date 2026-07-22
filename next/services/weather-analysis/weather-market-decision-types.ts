export type WeatherMarketMetarInput = {
  observedAtUtc?: string | null
  observedAtLocal?: string | null
  temperatureC?: number | null
  dewpointC?: number | null
  spreadC?: number | null
  rawText?: string | null
}

export type WeatherMarketTafInput = {
  issueAtUtc?: string | null
  issueAtLocal?: string | null
  validFromLocal?: string | null
  validToLocal?: string | null
  rawText?: string | null
}

export type WeatherMarketNwpInput = {
  label: string
  freshness?: string | null
  hourly?: Array<{ localTime: string; temperatureC: number | null }>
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
  weatherView: {
    summary: string
    expectedPeakRangeC: [number | null, number | null]
    likelyBuckets: string[]
    keyEvidence: string[]
    mainUncertainties: string[]
  }
  marketView: {
    summary: string
    opportunity: {
      bucket: string
      side: 'YES' | 'NO'
      buyPriceCents: number | null
      reason: string
    } | null
  }
  decision: {
    action: 'TRADE' | 'WATCH' | 'NO_TRADE'
    confidence: 'high' | 'medium' | 'low'
    reason: string
    recheckWhen: string
  }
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
  metarRows: WeatherMarketMetarInput[]
  tafRows: WeatherMarketTafInput[]
  nwpModels: WeatherMarketNwpInput[]
  marketLines: WeatherMarketLine[]
}

export type WeatherMarketDecisionResponse = {
  success: boolean
  data?: WeatherMarketDecisionResult
  error?: string
  detail?: string
}
