import { weatherPositionFuseRepository, type WeatherPositionFuseRuntimeStatus } from '@/database/repositories/weather-position-fuse-repository'

class WeatherPositionFuseService {
  private status: WeatherPositionFuseRuntimeStatus = { enabled: false, startedAt: null, lastHeartbeatAt: null, lastError: null }
  private timer: ReturnType<typeof setInterval> | null = null

  start(options: { workerEnabled: boolean; realOrderEnabled: boolean }) {
    weatherPositionFuseRepository.ensureTables()
    const now = new Date().toISOString()
    this.status = {
      enabled: options.workerEnabled,
      startedAt: now,
      lastHeartbeatAt: now,
      lastError: null,
      details: {
        workerEnabledByConfig: options.workerEnabled,
        realOrderEnabled: options.realOrderEnabled,
      },
    }
    this.persist()
    this.timer = setInterval(() => { this.status.lastHeartbeatAt = new Date().toISOString(); this.persist() }, 10_000)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.status.enabled = false
    this.status.lastHeartbeatAt = new Date().toISOString()
    this.persist()
  }

  setError(error: string | null) { this.status.lastError = error; this.status.lastHeartbeatAt = new Date().toISOString(); this.persist() }
  updateDetails(details: Record<string, unknown>) { this.status.details = { ...(this.status.details ?? {}), ...details }; this.status.lastHeartbeatAt = new Date().toISOString(); this.persist() }
  getStatus() { return weatherPositionFuseRepository.getRuntimeStatus() }
  private persist() { weatherPositionFuseRepository.updateRuntimeStatus(this.status) }
}

export const weatherPositionFuseService = new WeatherPositionFuseService()
