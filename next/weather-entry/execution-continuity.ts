import { isLocalMarketDay, sameBuckets } from './markets'
import type { Market, MarketWatch } from './strategy'

export function entryContinuityChanged(watch: MarketWatch, market: Market, token: string,
  revision: number, tokenRevision: number,
  state: { stopping: boolean; ended: boolean; current: boolean; connected: boolean; now?: number }) {
  // consumed also denotes THIS attempt's successful durable reservation.
  // That reservation must not reject its own beforeSubmit callback.
  return state.stopping || state.ended || !state.current || !state.connected || !watch.market.accepting ||
    !isLocalMarketDay(market, state.now) || watch.revision !== revision ||
    watch.tokenRevision(token) !== tokenRevision || !sameBuckets(watch.market, market)
}
