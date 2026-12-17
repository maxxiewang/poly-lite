import { takerFeeUsd } from '../sports-middle/core'

type Level = readonly [price: number, shares: number]
type Terms = {
  netShares: number
  polyAsks: readonly Level[]
  polyFees: { rate: number; exponent: number }
  polyMinShares: number
  predictAsks: readonly Level[]
  predictBps: number
  extraUsd: number
  payouts: readonly (readonly [poly: number, predict: number])[]
}

export function predictNoAsks(yesBids: readonly Level[]): Level[] {
  return yesBids.map(([p, size]): Level => [1 - p, size]).sort(([a], [b]) => a - b)
}

function walk(asks: readonly Level[], shares: number, fees?: Terms['polyFees']) {
  let spend = 0
  let fee = 0
  for (const [price, size] of asks) {
    const take = Math.min(shares, size)
    spend += take * price
    if (fees) fee += takerFeeUsd(take, price, fees)
    shares -= take
    if (shares <= 0) return { spend, fee }
  }
  return null
}

// Offline estimate for verified opposite outcomes. Assumes stablecoins at par,
// continuous quantities, and a single average-price Predict match.
export function estimateHedge(t: Terms) {
  const { netShares: q, polyFees, predictBps, payouts } = t
  if (![q, t.polyMinShares, polyFees.rate, polyFees.exponent, predictBps, t.extraUsd]
    .every(n => Number.isFinite(n) && n >= 0) || q <= 0 || q < t.polyMinShares ||
    !Number.isInteger(predictBps) || predictBps > 1000 ||
    !payouts.length || payouts.some(pair => pair.some(y => !(y >= 0 && y <= 1))) ||
    [...t.polyAsks, ...t.predictAsks].some(([p, n]) => !(p > 0 && p < 1 && Number.isFinite(n) && n > 0))) return null

  const poly = walk([...t.polyAsks].sort(([a], [b]) => a - b), q, polyFees)
  if (!poly) return null
  const asks = [...t.predictAsks].sort(([a], [b]) => a - b)
  const rate = predictBps / 10000
  function buy(gross: number) {
    const fill = walk(asks, gross)
    if (!fill) return null
    const avg = fill.spend / gross
    const withheld = gross * rate * Math.min(avg, 1 - avg) / avg
    return { gross, spend: fill.spend, withheld, net: gross - withheld }
  }
  // Net shares increase monotonically as we consume ascending asks.
  let low = q
  let high = Math.min(asks.reduce((n, [, size]) => n + size, 0), q / (1 - rate))
  if (high < q) return null
  for (let i = 0; i < 55; i++) {
    const mid = (low + high) / 2
    const fill = buy(mid)
    if (!fill || fill.net >= q) high = mid
    else low = mid
  }
  const predict = buy(high)
  if (!predict || predict.net < q - 1e-10 || predict.spend < 1) return null
  const totalUsd = poly.spend + poly.fee + predict.spend + t.extraUsd
  const scenarios = [[1, 0], [0, 1], ...payouts]
  const worstUsd = Math.min(...scenarios.map(([a, b]) => a * q + b * predict.net)) - totalUsd
  return { poly, predict, totalUsd, worstUsd, positive: worstUsd > 1e-8 }
}
