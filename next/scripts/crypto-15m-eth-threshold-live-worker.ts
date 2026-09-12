import { cryptoFifteenMinuteThresholdRepository } from '@/database/repositories/crypto-15m-threshold-repository'
import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'
import { installLiveWorkerLifecycle } from '@/services/strategy-control/live-worker-lifecycle'
import { StrategyRuntimeGate } from '@/services/strategy-control/strategy-runtime-gate'

const LEGACY_STRATEGY_KEY = 'crypto_15m_eth_75c_v3_final_reversal'
const BIDIRECTIONAL_STRATEGY_KEY = 'crypto_15m_eth_13m_75c_bidirectional_v2'
const WORKER_NAME = 'CRYPTO-15M-ETH'
const strategyGate = new StrategyRuntimeGate([LEGACY_STRATEGY_KEY, BIDIRECTIONAL_STRATEGY_KEY], { workerId: 'crypto-15m-eth-threshold-live' })

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name]?.trim())
  return Number.isFinite(value) ? value : fallback
}
function booleanEnv(name: string, fallback: boolean) {
  const value = process.env[name]?.trim().toLowerCase()
  return value == null || value === '' ? fallback : value === 'true'
}

function requireLiveOptIn() {
  if (process.env.CRYPTO_15M_ETH_REAL_ORDER_ENABLED?.trim().toLowerCase() !== 'true') {
    throw new Error('Set CRYPTO_15M_ETH_REAL_ORDER_ENABLED=true to run the live worker')
  }
}

function createStatusLogger() {
  const lastByCondition = new Map<string, string>()
  return (status: CryptoFifteenMinuteSessionStatus) => {
    const signature = JSON.stringify({ strategyRunning: status.strategyRunning, engineStatus: status.engineStatus, snapshots: status.snapshots, reversalPositions: status.reversalPositions, lastEntry: status.lastEntry, lastError: status.lastError })
    const statusKey = `${status.strategyKey}:${status.conditionId}`
    if (lastByCondition.get(statusKey) === signature) return
    lastByCondition.set(statusKey, signature)
    console.log(JSON.stringify({ source: 'crypto-15m-eth-threshold-live', recordedAt: new Date().toISOString(), ...status }))
  }
}

const legacyWorker = new CryptoFifteenMinuteThresholdService({
  asset: 'ETH',
  strategyKey: LEGACY_STRATEGY_KEY,
  prewarmMinute: numberEnv('CRYPTO_15M_ETH_PREWARM_MINUTE', 9),
  targetPrice: numberEnv('CRYPTO_15M_ETH_TARGET_PRICE', .75),
  finalMinuteTargetPrice: numberEnv('CRYPTO_15M_ETH_FINAL_MINUTE_TARGET_PRICE', .60),
  reversalSellSlippage: numberEnv('CRYPTO_15M_ETH_REVERSAL_SELL_SLIPPAGE', .20),
  orderAmountUsd: numberEnv('CRYPTO_15M_ETH_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_15M_ETH_MAX_SPEND_USD', 1.10),
  buyMaxPrice: numberEnv('CRYPTO_15M_ETH_BUY_MAX_PRICE', .90),
  realOrdersEnabled: true,
  retryOnRejectedEnabled: booleanEnv('CRYPTO_15M_ETH_RETRY_ON_REJECTED_ENABLED', false),
  retryMinPrice: numberEnv('CRYPTO_15M_ETH_RETRY_MIN_PRICE', .50),
  retryMaxPrice: numberEnv('CRYPTO_15M_ETH_RETRY_MAX_PRICE', .90),
}, {
  onStatus: createStatusLogger(),
  isStrategyRunning: (key) => strategyGate.isRunning(key),
})

// A second strategy runtime in the existing ETH process. It remains paused
// after deployment until an authorised operator enables its own control key.
// The retired 12m/65c v1 runtime intentionally is not started: its historical
// audit remains attributed to its own strategy key, but it must never share
// claims or positions with this 13m/75c replacement.
const bidirectionalWorker = new CryptoFifteenMinuteThresholdService({
  asset: 'ETH',
  strategyKey: BIDIRECTIONAL_STRATEGY_KEY,
  strategyMode: 'bidirectional_reversal',
  bidirectionalStartMinute: 13,
  prewarmMinute: numberEnv('CRYPTO_15M_ETH_13M75_PREWARM_MINUTE', 9),
  takeoverMinutes: [13],
  targetPrice: numberEnv('CRYPTO_15M_ETH_13M75_TARGET_PRICE', .75),
  finalMinuteTargetPrice: .60,
  reversalSellSlippage: numberEnv('CRYPTO_15M_ETH_13M75_REVERSAL_SELL_SLIPPAGE', .20),
  orderAmountUsd: numberEnv('CRYPTO_15M_ETH_13M75_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_15M_ETH_13M75_MAX_SPEND_USD', 1.10),
  buyMaxPrice: numberEnv('CRYPTO_15M_ETH_13M75_BUY_MAX_PRICE', .90),
  realOrdersEnabled: true,
  retryOnRejectedEnabled: booleanEnv('CRYPTO_15M_ETH_13M75_RETRY_ON_REJECTED_ENABLED', false),
  retryMinPrice: numberEnv('CRYPTO_15M_ETH_13M75_RETRY_MIN_PRICE', .50),
  retryMaxPrice: numberEnv('CRYPTO_15M_ETH_13M75_RETRY_MAX_PRICE', .90),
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
  console.log('[CRYPTO-15M-ETH] live worker started; legacy 10--13m/75c + final 60c and paused 13m/75c bidirectional strategy are independently controlled')
}
void main().catch((error) => lifecycle.fail(error, 'startup'))
