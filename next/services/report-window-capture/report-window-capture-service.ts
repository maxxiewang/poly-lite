import { reportWindowCaptureRepository, type ReportWindowCaptureRuntimeStatus } from '@/database/repositories/report-window-capture-repository'

class ReportWindowCaptureService {
  private status: ReportWindowCaptureRuntimeStatus = { enabled: false, startedAt: null, lastHeartbeatAt: null, lastError: null }
  private timer: ReturnType<typeof setInterval> | null = null
  private lastDetailsPersistAt = 0

  start() {
    reportWindowCaptureRepository.ensureTables()
    if (this.status.enabled) return
    const now = new Date().toISOString()
    this.status = { enabled: true, startedAt: now, lastHeartbeatAt: now, lastError: null, details: {} }
    this.persist()
    this.timer = setInterval(() => {
      this.status.lastHeartbeatAt = new Date().toISOString()
      this.persist()
    }, 10_000)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.status.enabled = false
    this.status.lastHeartbeatAt = new Date().toISOString()
    this.persist()
  }

  setError(error: string | null) {
    this.status.lastError = error
    this.status.lastHeartbeatAt = new Date().toISOString()
    this.persist()
  }

  updateDetails(details: Record<string, unknown>) {
    this.status.details = { ...(this.status.details ?? {}), ...details }
    this.status.lastHeartbeatAt = new Date().toISOString()
    // Market WS can deliver many messages per second. Runtime status is observability only,
    // so persist it at a bounded rate instead of putting SQLite on the market-data hot path.
    if (Date.now() - this.lastDetailsPersistAt >= 3_000) {
      this.lastDetailsPersistAt = Date.now()
      this.persist()
    }
  }

  getStatus() { return reportWindowCaptureRepository.getRuntimeStatus() }

  private persist() {
    try {
      reportWindowCaptureRepository.updateRuntimeStatus(this.status)
    } catch (error) {
      // Status is diagnostic only. A transient SQLite writer lock must not stop market capture.
      console.error('[report-window-capture] failed to persist runtime status', error)
    }
  }
}

export const reportWindowCaptureService = new ReportWindowCaptureService()
