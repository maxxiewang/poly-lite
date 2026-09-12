import { cryptoFifteenMinuteThresholdRepository } from '@/database/repositories/crypto-15m-threshold-repository'
import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'
import { installLiveWorkerLifecycle } from '@/services/strategy-control/live-worker-lifecycle'
import { StrategyRuntimeGate } from '@/services/strategy-control/strategy-runtime-gate'

const SINGLE_ENTRY_HOLD_STRATEGY_KEY = 'crypto_15m_btc_13m_67c_single_entry_hold_v2'
const WORKER_NAME = 'CRYPTO-15M-BTC'
const strategyGate = new StrategyRuntimeGate([SINGLE_ENTRY_HOLD_STRATEGY_KEY], { workerId: 'crypto-15m-btc-threshold-live' })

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
    const signature = JSON.stringify({ strategyRunning: status.strategyRunning, executionReady: status.executionReady, userFeedHealthy: status.userFeedHealthy, reconciliationRequired: status.reconciliationRequired, engineStatus: status.engineStatus, snapshots: status.snapshots, reversalPositions: status.reversalPositions, lastEntry: status.lastEntry, lastError: status.lastError })
    const statusKey = `${status.strategyKey}:${status.conditionId}`
    if (lastByCondition.get(statusKey) === signature) return
    lastByCondition.set(statusKey, signature)
    console.log(JSON.stringify({ source: 'crypto-15m-btc-threshold-live', recordedAt: new Date().toISOString(), ...status }))
  }
}

const singleEntryHoldWorker = new CryptoFifteenMinuteThresholdService({
  asset: 'BTC',
  strategyKey: SINGLE_ENTRY_HOLD_STRATEGY_KEY,
  strategyMode: 'single_entry_hold',
  bidirectionalStartMinute: 13,
  prewarmMinute: numberEnv('CRYPTO_15M_BTC_13M67_PREWARM_MINUTE', 9),
  takeoverMinutes: [13],
  targetPrice: numberEnv('CRYPTO_15M_BTC_13M67_TARGET_PRICE', .67),
  finalMinuteTargetPrice: .60,
  reversalSellSlippage: .20,
  orderAmountUsd: numberEnv('CRYPTO_15M_BTC_13M67_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_15M_BTC_13M67_MAX_SPEND_USD', 1.10),
  // This hold-to-settlement candidate may cross quickly; allow only the
  // authorized 5c execution tolerance above its 67c signal, never a 90c
  // sweep. Keep this in code rather than a deploy-time override.
  buyMaxPrice: .72,
  realOrdersEnabled: true,
  retryOnRejectedEnabled: booleanEnv('CRYPTO_15M_BTC_13M67_RETRY_ON_REJECTED_ENABLED', false),
  retryMinPrice: numberEnv('CRYPTO_15M_BTC_13M67_RETRY_MIN_PRICE', .50),
  // A bounded zero-match retry may not widen the initial +5c risk limit.
  retryMaxPrice: .72,
}, {
  onStatus: createStatusLogger(),
  isStrategyRunning: (key) => strategyGate.isRunning(key),
})

const lifecycle = installLiveWorkerLifecycle({
  workerName: WORKER_NAME,
  gate: strategyGate,
  stopWorker: () => { singleEntryHoldWorker.stop() },
})

async function main() {
  requireLiveOptIn()
  cryptoFifteenMinuteThresholdRepository.ensureTable()
  strategyGate.start()
  await singleEntryHoldWorker.preflightExecution()
  strategyGate.markReady()
  await singleEntryHoldWorker.startAfterReady()
  console.log('[CRYPTO-15M-BTC] live worker started; 13m/67c single-entry hold strategy is independently controlled and paused by default')
}
void main().catch((error) => lifecycle.fail(error, 'startup'))
