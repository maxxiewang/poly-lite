import { ReportWindowCaptureWorker } from '@/services/report-window-capture/report-window-capture-worker'
import { reportWindowCaptureService } from '@/services/report-window-capture/report-window-capture-service'

const enabled = ['1', 'true', 'yes', 'on'].includes(process.env.REPORT_WINDOW_CAPTURE_ENABLED?.trim().toLowerCase() ?? '')
const worker = new ReportWindowCaptureWorker(
  (status) => reportWindowCaptureService.updateDetails({ feed: status }),
  (error) => reportWindowCaptureService.setError(error),
)

async function start() {
  reportWindowCaptureService.start()
  if (!enabled) {
    reportWindowCaptureService.updateDetails({ disabledByConfig: true })
    return
  }
  await worker.start()
}

function shutdown() {
  worker.stop()
  reportWindowCaptureService.stop()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
void start().catch((error) => {
  reportWindowCaptureService.setError(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})
