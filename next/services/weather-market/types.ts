import type { City } from '@/app/weatherlist/types'

export type WeatherMarketAlertKind =
  | 'surge'
  | 'drop'
  | 'breakout_70'
  | 'breakdown_70'
  | 'unlock_95'
  | 'locked_90'
  | 'wide_spread'
  | 'inactive'

export type WeatherMarketOutcomeSnapshot = {
  assetId: string
  marketId: string
  conditionId: string | null
  label: string
  question: string
  slug: string
  yesPrice: number | null
  bestBid: number | null
  bestAsk: number | null
  mid: number | null
  lastTradePrice: number | null
  currentPrice: number | null
  spread: number | null
  volume: number | null
  liquidity: number | null
  acceptingOrders: boolean
  active: boolean
  updatedAt: string | null
  lastWsAt: string | null
  firstSeenPrice: number | null
  changeSession: number | null
  change1m: number | null
  change5m: number | null
  jumpScore: number
  stabilityScore: number
  alertTags: WeatherMarketAlertKind[]
  history: Array<{
    t: string
    p: number
  }>
}

export type WeatherMarketCitySnapshot = {
  city: City
  eventFound: boolean
  eventId: string | null
  eventTitle: string | null
  eventSlug: string
  href: string
  status: 'active' | 'missing' | 'error'
  error: string | null
  outcomes: WeatherMarketOutcomeSnapshot[]
  chartOutcomes: WeatherMarketOutcomeSnapshot[]
  leader: WeatherMarketOutcomeSnapshot | null
  stableCandidate: boolean
  maxJumpScore: number
  updatedAt: string | null
}

export type WeatherMarketSnapshot = {
  success: boolean
  dateSlug: string
  generatedAt: string
  discoveryStatus: 'idle' | 'discovering' | 'ready' | 'error'
  wsStatus: 'idle' | 'connecting' | 'open' | 'closed' | 'error'
  wsError: string | null
  cityCount: number
  eventCount: number
  outcomeCount: number
  stableCandidateCount: number
  alertCount: number
  cities: WeatherMarketCitySnapshot[]
  alerts: Array<{
    id: string
    kind: WeatherMarketAlertKind
    cityName: string
    label: string
    price: number | null
    detail: string
    at: string
  }>
  error?: string
  detail?: string
}
