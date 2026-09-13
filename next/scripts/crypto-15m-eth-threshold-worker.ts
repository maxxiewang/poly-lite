import { oppositeHoldConfig } from '@/services/crypto-15m/opposite-hold-strategy'
import { CryptoFifteenMinuteThresholdService, type CryptoFifteenMinuteSessionStatus } from '@/services/crypto-15m/crypto-15m-threshold-service'


function logger(status: CryptoFifteenMinuteSessionStatus) {
  console.log(JSON.stringify({ source: 'crypto-15m-eth-threshold-dry-run', recordedAt: new Date().toISOString(), ...status }))
}

const worker = new CryptoFifteenMinuteThresholdService(oppositeHoldConfig('ETH', false), { onStatus: logger })

async function main() { await worker.start(); console.log('[CRYPTO-15M-ETH] 14m/68c opposite-entry-hold dry-run worker started') }
function shutdown(signal: string) { worker.stop(); console.log(`[CRYPTO-15M-ETH] worker stopped (${signal})`); process.exit(0) }
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
void main().catch((error) => { console.error('[CRYPTO-15M-ETH] worker failed to start', error); worker.stop(); process.exit(1) })
