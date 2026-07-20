import { HkoTemperaturePollingWorker } from '@/services/hko-temperature/hko-temperature-polling-worker'
import { hkoTemperatureService } from '@/services/hko-temperature/hko-temperature-service'
import { HkoTemperatureMarketFeed } from '@/services/hko-temperature/hko-temperature-market-feed'
import { executeHkoTemperatureCandidates } from '@/services/hko-temperature/hko-temperature-fak-executor'

const enabled = ['1', 'true', 'yes', 'on'].includes(process.env.HKO_TEMPERATURE_POLL_ENABLED?.trim().toLowerCase() ?? '')
const intervalMs = Number(process.env.HKO_TEMPERATURE_POLL_INTERVAL_MS ?? '1000')
const feed = new HkoTemperatureMarketFeed(
  (error) => hkoTemperatureService.setError(error),
  (marketFeed) => hkoTemperatureService.updateDetails({ marketFeed }),
)
const worker = new HkoTemperaturePollingWorker({
  intervalMs: Number.isFinite(intervalMs) ? intervalMs : 1_000,
  onStatus: (status) => hkoTemperatureService.updateDetails({ polling: status }),
  onError: (error) => hkoTemperatureService.setError(error.message),
  onNewReport: async (reading) => {
    const executions = await executeHkoTemperatureCandidates({ reading, feed })
    hkoTemperatureService.updateDetails({ lastExecutionAt: new Date().toISOString(), latestExecutions: executions })
  },
})

async function start() {
  hkoTemperatureService.start()
  if (!enabled) {
    hkoTemperatureService.updateDetails({ pollingDisabledByConfig: true })
    return
  }
  await feed.start()
  worker.start()
}

function shutdown() {
  worker.stop()
  feed.stop()
  hkoTemperatureService.stop()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
void start().catch((error) => { hkoTemperatureService.setError(error instanceof Error ? error.stack || error.message : String(error)); process.exitCode = 1 })
