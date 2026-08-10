import { ModelAgreementTraderWorker } from '@/services/model-agreement-trader/model-agreement-trader-worker'

const worker = new ModelAgreementTraderWorker()
worker.start()
console.log('[MODEL-AGREEMENT] trader worker started')

function shutdown() {
  worker.stop()
  console.log('[MODEL-AGREEMENT] trader worker stopped')
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
