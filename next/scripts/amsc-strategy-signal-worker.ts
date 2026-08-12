import { AmscStrategySignalWorker } from '@/services/amsc-strategy-signals/amsc-strategy-signal-worker'

const worker = new AmscStrategySignalWorker()
worker.start()
console.log('[AMSC-STRATEGY-SIGNALS] archive worker started')

function shutdown() {
  worker.stop()
  console.log('[AMSC-STRATEGY-SIGNALS] archive worker stopped')
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
