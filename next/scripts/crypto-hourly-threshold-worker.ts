import { CryptoHourlyThresholdService, type CryptoHourlySessionStatus } from '@/services/crypto-hourly/crypto-hourly-threshold-service'

function numberEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name]?.trim())
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * This is deliberately a paper worker.  Enabling CRYPTO_HOURLY_REAL_ORDER_ENABLED
 * elsewhere cannot turn this command into a live trader; the live release will
 * be a separate, reviewed wiring step.
 */
const worker = new CryptoHourlyThresholdService({
  prewarmMinute: numberEnv('CRYPTO_HOURLY_PREWARM_MINUTE', 45),
  snapshotMinute: numberEnv('CRYPTO_HOURLY_SNAPSHOT_MINUTE', 48),
  targetPrice: numberEnv('CRYPTO_HOURLY_TARGET_PRICE', 0.6),
  orderAmountUsd: numberEnv('CRYPTO_HOURLY_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_HOURLY_MAX_SPEND_USD', 1.10),
  realOrdersEnabled: false,
}, {
  onStatus: createStatusLogger(),
})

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
    if (lastByCondition.get(status.conditionId) === signature) return
    lastByCondition.set(status.conditionId, signature)
    console.log(JSON.stringify({
      source: 'crypto-hourly-threshold-dry-run',
      recordedAt: new Date().toISOString(),
      ...status,
    }))
  }
}

async function main() {
  await worker.start()
  console.log('[CRYPTO-HOURLY] dry-run worker started; real orders are hard-disabled')
}

function shutdown(signal: string) {
  worker.stop()
  console.log(`[CRYPTO-HOURLY] dry-run worker stopped (${signal})`)
  process.exit(0)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

void main().catch((error) => {
  console.error('[CRYPTO-HOURLY] dry-run worker failed to start', error)
  worker.stop()
  process.exit(1)
})
