import type { TerminalEvidence } from './terminal-market'
import type { HistorySample } from './price-history'

export type BucketProgress = {
  minutes?: number
  label: string
  ask: number | null
  samples: number
  minimum: number | null
  latestBelowFloor?: HistorySample
  belowFloorSamples?: HistorySample[]
  bookCheck?: { ask: number | null; bid: number | null; fetchedAt: number }
  historyFetchedAt?: number | null
  newestHistoryAt?: number | null
  lastQuoteAt: number | null
  lastSeenAsk?: number
  lastSeenAt?: number
  gapCount: number
  gapReason?: string
  reason: 'no_quote' | 'no_ask' | 'stale_quote' | 'above_threshold' | 'warming' | 'price_history_incomplete' | 'below_floor' | 'awaiting_cross' | 'waiting_history_floor'
}

export type DecisionProgress = {
  event: string
  at: string
  reason: string | null
  bucket: string | null
  latestBelowFloor?: HistorySample
}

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
  endEvidence?: TerminalEvidence
  consumed?: boolean
  closest?: BucketProgress | null
  decision?: DecisionProgress
  bucketProgress?: BucketProgress[]
}

export type WorkerStatus = {
  runId: string
  codeVersion?: string
  diagnostics?: { pending: number; dropped: number; failed: number; available: boolean }
  historySource?: 'prices-history'
  ordersEnabled?: boolean
  entrySignalSource?: 'mechanical' | 'dsh'
  phase: 'starting' | 'running' | 'stopped' | 'blocked'
  connected: boolean
  lastMessageAt: number | null
  lastDiscoveryAt: number | null
  subscribedAssets: number
  inFlight: number
  maxPrice: number | null
  maxSpreadCents?: number
  maxSpendUsd?: number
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
  gtd?: { price: number; shares: number; expiresAt: number; status: string; orderId: string | null; details: Record<string, unknown> | null }
  key: string
  signalId: string
  status: 'claimed' | 'unknown' | 'acknowledged' | 'closed'
  orderId: string | null
  maxSpendUsd: number
  updatedAt: string
  details: Record<string, unknown> | null
}

export type MechanicalSignal = {
  at: string
  bucket: string
  bestAsk?: number
  bestBid?: number
  spreadCents?: number
  historyMinimum?: number
  source: 'signal' | 'legacy_book_check'
}

export type DashboardData = {
  state: 'unconfigured' | 'waiting' | 'ready' | 'unavailable'
  asOf: string | null
  status: WorkerStatus | null
  orders: EntryOrder[]
  events: EntryEvent[]
  hasMoreEvents: boolean
  mechanicalSignals?: Record<string, MechanicalSignal>
  coverage?: { earliest: string | null; latest: string | null; count: number }
  serviceEvents?: EntryEvent[]
}
