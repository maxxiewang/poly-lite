import type { CryptoFifteenMinuteThresholdServiceConfig } from './crypto-15m-threshold-service'

export const OPPOSITE_HOLD_KEYS = {
  BTC: 'crypto_15m_btc_13m_67c_opposite_hold_v1',
  ETH: 'crypto_15m_eth_14m_68c_opposite_hold_v1',
} as const

/** The former hold budget variables remain supported to preserve allocation.
 * Signal levels and opposite BUY ceilings are fixed user-authorized rules.
 */
export function oppositeHoldConfig(asset: 'BTC' | 'ETH', realOrdersEnabled: boolean, environment: Record<string, string | undefined> = process.env): Partial<CryptoFifteenMinuteThresholdServiceConfig> {
  const btc = asset === 'BTC'
  const prefix = btc ? 'CRYPTO_15M_BTC_13M67' : 'CRYPTO_15M_ETH_14M68'
  const number = (suffix: string, fallback: number) => {
    const raw = environment[`${prefix}_${suffix}`]?.trim()
    if (!raw) return fallback
    const value = Number(raw)
    if (!Number.isFinite(value)) throw new Error(`invalid ${prefix}_${suffix}`)
    return value
  }
  return {
    asset, strategyKey: OPPOSITE_HOLD_KEYS[asset], strategyMode: 'single_entry_hold', holdEntrySide: 'opposite',
    bidirectionalStartMinute: btc ? 13 : 14, takeoverMinutes: [btc ? 13 : 14],
    prewarmMinute: number('PREWARM_MINUTE', 9), targetPrice: btc ? .67 : .68,
    buyMaxPrice: btc ? .38 : .37,
    orderAmountUsd: number('ORDER_AMOUNT_USD', 1.10), maxSpendUsd: number('MAX_SPEND_USD', 1.10),
    realOrdersEnabled,
    // Never inherit the retired strategy's 50--72/73c retry configuration.
    retryOnRejectedEnabled: false, retryMinPrice: btc ? .33 : .32, retryMaxPrice: btc ? .38 : .37,
  }
}
