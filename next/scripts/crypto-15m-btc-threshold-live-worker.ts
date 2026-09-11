import { cryptoFifteenMinuteThresholdRepository } from '@/database/repositories/crypto-15m-threshold-repository'
import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'
import { StrategyRuntimeGate } from '@/services/strategy-control/strategy-runtime-gate'

const STRATEGY_KEY = 'crypto_15m_btc_65c_v3_final_reversal'
const strategyGate = new StrategyRuntimeGate([STRATEGY_KEY])

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name]?.trim())
  return Number.isFinite(value) ? value : fallback
}
function booleanEnv(name: string, fallback: boolean) {
  const value = process.env[name]?.trim().toLowerCase()
  return value == null || value === '' ? fallback : value === 'true'
}
function requireLiveOptIn() {
  if (process.env.CRYPTO_15M_BTC_REAL_ORDER_ENABLED?.trim().toLowerCase() !== 'true') {
    throw new Error('Set CRYPTO_15M_BTC_REAL_ORDER_ENABLED=true to run the live worker')
  }
}
function createStatusLogger() {
  const lastByCondition = new Map<string, string>()
  return (status: CryptoFifteenMinuteSessionStatus) => {
    const signature = JSON.stringify({ strategyRunning: status.strategyRunning, engineStatus: status.engineStatus, snapshots: status.snapshots, reversalPositions: status.reversalPositions, lastEntry: status.lastEntry, lastError: status.lastError })
    if (lastByCondition.get(status.conditionId) === signature) return
    lastByCondition.set(status.conditionId, signature)
    console.log(JSON.stringify({ source: 'crypto-15m-btc-threshold-live', recordedAt: new Date().toISOString(), ...status }))
  }
}

const worker = new CryptoFifteenMinuteThresholdService({
  asset: 'BTC',
  strategyKey: STRATEGY_KEY,
  prewarmMinute: numberEnv('CRYPTO_15M_BTC_PREWARM_MINUTE', 9),
  targetPrice: numberEnv('CRYPTO_15M_BTC_TARGET_PRICE', .65),
  finalMinuteTargetPrice: numberEnv('CRYPTO_15M_BTC_FINAL_MINUTE_TARGET_PRICE', .60),
  reversalSellSlippage: numberEnv('CRYPTO_15M_BTC_REVERSAL_SELL_SLIPPAGE', .20),
  orderAmountUsd: numberEnv('CRYPTO_15M_BTC_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_15M_BTC_MAX_SPEND_USD', 1.10),
  realOrdersEnabled: true,
  retryOnRejectedEnabled: booleanEnv('CRYPTO_15M_BTC_RETRY_ON_REJECTED_ENABLED', false),
  retryMinPrice: numberEnv('CRYPTO_15M_BTC_RETRY_MIN_PRICE', .50),
  retryMaxPrice: numberEnv('CRYPTO_15M_BTC_RETRY_MAX_PRICE', .80),
}, { onStatus: createStatusLogger(), isStrategyRunning: (key) => strategyGate.isRunning(key) })

async function main() {
  requireLiveOptIn()
  cryptoFifteenMinuteThresholdRepository.ensureTable()
  strategyGate.start()
  await worker.start()
  console.log('[CRYPTO-15M-BTC] live worker started; 10--13m FAKs use CRYPTO_15M_BTC_TARGET_PRICE and the final reversal leg uses CRYPTO_15M_BTC_FINAL_MINUTE_TARGET_PRICE')
}
function shutdown(signal: string) { worker.stop(); strategyGate.stop(); console.log(`[CRYPTO-15M-BTC] live worker stopped (${signal})`); process.exit(0) }
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
void main().catch((error) => { console.error('[CRYPTO-15M-BTC] live worker failed to start', error); worker.stop(); strategyGate.stop(); process.exit(1) })
