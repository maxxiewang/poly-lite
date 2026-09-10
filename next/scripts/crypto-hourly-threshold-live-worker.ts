import { cryptoHourlyThresholdRepository } from '@/database/repositories/crypto-hourly-threshold-repository'
import { CRYPTO_HOURLY_STRATEGY_LEGS, CryptoHourlyThresholdService, type CryptoHourlySessionStatus } from '@/services/crypto-hourly/crypto-hourly-threshold-service'

function numberEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name]?.trim())
  return Number.isFinite(parsed) ? parsed : fallback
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

const workers = CRYPTO_HOURLY_STRATEGY_LEGS.map((leg) => new CryptoHourlyThresholdService({
  ...leg,
  orderAmountUsd: numberEnv('CRYPTO_HOURLY_ORDER_AMOUNT_USD', 1.10),
  maxSpendUsd: numberEnv('CRYPTO_HOURLY_MAX_SPEND_USD', 1.10),
  realOrdersEnabled: true,
}, { onStatus: createStatusLogger() }))

async function main() {
  requireLiveOptIn()
  // Validate the durable idempotency ledger before opening any market feed.
  cryptoHourlyThresholdRepository.ensureTable()
  await Promise.all(workers.map((worker) => worker.start()))
  console.log('[CRYPTO-HOURLY] additive live worker started; each configured leg submits a $1.10 FAK at its own 80c cap')
}

function shutdown(signal: string) {
  workers.forEach((worker) => worker.stop())
  console.log(`[CRYPTO-HOURLY] live worker stopped (${signal})`)
  process.exit(0)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

void main().catch((error) => {
  console.error('[CRYPTO-HOURLY] live worker failed to start', error)
  workers.forEach((worker) => worker.stop())
  process.exit(1)
})
