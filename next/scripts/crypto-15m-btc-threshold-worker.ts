import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name]?.trim())
  return Number.isFinite(value) ? value : fallback
}

const worker = new CryptoFifteenMinuteThresholdService({
  asset: 'BTC',
  strategyKey: 'crypto_15m_btc_65c_v3_final_reversal',
  prewarmMinute: numberEnv('CRYPTO_15M_BTC_PREWARM_MINUTE', 9),
  targetPrice: numberEnv('CRYPTO_15M_BTC_TARGET_PRICE', .65),
  finalMinuteTargetPrice: numberEnv('CRYPTO_15M_BTC_FINAL_MINUTE_TARGET_PRICE', .60),
  reversalSellSlippage: numberEnv('CRYPTO_15M_BTC_REVERSAL_SELL_SLIPPAGE', .20),
  orderAmountUsd: numberEnv('CRYPTO_15M_BTC_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_15M_BTC_MAX_SPEND_USD', 1.10),
  realOrdersEnabled: false,
}, {
  onStatus: (status: CryptoFifteenMinuteSessionStatus) => console.log(JSON.stringify({
    source: 'crypto-15m-btc-threshold-dry-run', recordedAt: new Date().toISOString(), ...status,
  })),
})

async function main() { await worker.start(); console.log('[CRYPTO-15M-BTC] dry-run worker started') }
function shutdown(signal: string) { worker.stop(); console.log(`[CRYPTO-15M-BTC] worker stopped (${signal})`); process.exit(0) }
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
void main().catch((error) => { console.error('[CRYPTO-15M-BTC] worker failed to start', error); worker.stop(); process.exit(1) })
