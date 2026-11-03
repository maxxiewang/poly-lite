export type WatchedCityDay = {
  key: string
  cityId: number
  day: string
  slug: string
  threshold: number
  accepting: boolean
  openingVerified: boolean
  outcome: string | null
  bucketCount: number
  quotedCount: number
  leadingBucket: string | null
  leadingAsk: number | null
}

export type WorkerStatus = {
  runId: string
  phase: 'starting' | 'running' | 'stopped' | 'blocked'
  connected: boolean
  lastMessageAt: number | null
  lastDiscoveryAt: number | null
  subscribedAssets: number
  inFlight: number
  maxPrice: number | null
  budget: number | null
  reason?: string
  markets: WatchedCityDay[]
}

export type EntryEvent = {
  id: number
  at: string
  runId: string
  event: string
  cityKey: string | null
  fields: Record<string, unknown>
}

export type EntryOrder = {
  key: string
  signalId: string
  status: 'claimed' | 'unknown' | 'acknowledged' | 'closed'
  orderId: string | null
  reserved: number
  updatedAt: string
  details: Record<string, unknown> | null
}

export type DashboardData = {
  state: 'unconfigured' | 'waiting' | 'ready' | 'unavailable'
  asOf: string | null
  status: WorkerStatus | null
  reservedUsd: number
  orders: EntryOrder[]
  events: EntryEvent[]
  hasMoreEvents: boolean
}
