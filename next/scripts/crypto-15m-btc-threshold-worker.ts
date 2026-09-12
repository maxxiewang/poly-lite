import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name]?.trim())
  return Number.isFinite(value) ? value : fallback
}

const worker = new CryptoFifteenMinuteThresholdService({
  asset: 'BTC',
  strategyKey: 'crypto_15m_btc_13m_67c_single_entry_hold_v2',
  strategyMode: 'single_entry_hold',
  bidirectionalStartMinute: 13,
  prewarmMinute: numberEnv('CRYPTO_15M_BTC_13M67_PREWARM_MINUTE', 9),
  takeoverMinutes: [13],
  targetPrice: .67,
  finalMinuteTargetPrice: .60,
  reversalSellSlippage: .20,
  orderAmountUsd: numberEnv('CRYPTO_15M_BTC_13M67_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_15M_BTC_13M67_MAX_SPEND_USD', 1.10),
  buyMaxPrice: .72,
  realOrdersEnabled: false,
}, {
  onStatus: (status: CryptoFifteenMinuteSessionStatus) => console.log(JSON.stringify({
    source: 'crypto-15m-btc-threshold-dry-run', recordedAt: new Date().toISOString(), ...status,
  })),
})

async function main() { await worker.start(); console.log('[CRYPTO-15M-BTC] 13m/67c single-entry-hold dry-run worker started') }
function shutdown(signal: string) { worker.stop(); console.log(`[CRYPTO-15M-BTC] worker stopped (${signal})`); process.exit(0) }
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
void main().catch((error) => { console.error('[CRYPTO-15M-BTC] worker failed to start', error); worker.stop(); process.exit(1) })
