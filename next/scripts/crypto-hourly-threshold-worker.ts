import { CRYPTO_HOURLY_STRATEGY_LEGS, CryptoHourlyThresholdService, type CryptoHourlySessionStatus } from '@/services/crypto-hourly/crypto-hourly-threshold-service'

function numberEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name]?.trim())
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * This is deliberately a paper worker.  Enabling CRYPTO_HOURLY_REAL_ORDER_ENABLED
 * elsewhere cannot turn this command into a live trader; the live release will
 * be a separate, reviewed wiring step.
 */
const workers = CRYPTO_HOURLY_STRATEGY_LEGS.map((leg) => new CryptoHourlyThresholdService({
  ...leg,
  orderAmountUsd: numberEnv('CRYPTO_HOURLY_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_HOURLY_MAX_SPEND_USD', 1.10),
  realOrdersEnabled: false,
}, { onStatus: createStatusLogger() }))

function createStatusLogger() {
  const lastByCondition = new Map<string, string>()
  return (status: CryptoHourlySessionStatus) => {
    // Quotes change frequently.  Persist only the decision-relevant state
    // transitions while retaining the contemporaneous quotes in each record.
    const signature = JSON.stringify({
      engineStatus: status.engineStatus,
      snapshot: status.snapshot,
      lastEntry: status.lastEntry,
      lastError: status.lastError,
    })
    const statusKey = `${status.conditionId}:${status.strategyKey}`
    if (lastByCondition.get(statusKey) === signature) return
    lastByCondition.set(statusKey, signature)
    console.log(JSON.stringify({
      source: 'crypto-hourly-threshold-dry-run',
      recordedAt: new Date().toISOString(),
      ...status,
    }))
  }
}

async function main() {
  await Promise.all(workers.map((worker) => worker.start()))
  console.log('[CRYPTO-HOURLY] additive dry-run worker started; real orders are hard-disabled')
}

function shutdown(signal: string) {
  workers.forEach((worker) => worker.stop())
  console.log(`[CRYPTO-HOURLY] dry-run worker stopped (${signal})`)
  process.exit(0)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

void main().catch((error) => {
  console.error('[CRYPTO-HOURLY] dry-run worker failed to start', error)
  workers.forEach((worker) => worker.stop())
  process.exit(1)
})
