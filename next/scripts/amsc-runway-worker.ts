import { AmscRunwayWorker } from '@/services/amsc-runways/amsc-runway-worker'

const worker = new AmscRunwayWorker()
worker.start()
console.log('[AMSC-RUNWAYS] archive worker started')

function shutdown() {
  worker.stop()
  console.log('[AMSC-RUNWAYS] archive worker stopped')
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
