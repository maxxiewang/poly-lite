import { CopyTradeWorker } from '@/services/copy-trade/copy-trade-worker'

const worker = new CopyTradeWorker()
worker.start()
console.log('[COPY-TRADE] worker started')

function shutdown() { worker.stop(); process.exit(0) }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
