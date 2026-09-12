import { cryptoFifteenMinuteThresholdRepository } from '@/database/repositories/crypto-15m-threshold-repository'
import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'
import { installLiveWorkerLifecycle } from '@/services/strategy-control/live-worker-lifecycle'
import { StrategyRuntimeGate } from '@/services/strategy-control/strategy-runtime-gate'

const LEGACY_STRATEGY_KEY = 'crypto_15m_btc_65c_v3_final_reversal'
const BIDIRECTIONAL_STRATEGY_KEY = 'crypto_15m_btc_12m_70c_bidirectional_v1'
const WORKER_NAME = 'CRYPTO-15M-BTC'
const strategyGate = new StrategyRuntimeGate([LEGACY_STRATEGY_KEY, BIDIRECTIONAL_STRATEGY_KEY], { workerId: 'crypto-15m-btc-threshold-live' })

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
    const statusKey = `${status.strategyKey}:${status.conditionId}`
    if (lastByCondition.get(statusKey) === signature) return
    lastByCondition.set(statusKey, signature)
    console.log(JSON.stringify({ source: 'crypto-15m-btc-threshold-live', recordedAt: new Date().toISOString(), ...status }))
  }
}

const legacyWorker = new CryptoFifteenMinuteThresholdService({
  asset: 'BTC',
  strategyKey: LEGACY_STRATEGY_KEY,
  prewarmMinute: numberEnv('CRYPTO_15M_BTC_PREWARM_MINUTE', 9),
  targetPrice: numberEnv('CRYPTO_15M_BTC_TARGET_PRICE', .65),
  finalMinuteTargetPrice: numberEnv('CRYPTO_15M_BTC_FINAL_MINUTE_TARGET_PRICE', .60),
  reversalSellSlippage: numberEnv('CRYPTO_15M_BTC_REVERSAL_SELL_SLIPPAGE', .20),
  orderAmountUsd: numberEnv('CRYPTO_15M_BTC_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_15M_BTC_MAX_SPEND_USD', 1.10),
  buyMaxPrice: numberEnv('CRYPTO_15M_BTC_BUY_MAX_PRICE', .90),
  realOrdersEnabled: true,
  retryOnRejectedEnabled: booleanEnv('CRYPTO_15M_BTC_RETRY_ON_REJECTED_ENABLED', false),
  retryMinPrice: numberEnv('CRYPTO_15M_BTC_RETRY_MIN_PRICE', .50),
  retryMaxPrice: numberEnv('CRYPTO_15M_BTC_RETRY_MAX_PRICE', .90),
}, {
  onStatus: createStatusLogger(),
  isStrategyRunning: (key) => strategyGate.isRunning(key),
})

// This is a second strategy runtime in the existing BTC process, not a new
// Worker. It owns its engine, durable claims and strategy-only position book.
// The catalog seeds it paused, so deployment and preflight never create orders.
const bidirectionalWorker = new CryptoFifteenMinuteThresholdService({
  asset: 'BTC',
  strategyKey: BIDIRECTIONAL_STRATEGY_KEY,
  strategyMode: 'bidirectional_reversal',
  bidirectionalStartMinute: 12,
  prewarmMinute: numberEnv('CRYPTO_15M_BTC_12M70_PREWARM_MINUTE', 9),
  takeoverMinutes: [12],
  targetPrice: numberEnv('CRYPTO_15M_BTC_12M70_TARGET_PRICE', .70),
  finalMinuteTargetPrice: .60,
  reversalSellSlippage: numberEnv('CRYPTO_15M_BTC_12M70_REVERSAL_SELL_SLIPPAGE', .20),
  orderAmountUsd: numberEnv('CRYPTO_15M_BTC_12M70_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_15M_BTC_12M70_MAX_SPEND_USD', 1.10),
  buyMaxPrice: numberEnv('CRYPTO_15M_BTC_12M70_BUY_MAX_PRICE', .90),
  realOrdersEnabled: true,
  retryOnRejectedEnabled: booleanEnv('CRYPTO_15M_BTC_12M70_RETRY_ON_REJECTED_ENABLED', false),
  retryMinPrice: numberEnv('CRYPTO_15M_BTC_12M70_RETRY_MIN_PRICE', .50),
  retryMaxPrice: numberEnv('CRYPTO_15M_BTC_12M70_RETRY_MAX_PRICE', .90),
}, {
  onStatus: createStatusLogger(),
  isStrategyRunning: (key) => strategyGate.isRunning(key),
})

const lifecycle = installLiveWorkerLifecycle({
  workerName: WORKER_NAME,
  gate: strategyGate,
  stopWorker: () => { legacyWorker.stop(); bidirectionalWorker.stop() },
})

async function main() {
  requireLiveOptIn()
  cryptoFifteenMinuteThresholdRepository.ensureTable()
  strategyGate.start()
  await Promise.all([legacyWorker.preflightExecution(), bidirectionalWorker.preflightExecution()])
  strategyGate.markReady()
  await Promise.all([legacyWorker.startAfterReady(), bidirectionalWorker.startAfterReady()])
  console.log('[CRYPTO-15M-BTC] live worker started; legacy 10--13m/65c + final 60c and paused 12m/70c bidirectional strategy are independently controlled')
}
void main().catch((error) => lifecycle.fail(error, 'startup'))
