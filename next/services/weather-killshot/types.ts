import type { City } from '@/app/weatherlist/types'

export type KillshotRegion = 'asia' | 'europe' | 'americas' | 'other' | 'all'

export type KillshotBucket = {
  marketId: string
  conditionId: string | null
  question: string
  label: string
  slug: string
  tempC: number
  kind: 'exact' | 'above' | 'below' | 'range'
  yesAssetId: string | null
  noAssetId: string | null
  yesPrice: number | null
  noPrice: number | null
  volume: number | null
  liquidity: number | null
  active: boolean
  acceptingOrders: boolean
  updatedAt: string | null
}

export type KillshotCandidate = {
  id: string
  city: City
  eventId: string
  eventTitle: string
  eventSlug: string
  href: string
  status: 'match' | 'watch' | 'weak'
  score: number
  target: KillshotBucket
  hot: KillshotBucket
  upper: KillshotBucket | null
  openBucketCount: number
  allBucketCount: number
  targetNoPrice: number | null
  hotYesPrice: number | null
  hotNoPrice: number | null
  upperYesPrice: number | null
  hotnessScore: number
  meatScore: number
  reasons: string[]
  scannedAt: string
}

export type KillshotScanResult = {
  success: boolean
  dateSlug: string
  generatedAt: string
  scannedCityCount: number
  eventCount: number
  candidateCount: number
  candidates: KillshotCandidate[]
  misses: Array<{
    city: City
    eventSlug: string
    href: string
    reason: string
  }>
  error?: string
  detail?: string
}
