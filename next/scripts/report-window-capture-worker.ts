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
  try {
    await worker.start()
  } catch (error) {
    reportWindowCaptureService.setError(`盘口录制启动失败，将重试: ${error instanceof Error ? error.message : String(error)}`)
    setTimeout(() => { void start() }, 5_000)
  }
}

async function shutdown() {
  await worker.stop()
  reportWindowCaptureService.stop()
  process.exit(0)
}

process.on('SIGINT', () => { void shutdown() })
process.on('SIGTERM', () => { void shutdown() })
void start().catch((error) => {
  reportWindowCaptureService.setError(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})
