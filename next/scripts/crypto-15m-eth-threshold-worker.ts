import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name]?.trim())
  return Number.isFinite(value) ? value : fallback
}

function logger(status: CryptoFifteenMinuteSessionStatus) {
  console.log(JSON.stringify({ source: 'crypto-15m-eth-threshold-dry-run', recordedAt: new Date().toISOString(), ...status }))
}

const worker = new CryptoFifteenMinuteThresholdService({
  asset: 'ETH',
  strategyKey: 'crypto_15m_eth_75c_v3_final_reversal',
  prewarmMinute: numberEnv('CRYPTO_15M_ETH_PREWARM_MINUTE', 9),
  targetPrice: numberEnv('CRYPTO_15M_ETH_TARGET_PRICE', .75),
  finalMinuteTargetPrice: numberEnv('CRYPTO_15M_ETH_FINAL_MINUTE_TARGET_PRICE', .60),
  reversalSellSlippage: numberEnv('CRYPTO_15M_ETH_REVERSAL_SELL_SLIPPAGE', .20),
  orderAmountUsd: numberEnv('CRYPTO_15M_ETH_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_15M_ETH_MAX_SPEND_USD', 1.10),
  realOrdersEnabled: false,
}, { onStatus: logger })

async function main() { await worker.start(); console.log('[CRYPTO-15M-ETH] dry-run worker started') }
function shutdown(signal: string) { worker.stop(); console.log(`[CRYPTO-15M-ETH] worker stopped (${signal})`); process.exit(0) }
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
void main().catch((error) => { console.error('[CRYPTO-15M-ETH] worker failed to start', error); worker.stop(); process.exit(1) })
