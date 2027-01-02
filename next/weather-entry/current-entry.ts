import { FLOOR, type MarketWatch, type Signal } from './strategy'
import type { HistoryWindow } from './price-history'
import { isLocalMarketDay } from './markets'

// All unsubmitted opportunities use the same current-time evaluation.
export function currentEntrySignal(watch: MarketWatch, at: number, cap: number,
  history: (token: string, at: number) => HistoryWindow): Signal | undefined {
  if (watch.consumed || !watch.market.accepting || !isLocalMarketDay(watch.market, at)) return
  const eligible = watch.market.buckets.flatMap(bucket => {
    const ask = watch.currentAsk(bucket.token, at)
    if (ask === null || ask < watch.market.city.threshold || ask >= cap) return []
    const window = history(bucket.token, at)
    if (window.samples !== watch.market.city.minutes || window.minimum === null || window.minimum < FLOOR) return []
    return [{bucket, ask, window}]
  })
  if (eligible.length !== 1) return
  const {bucket, ask, window} = eligible[0]
  return {market: watch.market, bucket, ask, at, historyAt: at,
    samples: window.samples, minimum: window.minimum, historyFetchedAt: window.fetchedAt,
    newestHistoryAt: window.newestAt, openingVerified: watch.openingVerified,
    reason: 'qualified', recovery: {source:'current_conditions', evidenceAt:at}}
}
