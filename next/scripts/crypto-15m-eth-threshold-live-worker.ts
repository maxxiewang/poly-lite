import { cryptoFifteenMinuteThresholdRepository } from '@/database/repositories/crypto-15m-threshold-repository'
import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'
import { installLiveWorkerLifecycle } from '@/services/strategy-control/live-worker-lifecycle'
import { StrategyRuntimeGate } from '@/services/strategy-control/strategy-runtime-gate'

const STRATEGY_KEY = 'crypto_15m_eth_75c_v3_final_reversal'
const WORKER_NAME = 'CRYPTO-15M-ETH'
const strategyGate = new StrategyRuntimeGate([STRATEGY_KEY], { workerId: 'crypto-15m-eth-threshold-live' })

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
    if (lastByCondition.get(status.conditionId) === signature) return
    lastByCondition.set(status.conditionId, signature)
    console.log(JSON.stringify({ source: 'crypto-15m-eth-threshold-live', recordedAt: new Date().toISOString(), ...status }))
  }
}

const worker = new CryptoFifteenMinuteThresholdService({
  asset: 'ETH',
  strategyKey: STRATEGY_KEY,
  prewarmMinute: numberEnv('CRYPTO_15M_ETH_PREWARM_MINUTE', 9),
  targetPrice: numberEnv('CRYPTO_15M_ETH_TARGET_PRICE', .75),
  finalMinuteTargetPrice: numberEnv('CRYPTO_15M_ETH_FINAL_MINUTE_TARGET_PRICE', .60),
  reversalSellSlippage: numberEnv('CRYPTO_15M_ETH_REVERSAL_SELL_SLIPPAGE', .20),
  orderAmountUsd: numberEnv('CRYPTO_15M_ETH_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_15M_ETH_MAX_SPEND_USD', 1.10),
  realOrdersEnabled: true,
  retryOnRejectedEnabled: booleanEnv('CRYPTO_15M_ETH_RETRY_ON_REJECTED_ENABLED', false),
  retryMinPrice: numberEnv('CRYPTO_15M_ETH_RETRY_MIN_PRICE', .50),
  retryMaxPrice: numberEnv('CRYPTO_15M_ETH_RETRY_MAX_PRICE', .80),
}, {
  onStatus: createStatusLogger(),
  isStrategyRunning: (key) => strategyGate.isRunning(key),
  onReadyToTrade: () => strategyGate.markReady(),
})

const lifecycle = installLiveWorkerLifecycle({ workerName: WORKER_NAME, gate: strategyGate, stopWorker: () => worker.stop() })

async function main() {
  requireLiveOptIn()
  cryptoFifteenMinuteThresholdRepository.ensureTable()
  strategyGate.start()
  await worker.start()
  console.log('[CRYPTO-15M-ETH] live worker started; 10--13m FAKs use CRYPTO_15M_ETH_TARGET_PRICE and the final reversal leg uses CRYPTO_15M_ETH_FINAL_MINUTE_TARGET_PRICE')
}
void main().catch((error) => lifecycle.fail(error, 'startup'))
