import { cryptoHourlyThresholdRepository } from '@/database/repositories/crypto-hourly-threshold-repository'
import { CRYPTO_HOURLY_STRATEGY_LEGS, CryptoHourlyThresholdService, type CryptoHourlySessionStatus } from '@/services/crypto-hourly/crypto-hourly-threshold-service'
import { StrategyRuntimeGate } from '@/services/strategy-control/strategy-runtime-gate'

const strategyGate = new StrategyRuntimeGate(CRYPTO_HOURLY_STRATEGY_LEGS.map((leg) => leg.strategyKey))

function numberEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name]?.trim())
  return Number.isFinite(parsed) ? parsed : fallback
}

function booleanEnv(name: string, fallback: boolean) {
  const value = process.env[name]?.trim().toLowerCase()
  return value == null || value === '' ? fallback : value === 'true'
}

function requireLiveOptIn() {
  if (process.env.CRYPTO_HOURLY_REAL_ORDER_ENABLED?.trim().toLowerCase() !== 'true') {
    throw new Error('Set CRYPTO_HOURLY_REAL_ORDER_ENABLED=true to run the live worker')
  }
}

function createStatusLogger() {
  const lastByCondition = new Map<string, string>()
  return (status: CryptoHourlySessionStatus) => {
    const signature = JSON.stringify({
      engineStatus: status.engineStatus,
      strategyRunning: status.strategyRunning,
      snapshot: status.snapshot,
      lastEntry: status.lastEntry,
      lastError: status.lastError,
    })
    const statusKey = `${status.conditionId}:${status.strategyKey}`
    if (lastByCondition.get(statusKey) === signature) return
    lastByCondition.set(statusKey, signature)
    console.log(JSON.stringify({
      source: 'crypto-hourly-threshold-live',
      recordedAt: new Date().toISOString(),
      ...status,
    }))
  }
}

const worker = new CryptoHourlyThresholdService({
  strategyLegs: CRYPTO_HOURLY_STRATEGY_LEGS,
  orderAmountUsd: numberEnv('CRYPTO_HOURLY_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_HOURLY_MAX_SPEND_USD', 1.10),
  retryOnRejectedEnabled: booleanEnv('CRYPTO_HOURLY_RETRY_ON_REJECTED_ENABLED', false),
  retryMinPrice: numberEnv('CRYPTO_HOURLY_RETRY_MIN_PRICE', .50),
  retryMaxPrice: numberEnv('CRYPTO_HOURLY_RETRY_MAX_PRICE', .80),
  reversalSellSlippage: numberEnv('CRYPTO_HOURLY_REVERSAL_SELL_SLIPPAGE', .20),
  realOrdersEnabled: true,
}, { onStatus: createStatusLogger(), isStrategyRunning: (key) => strategyGate.isRunning(key) })

async function main() {
  requireLiveOptIn()
  // Validate the durable idempotency ledger before opening any market feed.
  cryptoHourlyThresholdRepository.ensureTable()
  strategyGate.start()
  await worker.start()
  console.log('[CRYPTO-HOURLY] unified additive live worker started; BTC 50+53m and ETH 47+53m legs share market data')
}

function shutdown(signal: string) {
  worker.stop()
  strategyGate.stop()
  console.log(`[CRYPTO-HOURLY] live worker stopped (${signal})`)
  process.exit(0)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

void main().catch((error) => {
  console.error('[CRYPTO-HOURLY] live worker failed to start', error)
  worker.stop()
  strategyGate.stop()
  process.exit(1)
})
