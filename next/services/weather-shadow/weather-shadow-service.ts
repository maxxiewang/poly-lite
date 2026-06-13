import { weatherShadowRepository } from '@/database/repositories/weather-shadow-repository'
import type { WeatherShadowManualLabel, WeatherShadowRuntimeStatus, WeatherShadowSignalInput } from './types'

class WeatherShadowService {
  private status: WeatherShadowRuntimeStatus = {
    enabled: false,
    startedAt: null,
    lastHeartbeatAt: null,
    lastError: null,
  }
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null

  ensureTables() {
    weatherShadowRepository.ensureTables()
  }

  start() {
    this.ensureTables()
    if (this.status.enabled) return this.status
    const now = new Date().toISOString()
    this.status = {
      enabled: true,
      startedAt: now,
      lastHeartbeatAt: now,
      lastError: null,
    }
    weatherShadowRepository.updateRuntimeStatus(this.status)
    this.heartbeatTimer = setInterval(() => {
      this.status.lastHeartbeatAt = new Date().toISOString()
      weatherShadowRepository.updateRuntimeStatus(this.status)
    }, 10_000)
    return this.status
  }

  stop() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
    this.status.enabled = false
    this.status.lastHeartbeatAt = new Date().toISOString()
    weatherShadowRepository.updateRuntimeStatus(this.status)
    return this.status
  }

  getStatus() {
    return weatherShadowRepository.getRuntimeStatus()
  }

  recordSignal(input: WeatherShadowSignalInput) {
    return weatherShadowRepository.createSignal(input)
  }

  listSignals(options: Parameters<typeof weatherShadowRepository.listSignals>[0] = {}) {
    return weatherShadowRepository.listSignals(options)
  }

  getSignalDetail(id: number) {
    const signal = weatherShadowRepository.getSignal(id)
    if (!signal) return null
    return {
      signal,
      followups: weatherShadowRepository.listFollowups(id),
    }
  }

  labelSignal(id: number, label: WeatherShadowManualLabel, note?: string | null) {
    return weatherShadowRepository.labelSignal(id, label, note)
  }

  getReport() {
    return weatherShadowRepository.getReport()
  }
}

const globalForWeatherShadow = globalThis as typeof globalThis & {
  __weatherShadowService?: WeatherShadowService
}

export const weatherShadowService = globalForWeatherShadow.__weatherShadowService ?? new WeatherShadowService()
globalForWeatherShadow.__weatherShadowService = weatherShadowService
