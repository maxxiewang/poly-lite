import { metarTraderRepository, type MetarTraderRuntimeStatus } from '@/database/repositories/metar-trader-repository'

class MetarTraderService {
  private status: MetarTraderRuntimeStatus = { enabled: false, startedAt: null, lastHeartbeatAt: null, lastError: null }
  private timer: ReturnType<typeof setInterval> | null = null

  start() {
    metarTraderRepository.ensureTables()
    if (this.status.enabled) return this.status
    const now = new Date().toISOString()
    this.status = { enabled: true, startedAt: now, lastHeartbeatAt: now, lastError: null, details: {} }
    this.persist()
    this.timer = setInterval(() => { this.status.lastHeartbeatAt = new Date().toISOString(); this.persist() }, 10_000)
    return this.status
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.status.enabled = false
    this.status.lastHeartbeatAt = new Date().toISOString()
    this.persist()
  }

  setError(lastError: string | null) { this.status.lastError = lastError; this.status.lastHeartbeatAt = new Date().toISOString(); this.persist() }
  updateDetails(details: Record<string, unknown>) { this.status.details = { ...(this.status.details ?? {}), ...details }; this.status.lastHeartbeatAt = new Date().toISOString(); this.persist() }
  getStatus() { return metarTraderRepository.getRuntimeStatus() }
  private persist() { metarTraderRepository.updateRuntimeStatus(this.status) }
}

export const metarTraderService = new MetarTraderService()
