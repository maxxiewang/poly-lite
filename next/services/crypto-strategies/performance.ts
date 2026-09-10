/**
 * Pure performance calculations for the Crypto statistics feature. No database
 * or network access, so these rules can be unit-tested in isolation.
 *
 * Profit model (deliberately a paper approximation until fills are reconciled):
 * a BUY FAK is assumed to fill at the strategy threshold price. The amount
 * spent equals `requestedNotionalUsd`, which buys `shares` at the entry price.
 * On a win every share redeems at $1.00; on a loss the position is worthless.
 * Fees and any fill-vs-threshold slippage are not yet included.
 */

export type ResolvedTrade = {
  won: boolean | null
  profitUsd: number | null
  submittedAt: string | null
}

export type PerformanceSummary = {
  settled: number
  wins: number
  losses: number
  winRate: number | null
  totalProfitUsd: number
  avgProfitUsd: number | null
  profitPerDayUsd: number | null
  unresolved: number
}

export function tradeShares(
  requestedShares: number | null,
  requestedNotionalUsd: number,
  entryPrice: number,
): number {
  if (requestedShares != null && Number.isFinite(requestedShares) && requestedShares > 0) {
    return requestedShares
  }
  if (Number.isFinite(entryPrice) && entryPrice > 0 && entryPrice < 1) {
    return requestedNotionalUsd / entryPrice
  }
  return 0
}

export function tradeProfitUsd(shares: number, notionalUsd: number, won: boolean | null): number | null {
  if (won === true) return shares - notionalUsd
  if (won === false) return -notionalUsd
  return null
}

export function summarizePerformance(trades: readonly ResolvedTrade[]): PerformanceSummary {
  const settled = trades.filter((trade) => trade.won != null && trade.profitUsd != null)
  const wins = settled.filter((trade) => trade.won === true).length
  const losses = settled.filter((trade) => trade.won === false).length
  const totalProfitUsd = settled.reduce((sum, trade) => sum + (trade.profitUsd ?? 0), 0)

  const timestamps = trades
    .map((trade) => trade.submittedAt)
    .filter((value): value is string => Boolean(value))
    .map((value) => Date.parse(value))
    .filter((value) => Number.isFinite(value))

  let profitPerDayUsd: number | null = null
  if (timestamps.length > 0) {
    const days = Math.max(1, (Math.max(...timestamps) - Math.min(...timestamps)) / 86_400_000)
    profitPerDayUsd = totalProfitUsd / days
  }

  return {
    settled: settled.length,
    wins,
    losses,
    winRate: settled.length ? wins / settled.length : null,
    totalProfitUsd,
    avgProfitUsd: settled.length ? totalProfitUsd / settled.length : null,
    profitPerDayUsd,
    unresolved: trades.length - settled.length,
  }
}

export function combinePerformance(summaries: readonly PerformanceSummary[]): PerformanceSummary {
  const settled = summaries.reduce((sum, item) => sum + item.settled, 0)
  const wins = summaries.reduce((sum, item) => sum + item.wins, 0)
  const losses = summaries.reduce((sum, item) => sum + item.losses, 0)
  const totalProfitUsd = summaries.reduce((sum, item) => sum + item.totalProfitUsd, 0)
  const unresolved = summaries.reduce((sum, item) => sum + item.unresolved, 0)
  return {
    settled,
    wins,
    losses,
    winRate: settled ? wins / settled : null,
    totalProfitUsd,
    avgProfitUsd: settled ? totalProfitUsd / settled : null,
    profitPerDayUsd: summaries.reduce((sum, item) => sum + (item.profitPerDayUsd ?? 0), 0) || null,
    unresolved,
  }
}
