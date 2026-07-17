import { TomorrowOutlookWorker } from '@/services/tomorrow-outlook-service'

const worker = new TomorrowOutlookWorker()
worker.start()

function shutdown() {
  worker.stop()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
