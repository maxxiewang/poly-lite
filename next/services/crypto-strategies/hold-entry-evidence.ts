import type { PositionLot } from './position-performance'

const HOLD_KEYS = new Set([
  'crypto_15m_btc_13m_67c_opposite_hold_v1',
  'crypto_15m_eth_14m_68c_opposite_hold_v1',
  'crypto_15m_btc_13m_67c_single_entry_hold_v2',
  'crypto_15m_eth_14m_68c_single_entry_hold_v3',
])

export const isSingleEntryHoldStrategy = (key: string) => HOLD_KEYS.has(key)

type Order = {
  recordId: string
  strategyKey: string
  conditionId: string
  exchangeOrderId: string | null
  outcome: 'UP' | 'DOWN'
}
type Fill = {
  strategyKey: string
  conditionId: string
  exchangeOrderId: string | null
  exchangeTradeId: string | null
  outcome: 'UP' | 'DOWN'
  side: 'BUY' | 'SELL'
  shares: number | null
  price: number | null
  createdAt: string
}

export type HoldEntryEvidence = {
  shares: number | null
  basis: 'missing_fills' | 'incomplete_fills' | 'recorded_fills'
  lots: PositionLot[]
}

/** Recorded evidence is not proof of final settlement or complete reconciliation.
 * Never turn a submitted hold order's requested budget into an assumed fill.
 * Legacy strategies retain their existing statistics through the null result.
 */
export function holdEntryEvidence(order: Order, fills: readonly Fill[]): HoldEntryEvidence | null {
  if (!HOLD_KEYS.has(order.strategyKey)) return null
  const matching = order.exchangeOrderId == null ? [] : fills.filter(fill =>
    fill.side === 'BUY' && fill.strategyKey === order.strategyKey
    && fill.conditionId === order.conditionId && fill.exchangeOrderId === order.exchangeOrderId)
  if (!matching.length) return { shares: null, basis: 'missing_fills', lots: [] }
  const unique = new Map<string, Fill>()
  for (const fill of matching) {
    if (!fill.exchangeTradeId || fill.outcome !== order.outcome || fill.shares == null
      || !Number.isFinite(fill.shares) || fill.shares <= 0) {
      return { shares: null, basis: 'incomplete_fills', lots: [] }
    }
    const previous = unique.get(fill.exchangeTradeId)
    if (previous && (previous.shares !== fill.shares || previous.price !== fill.price)) {
      return { shares: null, basis: 'incomplete_fills', lots: [] }
    }
    unique.set(fill.exchangeTradeId, fill)
  }
  const recorded = Array.from(unique.values())
  const shares = recorded.reduce((sum, fill) => sum + fill.shares!, 0)
  if (!Number.isFinite(shares)) return { shares: null, basis: 'incomplete_fills', lots: [] }
  if (recorded.some(fill => fill.price == null || !Number.isFinite(fill.price) || fill.price <= 0 || fill.price >= 1)) {
    return { shares, basis: 'incomplete_fills', lots: [] }
  }
  return {
    shares, basis: 'recorded_fills',
    lots: recorded.map(fill => ({
      tradeId: order.recordId, outcome: order.outcome, shares: fill.shares!,
      costUsd: fill.shares! * fill.price!, occurredAt: fill.createdAt,
    })),
  }
}
