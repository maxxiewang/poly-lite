/**
 * Settlement accounting for a single strategy position in one condition.
 *
 * Statistics must not value a BUY twice: once through a confirmed reverse
 * SELL and again through the market's final $1 redemption.  Lots are matched
 * FIFO against confirmed SELL fills; only their remaining shares redeem at
 * settlement.  This is deliberately pure so the API and its tests use the
 * same accounting rule.
 */

export type PositionLot = {
  tradeId: string
  outcome: 'UP' | 'DOWN'
  shares: number
  costUsd: number
  occurredAt: string | null
}

export type PositionSellFill = {
  outcome: 'UP' | 'DOWN'
  shares: number
  price: number | null
  occurredAt: string
}

export type PositionLotSettlement = {
  profitUsd: number | null
  remainingShares: number
}

const EPSILON = 1e-9

function timestamp(value: string | null) {
  const parsed = Date.parse(value ?? '')
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Returns `null` PnL for every lot when a confirmed SELL cannot be priced or
 * matched to strategy-owned lots.  Understating is safer than fabricating a
 * sell price or silently treating external/manual shares as strategy shares.
 */
export function settlePositionLots(
  lots: readonly PositionLot[],
  sells: readonly PositionSellFill[],
  winningOutcome: 'UP' | 'DOWN' | null,
): Map<string, PositionLotSettlement> {
  const state = lots.map((lot) => ({ ...lot, remainingShares: lot.shares, proceedsUsd: 0 }))
  let complete = true
  const orderedSells = [...sells].sort((left, right) => timestamp(left.occurredAt) - timestamp(right.occurredAt))

  for (const sell of orderedSells) {
    if (!Number.isFinite(sell.shares) || sell.shares <= 0 || sell.price == null || !Number.isFinite(sell.price) || sell.price < 0 || sell.price > 1) {
      complete = false
      continue
    }
    let remainingToMatch = sell.shares
    const candidates = state
      .filter((lot) => lot.outcome === sell.outcome && lot.remainingShares > EPSILON && timestamp(lot.occurredAt) <= timestamp(sell.occurredAt))
      .sort((left, right) => timestamp(left.occurredAt) - timestamp(right.occurredAt))
    for (const lot of candidates) {
      if (remainingToMatch <= EPSILON) break
      const matched = Math.min(lot.remainingShares, remainingToMatch)
      lot.remainingShares -= matched
      lot.proceedsUsd += matched * sell.price
      remainingToMatch -= matched
    }
    if (remainingToMatch > EPSILON) complete = false
  }

  const result = new Map<string, PositionLotSettlement>()
  for (const lot of state) {
    const profitUsd = complete && winningOutcome != null
      ? lot.proceedsUsd + (lot.outcome === winningOutcome ? lot.remainingShares : 0) - lot.costUsd
      : null
    const existing = result.get(lot.tradeId)
    result.set(lot.tradeId, {
      profitUsd: profitUsd == null ? null : (existing?.profitUsd == null ? profitUsd : existing.profitUsd + profitUsd),
      remainingShares: (existing?.remainingShares ?? 0) + lot.remainingShares,
    })
  }
  return result
}
