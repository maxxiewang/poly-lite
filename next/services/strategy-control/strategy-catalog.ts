export type StrategyRuntimeState = 'running' | 'paused'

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
    key: 'crypto_15m_btc_65c_v3_final_reversal', group: 'crypto_15m', worker: 'crypto-15m-btc-threshold-live',
    asset: 'BTC', name: 'BTC 15m', rule: '10--13m / 65c + 14:00--15:00 / 60c', initialState: 'running',
  },
  {
    key: 'crypto_15m_btc_13m_67c_single_entry_hold_v2', group: 'crypto_15m', worker: 'crypto-15m-btc-threshold-live',
    asset: 'BTC', name: 'BTC 15m 13m/67c first-entry hold', rule: '13:00--15:00 / 67c first ordered crossing; hold to settlement', initialState: 'paused',
  },
  {
    key: 'crypto_15m_eth_75c_v3_final_reversal', group: 'crypto_15m', worker: 'crypto-15m-eth-threshold-live',
    asset: 'ETH', name: 'ETH 15m', rule: '10--13m / 75c + 14:00--15:00 / 60c', initialState: 'running',
  },
  {
    key: 'crypto_15m_eth_14m_68c_single_entry_hold_v3', group: 'crypto_15m', worker: 'crypto-15m-eth-threshold-live',
    asset: 'ETH', name: 'ETH 15m 14m/68c first-entry hold', rule: '14:00--15:00 / 68c first ordered crossing; hold to settlement', initialState: 'paused',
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
