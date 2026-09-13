export type StrategyRuntimeState = 'running' | 'paused'

export const RETIRED_HOLD_KEYS = {
  BTC: 'crypto_15m_btc_13m_67c_single_entry_hold_v2',
  ETH: 'crypto_15m_eth_14m_68c_single_entry_hold_v3',
} as const

/** Retired keys stay pauseable during rolling replacement, never enableable. */
export function strategyControlWriteAllowed(key: string, state: StrategyRuntimeState) {
  return strategyDefinition(key) != null || (state === 'paused' && Object.values(RETIRED_HOLD_KEYS).some(retired => retired === key))
}

export type StrategyDefinition = {
  key: string
  group: 'crypto_15m' | 'crypto_hourly'
  worker: string
  asset: 'BTC' | 'ETH'
  name: string
  rule: string
  /** Existing production strategies are seeded running during migration. */
  initialState: StrategyRuntimeState
}

export const CRYPTO_STRATEGY_CATALOG = [
  {
    key: 'crypto_15m_btc_13m_67c_opposite_hold_v1', group: 'crypto_15m', worker: 'crypto-15m-btc-threshold-live',
    asset: 'BTC', name: 'BTC 15m 13m/67c opposite-entry hold', rule: '13:00--15:00 / 67c first crossing; BUY opposite outcome capped at 38c; hold to settlement', initialState: 'paused',
  },
  {
    key: 'crypto_15m_eth_14m_68c_opposite_hold_v1', group: 'crypto_15m', worker: 'crypto-15m-eth-threshold-live',
    asset: 'ETH', name: 'ETH 15m 14m/68c opposite-entry hold', rule: '14:00--15:00 / 68c first crossing; BUY opposite outcome capped at 37c; hold to settlement', initialState: 'paused',
  },
  {
    key: 'btc_50m_80c', group: 'crypto_hourly', worker: 'crypto-hourly-threshold-live', asset: 'BTC',
    name: 'BTC Hourly 50m', rule: '50m / 80c', initialState: 'running',
  },
  {
    key: 'btc_53m_80c', group: 'crypto_hourly', worker: 'crypto-hourly-threshold-live', asset: 'BTC',
    name: 'BTC Hourly 53m', rule: '53m / 80c', initialState: 'running',
  },
  {
    key: 'btc_55m_80c_fallback', group: 'crypto_hourly', worker: 'crypto-hourly-threshold-live', asset: 'BTC',
    name: 'BTC Hourly 55m fallback', rule: '55m+ first crossing / 80c', initialState: 'running',
  },
  {
    key: 'eth_47m_80c', group: 'crypto_hourly', worker: 'crypto-hourly-threshold-live', asset: 'ETH',
    name: 'ETH Hourly 47m', rule: '47m / 80c', initialState: 'running',
  },
  {
    key: 'eth_53m_80c', group: 'crypto_hourly', worker: 'crypto-hourly-threshold-live', asset: 'ETH',
    name: 'ETH Hourly 53m', rule: '53m / 80c', initialState: 'running',
  },
  {
    key: 'eth_56m_70c_fallback', group: 'crypto_hourly', worker: 'crypto-hourly-threshold-live', asset: 'ETH',
    name: 'ETH Hourly 56m fallback', rule: '56m+ first crossing / 70c', initialState: 'running',
  },
] as const satisfies readonly StrategyDefinition[]

export type CryptoStrategyKey = typeof CRYPTO_STRATEGY_CATALOG[number]['key']

export function strategyDefinition(key: string) {
  return CRYPTO_STRATEGY_CATALOG.find((strategy) => strategy.key === key) ?? null
}
