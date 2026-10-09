import { findMiddlePairs, quoteMiddlePair, type MiddlePair, type OrderBook, type PriceRules, type SportsEvent } from './core'

export type PairOrderPlan = {
  pairId: string
  observedAt: number
  expiresAt: number
  shares: number
  maxAllInCost: number
  legs: [{ tokenId: string; marketId: string; conditionId: string; outcome: string; maxPrice: number },
    { tokenId: string; marketId: string; conditionId: string; outcome: string; maxPrice: number }]
}

/** Build FAK limits only from a freshly checked, unchanged market pair. */
export function preparePairOrders(
  selected: MiddlePair, refreshedEvent: SportsEvent, books: Map<string, OrderBook>,
  rules: PriceRules, observedAt: number, now = Date.now(), maxAgeMs = 2_000,
): PairOrderPlan | null {
  if (!Number.isFinite(observedAt) || observedAt > now || now - observedAt > maxAgeMs) return null
  const current = findMiddlePairs(refreshedEvent).find(pair => pair.id === selected.id)
  if (!current || current.eventId !== selected.eventId || current.kind !== selected.kind ||
    current.middle !== selected.middle || current.subject !== selected.subject ||
    current.middleRange[0] !== selected.middleRange[0] || current.middleRange[1] !== selected.middleRange[1] ||
    current.legs.some((leg, i) => leg.marketId !== selected.legs[i].marketId ||
      leg.conditionId !== selected.legs[i].conditionId ||
      leg.tokenId !== selected.legs[i].tokenId || leg.outcome !== selected.legs[i].outcome ||
      leg.line !== selected.legs[i].line)) return null
  const quote = quoteMiddlePair(current, books, rules)
  if (!quote) return null
  return {
    pairId: current.id, observedAt, expiresAt: observedAt + maxAgeMs,
    shares: rules.shares, maxAllInCost: quote.cappedAllInCost,
    legs: [0, 1].map(i => ({ tokenId: current.legs[i].tokenId, marketId: current.legs[i].marketId,
      conditionId: current.legs[i].conditionId,
      outcome: current.legs[i].outcome, maxPrice: quote.legs[i].worstPrice })) as PairOrderPlan['legs'],
  }
}

export type PairFillState = {
  status: 'unfilled' | 'partial' | 'complete' | 'overfilled'
  filledShares: [number, number]
  unmatchedShares: number
}

/** Exchange-confirmed fills, not order acceptance, determine pair completion. */
export function reconcilePairFills(targetShares: number, legFills: [number, number]): PairFillState {
  if (!Number.isFinite(targetShares) || targetShares <= 0 ||
    legFills.some(n => !Number.isFinite(n) || n < 0)) throw new Error('Invalid pair fill amounts')
  const [a, b] = legFills
  const status = a > targetShares || b > targetShares ? 'overfilled'
    : a === targetShares && b === targetShares ? 'complete'
      : a === 0 && b === 0 ? 'unfilled' : 'partial'
  return { status, filledShares: legFills, unmatchedShares: Math.abs(a - b) }
}

export type UnwindPlan = {
  legIndex: 0 | 1
  tokenId: string
  shares: number
  minSellPrice: number
  worstLossPerShare: number
}

/** Limit the sale of only the unmatched shares using fresh bid depth. */
export function prepareUnwind(
  plan: PairOrderPlan, legFills: [number, number], entryAllInPerShare: [number, number],
  books: Map<string, OrderBook>, maxLossPerShare: number, feeRate: number,
): UnwindPlan | null {
  if (!Number.isFinite(maxLossPerShare) || maxLossPerShare < 0 ||
    !Number.isFinite(feeRate) || feeRate < 0 ||
    entryAllInPerShare.some(n => !Number.isFinite(n) || n < 0)) return null
  const state = reconcilePairFills(plan.shares, legFills)
  if (state.status !== 'partial' || state.unmatchedShares < 1e-9) return null
  const legIndex: 0 | 1 = legFills[0] > legFills[1] ? 0 : 1
  const book = books.get(plan.legs[legIndex].tokenId)
  if (!book || Number(book.min_order_size ?? 0) > state.unmatchedShares) return null
  let remaining = state.unmatchedShares
  let minSellPrice = 0
  for (const level of [...(book.bids ?? [])].sort((a, b) => Number(b.price) - Number(a.price))) {
    const price = Number(level.price); const size = Number(level.size)
    if (!Number.isFinite(price) || price <= 0 || price >= 1 || !Number.isFinite(size) || size <= 0) continue
    minSellPrice = price
    remaining -= Math.min(remaining, size)
    if (remaining < 1e-9) break
  }
  if (remaining >= 1e-9) return null
  const feeAtLimit = Math.ceil(state.unmatchedShares * feeRate * minSellPrice * (1 - minSellPrice) * 100_000) / 100_000
  const worstLossPerShare = entryAllInPerShare[legIndex] - minSellPrice + feeAtLimit / state.unmatchedShares
  if (worstLossPerShare > maxLossPerShare + 1e-9) return null
  return { legIndex, tokenId: plan.legs[legIndex].tokenId, shares: state.unmatchedShares,
    minSellPrice, worstLossPerShare }
}
