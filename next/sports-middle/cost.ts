import { takerFeeUsd, type PairQuote } from './core'

// Legacy snapshots recorded only two VWAPs. Freeze historical assumptions
// independently of future changes to the scanner's defaults.
export function candidateCost(candidate: {
  prices: [number, number]
  quoteLegs?: PairQuote['legs']
  allInCost?: number
}) {
  const legs = candidate.quoteLegs
  const shares = legs?.[0].filledShares ?? 5
  const principalUsd = shares * (candidate.prices[0] + candidate.prices[1])
  const fees = legs
    ? legs.flatMap(leg => leg.levels.map(level => level.feeUsd))
    : candidate.prices.map(price => takerFeeUsd(shares, price, { rate: 0.05, exponent: 1 }))
  const feeUsd = Math.round(fees.reduce((sum, fee) => sum + fee, 0) * 100_000) / 100_000
  const totalUsd = legs && candidate.allInCost != null ? candidate.allInCost * shares : principalUsd + feeUsd
  return { shares, principalUsd, feeUsd, totalUsd, legacy: !legs,
    defaultRate: !legs || legs.some(leg => leg.fees.source === 'default') }
}

export function proxyPnlUsd(cost: ReturnType<typeof candidateCost>, payoutPerShare: number | null) {
  if (payoutPerShare == null) return null
  return Number((payoutPerShare * cost.shares - cost.totalUsd).toFixed(10))
}
