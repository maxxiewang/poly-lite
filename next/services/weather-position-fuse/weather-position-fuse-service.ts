import { weatherPositionFuseRepository, type WeatherPositionFuseRuntimeStatus } from '@/database/repositories/weather-position-fuse-repository'
import { logSqliteLock } from '@/database/db'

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

  setError(error: string | null) {
    const changed = this.status.lastError !== error
    this.status.lastError = error
    this.status.lastHeartbeatAt = new Date().toISOString()
    // Persist a new failure promptly, but let the heartbeat retry repeated
    // failures instead of turning an error loop into an extra write loop.
    if (changed) this.persist()
  }

  updateDetails(details: Record<string, unknown>) {
    this.status.details = { ...(this.status.details ?? {}), ...details }
    this.status.lastHeartbeatAt = new Date().toISOString()
    // Feed and polling callbacks can be much more frequent than the heartbeat.
    // Keep their latest values in memory and flush them on the 10s heartbeat.
  }

  getStatus() {
    const runtime = weatherPositionFuseRepository.getRuntimeStatus()
    const sellControl = weatherPositionFuseRepository.getSellControl()
    return {
      ...runtime,
      sellEnabled: sellControl.enabled,
      sellControlUpdatedAt: sellControl.updatedAt,
    }
  }

  setSellEnabled(enabled: boolean) {
    return weatherPositionFuseRepository.setSellEnabled(enabled)
  }

  private persist() {
    const startedAt = Date.now()
    try {
      weatherPositionFuseRepository.updateRuntimeStatus(this.status)
    } catch (error) {
      if (!logSqliteLock('weather-position-fuse.runtime-status', error, startedAt)) {
        console.error('[WEATHER-POSITION-FUSE] runtime status persistence failed', error)
      }
    }
  }
}

export const weatherPositionFuseService = new WeatherPositionFuseService()
