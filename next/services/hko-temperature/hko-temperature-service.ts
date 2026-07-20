import { hkoTemperatureRepository, type HkoTemperatureRuntimeStatus } from '@/database/repositories/hko-temperature-repository'

class HkoTemperatureService {
  private status: HkoTemperatureRuntimeStatus = { enabled: false, startedAt: null, lastHeartbeatAt: null, lastError: null }
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null

  start() {
    hkoTemperatureRepository.ensureTables()
    if (this.status.enabled) return this.status
    const now = new Date().toISOString()
    this.status = { enabled: true, startedAt: now, lastHeartbeatAt: now, lastError: null, details: {} }
    this.persist()
    this.heartbeatTimer = setInterval(() => { this.status.lastHeartbeatAt = new Date().toISOString(); this.persist() }, 10_000)
    return this.status
  }

  stop() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
    this.status.enabled = false
    this.status.lastHeartbeatAt = new Date().toISOString()
    this.persist()
  }

  setError(error: string | null) { this.status.lastError = error; this.status.lastHeartbeatAt = new Date().toISOString(); this.persist() }
  updateDetails(details: Record<string, unknown>) { this.status.details = { ...(this.status.details ?? {}), ...details }; this.status.lastHeartbeatAt = new Date().toISOString(); this.persist() }
  getStatus() { return hkoTemperatureRepository.getRuntimeStatus() }
  private persist() { hkoTemperatureRepository.updateRuntimeStatus(this.status) }
}

export const hkoTemperatureService = new HkoTemperatureService()
