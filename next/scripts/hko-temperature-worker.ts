import { HkoTemperaturePollingWorker } from '@/services/hko-temperature/hko-temperature-polling-worker'
import { hkoTemperatureService } from '@/services/hko-temperature/hko-temperature-service'

const enabled = ['1', 'true', 'yes', 'on'].includes(process.env.HKO_TEMPERATURE_POLL_ENABLED?.trim().toLowerCase() ?? '')
const intervalMs = Number(process.env.HKO_TEMPERATURE_POLL_INTERVAL_MS ?? '1000')
const worker = new HkoTemperaturePollingWorker({
  intervalMs: Number.isFinite(intervalMs) ? intervalMs : 1_000,
  onStatus: (status) => hkoTemperatureService.updateDetails({ polling: status }),
  onError: (error) => hkoTemperatureService.setError(error.message),
})

function start() {
  hkoTemperatureService.start()
  if (!enabled) {
    hkoTemperatureService.updateDetails({ pollingDisabledByConfig: true })
    return
  }
  worker.start()
}

function shutdown() {
  worker.stop()
  hkoTemperatureService.stop()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
start()
