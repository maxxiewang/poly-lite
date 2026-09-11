/**
 * Pure trade-window grouping and ordering shared by the PC and mobile Crypto
 * statistics pages. Kept framework-free so the ordering rules can be unit
 * tested without rendering React.
 *
 * Ordering note: 15m event slugs embed a unix window start
 * (`btc-updown-15m-1783698300`), but hourly slugs are word-dated
 * (`bitcoin-up-or-down-august-1-2026-10am-et`) and carry no timestamp. Windows
 * are therefore ordered by actual order placement time, which every strategy
 * has, rather than by a slug-derived key.
 */

export type TradeRole = 'first' | 'reverse' | 'same'

export type TradeLike = {
  eventSlug: string
  asset: string
  outcome: string
  submittedAt: string | null
  claimedAt: string | null
  settlement: { won: boolean | null; profitUsd: number | null }
}

export type WindowTrade<T extends TradeLike> = T & { role: TradeRole }

export type TradeWindowGroup<T extends TradeLike> = {
  eventSlug: string
  asset: string
  marketLabel: string
  windowLabel: string
  orderTimeMs: number
  trades: WindowTrade<T>[]
  summary: { count: number; wins: number; losses: number; profitUsd: number }
}

export function formatWindowLabel(milliseconds: number) {
  return new Date(milliseconds).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function marketLabel(eventSlug: string) {
  const fifteen = /^(btc|eth)-updown-(\d+)m-(\d{10})$/i.exec(eventSlug)
  if (fifteen) return fifteen[1]!.toUpperCase() + ' ' + fifteen[2] + 'min'
  const hourly = /^(bitcoin|ethereum)-up-or-down-/i.exec(eventSlug)
  if (hourly) return (hourly[1]!.toLowerCase() === 'bitcoin' ? 'BTC' : 'ETH') + ' 1h'
  return eventSlug
}

export function marketWindowStart(eventSlug: string) {
  const match = /-(\d{10})$/.exec(eventSlug)
  if (!match) return null
  const timestamp = Number(match[1])
  if (!Number.isSafeInteger(timestamp)) return null
  return formatWindowLabel(timestamp * 1_000)
}

export function windowTimestampSeconds(eventSlug: string) {
  const match = /-(\d{10})$/.exec(eventSlug)
  if (!match) return 0
  const seconds = Number(match[1])
  return Number.isSafeInteger(seconds) ? seconds : 0
}

export function tradeOrderTimeMs(trade: Pick<TradeLike, 'submittedAt' | 'claimedAt'>) {
  const parsed = Date.parse(trade.submittedAt ?? trade.claimedAt ?? '')
  return Number.isNaN(parsed) ? 0 : parsed
}

export function buildTradeWindows<T extends TradeLike>(trades: readonly T[]): TradeWindowGroup<T>[] {
  const byWindow = new Map<string, T[]>()
  for (const trade of trades) {
    const list = byWindow.get(trade.eventSlug) ?? []
    list.push(trade)
    byWindow.set(trade.eventSlug, list)
  }
  return Array.from(byWindow.entries()).map(([eventSlug, raw]) => {
    const sorted = [...raw].sort((left, right) => tradeOrderTimeMs(left) - tradeOrderTimeMs(right))
    const grouped: WindowTrade<T>[] = sorted.map((trade, index) => ({
      ...trade,
      role: index === 0 ? 'first' : (trade.outcome !== sorted[index - 1]!.outcome ? 'reverse' : 'same'),
    }))
    // Anchor each window by its first actual order; fall back to the slug
    // timestamp only when a row has no parseable order time.
    const orderTimes = raw.map(tradeOrderTimeMs).filter((value) => value > 0)
    const orderTimeMs = orderTimes.length ? Math.min(...orderTimes) : windowTimestampSeconds(eventSlug) * 1_000
    return {
      eventSlug,
      asset: sorted[0]!.asset,
      marketLabel: marketLabel(eventSlug),
      windowLabel: marketWindowStart(eventSlug) ?? (orderTimeMs ? formatWindowLabel(orderTimeMs) : eventSlug),
      orderTimeMs,
      trades: grouped,
      summary: {
        count: sorted.length,
        wins: sorted.filter((trade) => trade.settlement.won === true).length,
        losses: sorted.filter((trade) => trade.settlement.won === false).length,
        profitUsd: sorted.reduce((sum, trade) => sum + (trade.settlement.profitUsd ?? 0), 0),
      },
    }
  }).sort((left, right) => right.orderTimeMs - left.orderTimeMs)
}
