import { isLocalMarketDay, sameBuckets } from './markets'
import type { Market, MarketWatch } from './strategy'

export function entryContinuityReason(watch: MarketWatch, market: Market, token: string,
  revision: number, tokenRevision: number,
  state: { stopping: boolean; ended: boolean; current: boolean; connected: boolean; now?: number }) {
  // consumed also denotes THIS attempt's successful durable reservation.
  // That reservation must not reject its own beforeSubmit callback.
  if (state.stopping) return 'worker_stopping'
  if (state.ended) return 'city_day_ended'
  if (!state.current) return 'watch_replaced'
  if (!state.connected) return 'socket_disconnected'
  if (!watch.market.accepting) return 'market_not_accepting'
  if (!isLocalMarketDay(market, state.now)) return 'not_local_today'
  if (watch.revision !== revision) return 'market_revision_changed'
  if (watch.tokenRevision(token) !== tokenRevision) return 'token_revision_changed'
  if (!sameBuckets(watch.market, market)) return 'bucket_identity_changed'
  return undefined
}
export function entryContinuityChanged(...args: Parameters<typeof entryContinuityReason>) {
  return entryContinuityReason(...args) !== undefined
}
