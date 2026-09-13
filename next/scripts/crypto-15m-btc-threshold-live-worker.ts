import { retirePreviousHold } from '@/services/crypto-15m/retire-previous-hold'
import { oppositeHoldConfig, OPPOSITE_HOLD_KEYS } from '@/services/crypto-15m/opposite-hold-strategy'
import { cryptoFifteenMinuteThresholdRepository } from '@/database/repositories/crypto-15m-threshold-repository'
import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'
import { installLiveWorkerLifecycle } from '@/services/strategy-control/live-worker-lifecycle'
import { StrategyRuntimeGate } from '@/services/strategy-control/strategy-runtime-gate'

const SINGLE_ENTRY_HOLD_STRATEGY_KEY = OPPOSITE_HOLD_KEYS.BTC
const WORKER_NAME = 'CRYPTO-15M-BTC'
const strategyGate = new StrategyRuntimeGate([SINGLE_ENTRY_HOLD_STRATEGY_KEY], { workerId: 'crypto-15m-btc-threshold-live' })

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

const singleEntryHoldWorker = new CryptoFifteenMinuteThresholdService(oppositeHoldConfig('BTC', true), {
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
  retirePreviousHold('BTC')
  await singleEntryHoldWorker.preflightExecution()
  strategyGate.markReady()
  await singleEntryHoldWorker.startAfterReady()
  console.log('[CRYPTO-15M-BTC] live worker started; 13m/67c opposite-entry hold strategy is independently controlled and paused by default')
}
void main().catch((error) => lifecycle.fail(error, 'startup'))
