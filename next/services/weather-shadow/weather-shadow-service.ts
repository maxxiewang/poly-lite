import { weatherShadowRepository } from '@/database/repositories/weather-shadow-repository'
import type { WeatherShadowManualLabel, WeatherShadowRuntimeDetails, WeatherShadowRuntimeStatus, WeatherShadowSignalInput } from './types'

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

  setError(error: string | null) {
    this.status.lastError = error
    this.status.lastHeartbeatAt = new Date().toISOString()
    weatherShadowRepository.updateRuntimeStatus(this.status)
  }

  updateDetails(details: WeatherShadowRuntimeDetails) {
    this.status.details = details
    this.status.lastHeartbeatAt = new Date().toISOString()
    weatherShadowRepository.updateRuntimeStatus(this.status)
  }

  getStatus() {
    const status = weatherShadowRepository.getRuntimeStatus()
    if (!status.enabled || !status.lastHeartbeatAt) return status
    const heartbeatMs = new Date(status.lastHeartbeatAt).getTime()
    if (Number.isNaN(heartbeatMs)) return status
    if (Date.now() - heartbeatMs > 30_000) {
      return {
        ...status,
        enabled: false,
        lastError: status.lastError ?? 'Worker heartbeat stale',
      }
    }
    return status
  }

  recordSignal(input: WeatherShadowSignalInput) {
    return weatherShadowRepository.createSignal(input)
  }

  listSignals(options: Parameters<typeof weatherShadowRepository.listSignals>[0] = {}) {
    return weatherShadowRepository.listSignals(options)
  }

  listSignalsWithFlashTradeConfirmations(options: Parameters<typeof weatherShadowRepository.listSignals>[0] = {}) {
    const signals = weatherShadowRepository.listSignals(options)
    const confirmations = weatherShadowRepository.listFlashTradeConfirmations(signals.map((signal) => signal.id))
    const confirmationBySignalId = new Map(confirmations.map((confirmation) => [confirmation.signal_id, confirmation]))
    return signals.map((signal) => ({
      ...signal,
      flash_trade_confirmation: confirmationBySignalId.get(signal.id) ?? null,
    }))
  }

  listRejected(options: Parameters<typeof weatherShadowRepository.listRejected>[0] = {}) {
    return weatherShadowRepository.listRejected(options)
  }

  getSignalDetail(id: number) {
    const signal = weatherShadowRepository.getSignal(id)
    if (!signal) return null
    const tradeCaptures = weatherShadowRepository.listFlashTradeCaptureSessions({ signalId: id, limit: 50 })
    return {
      signal,
      followups: weatherShadowRepository.listFollowups(id),
      orders: weatherShadowRepository.listOrders({ signalId: id }),
      tradeConfirmation: weatherShadowRepository.getFlashTradeConfirmation(id) ?? null,
      tradeCaptures: tradeCaptures.map((session) => ({
        session,
        events: weatherShadowRepository.listFlashTradeCaptureEvents({ sessionId: session.id, limit: 500 }),
      })),
    }
  }

  createFlashTradeCaptureSession(input: Parameters<typeof weatherShadowRepository.createFlashTradeCaptureSession>[0]) {
    return weatherShadowRepository.createFlashTradeCaptureSession(input)
  }

  listFlashTradeCaptureSessions(options: Parameters<typeof weatherShadowRepository.listFlashTradeCaptureSessions>[0] = {}) {
    const sessions = weatherShadowRepository.listFlashTradeCaptureSessions(options)
    return sessions.map((session) => ({
      session,
      events: weatherShadowRepository.listFlashTradeCaptureEvents({ sessionId: session.id, limit: 500 }),
    }))
  }

  stopFlashTradeCaptureSession(id: number) {
    return weatherShadowRepository.stopFlashTradeCaptureSession(id)
  }

  listClobCaptureRawEvents(options: Parameters<typeof weatherShadowRepository.listClobCaptureRawEvents>[0]) {
    return weatherShadowRepository.listClobCaptureRawEvents(options)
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
