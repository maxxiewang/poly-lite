import { hkoTemperatureRepository } from '@/database/repositories/hko-temperature-repository'
import { HkoAwsClient, HkoAwsRequestError } from './hko-aws-client'
import type { HkoTemperaturePollStatus, HkoTemperatureReading } from './types'

type HkoLocalTime = { date: string; hour: number; minute: number }

function hkoLocalTime(now = new Date()): HkoLocalTime {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now)
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return { date: `${value('year')}-${value('month')}-${value('day')}`, hour: Number(value('hour')), minute: Number(value('minute')) }
}

function reportWindow(now = new Date()) {
  const local = hkoLocalTime(now)
  const reportMinute = Math.floor(local.minute / 10) * 10
  const expectedReadingAtHkt = `${local.date} ${String(local.hour).padStart(2, '0')}:${String(reportMinute).padStart(2, '0')}`
  const disabledForDayBoundary = local.hour === 0 && reportMinute === 0
  return {
    key: `${local.date}-${String(local.hour).padStart(2, '0')}${String(reportMinute).padStart(2, '0')}`,
    label: `HKT ${String(local.hour).padStart(2, '0')}:${String(reportMinute).padStart(2, '0')}${disabledForDayBoundary ? '（跨日停用）' : ''}`,
    expectedReadingAtHkt,
    disabledForDayBoundary,
  }
}

export class HkoTemperaturePollingWorker {
  private readonly client: HkoAwsClient
  private readonly intervalMs: number
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private inFlight = false
  private status: HkoTemperaturePollStatus = { activeWindowKey: null, activeWindowLabel: null, activeWindowCompleted: false, activeWindowDisabled: false, lastPollAt: null, lastSourceReadingAt: null, lastError: null, requestCount: 0 }

  constructor(input: { client?: HkoAwsClient; intervalMs?: number; onStatus?: (status: HkoTemperaturePollStatus) => void; onError?: (error: Error) => void; onNewReport?: (reading: HkoTemperatureReading) => Promise<void> }) {
    this.client = input.client ?? new HkoAwsClient()
    this.intervalMs = Math.max(1_000, input.intervalMs ?? 1_000)
    this.onStatus = input.onStatus
    this.onError = input.onError
    this.onNewReport = input.onNewReport
  }

  private readonly onStatus?: (status: HkoTemperaturePollStatus) => void
  private readonly onError?: (error: Error) => void
  private readonly onNewReport?: (reading: HkoTemperatureReading) => Promise<void>

  start() {
    if (this.running) return
    this.running = true
    void this.tick()
    this.timer = setInterval(() => void this.tick(), this.intervalMs)
  }

  stop() {
    this.running = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  getStatus() { return { ...this.status } }

  private publish() { this.onStatus?.(this.getStatus()) }

  private async tick() {
    if (!this.running || this.inFlight) return
    const window = reportWindow()
    if (this.status.activeWindowKey !== window.key) {
      this.status.activeWindowKey = window.key
      this.status.activeWindowLabel = window.label
      this.status.activeWindowDisabled = window.disabledForDayBoundary
      this.status.activeWindowCompleted = window.disabledForDayBoundary || hkoTemperatureRepository.isReportWindowCompleted(window.key)
      this.publish()
    }
    if (this.status.activeWindowCompleted) return

    this.inFlight = true
    const requestedAt = new Date().toISOString()
    const startedAt = Date.now()
    try {
      const result = await this.client.fetchLatest()
      hkoTemperatureRepository.recordPoll(result)
      this.status.lastPollAt = result.respondedAt
      this.status.lastSourceReadingAt = result.reading.sourceReadingAtHkt
      this.status.lastError = null
      this.status.requestCount += 1
      if (result.reading.sourceReadingAtHkt >= window.expectedReadingAtHkt) {
        hkoTemperatureRepository.completeReportWindow({ windowKey: window.key, expectedReadingAtHkt: window.expectedReadingAtHkt, sourceReadingAtHkt: result.reading.sourceReadingAtHkt })
        this.status.activeWindowCompleted = true
        await this.onNewReport?.(result.reading)
      }
      this.publish()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      hkoTemperatureRepository.recordPollFailure({
        requestedAt,
        respondedAt: new Date().toISOString(),
        latencyMs: Date.now() - startedAt,
        httpStatus: error instanceof HkoAwsRequestError ? error.httpStatus : null,
        error: message,
      })
      this.status.lastPollAt = new Date().toISOString()
      this.status.lastError = message
      this.status.requestCount += 1
      this.onError?.(error instanceof Error ? error : new Error(message))
      this.publish()
    } finally {
      this.inFlight = false
    }
  }
}
