import { oppositeHoldConfig } from '@/services/crypto-15m/opposite-hold-strategy'
import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'


const worker = new CryptoFifteenMinuteThresholdService(oppositeHoldConfig('BTC', false), {
  onStatus: (status: CryptoFifteenMinuteSessionStatus) => console.log(JSON.stringify({
    source: 'crypto-15m-btc-threshold-dry-run', recordedAt: new Date().toISOString(), ...status,
  })),
})

async function main() { await worker.start(); console.log('[CRYPTO-15M-BTC] 13m/67c opposite-entry-hold dry-run worker started') }
function shutdown(signal: string) { worker.stop(); console.log(`[CRYPTO-15M-BTC] worker stopped (${signal})`); process.exit(0) }
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
void main().catch((error) => { console.error('[CRYPTO-15M-BTC] worker failed to start', error); worker.stop(); process.exit(1) })
