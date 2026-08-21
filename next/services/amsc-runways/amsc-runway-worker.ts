import WebSocket from 'ws'

import { amscRunwayRepository, type AmscRunwayEventInput, type AmscRunwayPointInput } from '@/database/repositories/amsc-runway-repository'

const DEFAULT_CITY_CODES = ['BJ', 'SH', 'WH', 'CD', 'GZ', 'CQ', 'QD']
const DEFAULT_API_BASE_URL = 'https://us-alpha.com'
const DEFAULT_WS_BASE_URL = 'wss://us-alpha.com'
const FLUSH_INTERVAL_MS = 500
const FLUSH_BATCH_SIZE = 100
const MAX_BUFFERED_EVENTS = 50_000
const MAX_RECONNECT_MS = 60_000

type RunwayEnvelope = {
  apiVersion?: unknown
  eventId?: unknown
  type?: unknown
  topic?: unknown
  cursor?: unknown
  producedAt?: unknown
  contentHash?: unknown
  data?: unknown
}

function boolEnv(name: string, fallback = false) {
  const value = process.env[name]?.trim().toLowerCase()
  return value ? ['1', 'true', 'yes', 'on'].includes(value) : fallback
}

function cityCodesFromEnv() {
  const values = (process.env.AMSC_RUNWAY_CITY_CODES ?? DEFAULT_CITY_CODES.join(','))
    .split(',').map((value) => value.trim().toUpperCase()).filter(Boolean)
  return Array.from(new Set(values.length ? values : DEFAULT_CITY_CODES))
}

function errorMessage(error: unknown) { return error instanceof Error ? error.message : String(error) }
function stringValue(value: unknown) { return typeof value === 'string' && value ? value : value == null ? null : String(value) }
function numberValue(value: unknown) { const parsed = typeof value === 'number' ? value : Number(value); return Number.isFinite(parsed) ? parsed : null }

function recordValue(value: unknown) { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null }

function ticketFromResponse(payload: unknown) {
  const root = recordValue(payload)
  const nested = recordValue(root?.data)
  for (const source of [root, nested]) {
    const ticket = source?.ticket ?? source?.streamTicket
    if (typeof ticket === 'string' && ticket.trim()) return ticket.trim()
  }
  return null
}

function snapshot(envelope: RunwayEnvelope): Omit<AmscRunwayEventInput, 'connectionId' | 'eventType' | 'topic' | 'cursor' | 'dataJson' | 'rawJson' | 'receivedAt'> {
  const data = recordValue(envelope.data)
  if (!data) return {}
  const station = recordValue(data.stationObservation)
  const observation = recordValue(data.observation)
  const points: AmscRunwayPointInput[] = []
  const runways = Array.isArray(observation?.runways) ? observation.runways : []
  for (const runway of runways) {
    const runwayData = recordValue(runway)
    const runwayNo = stringValue(runwayData?.runwayNo)
    const runwayPoints = Array.isArray(runwayData?.points) ? runwayData.points : []
    for (const point of runwayPoints) {
      const pointData = recordValue(point)
      if (!pointData) continue
      points.push({
        runwayNo,
        position: stringValue(pointData.position),
        runwayEnd: stringValue(pointData.runwayEnd),
        observedAtUtc: stringValue(pointData.observedAtUtc),
        runwayObservedAtUtc: stringValue(pointData.runwayObservedAtUtc),
        wind2Minute: stringValue(pointData.wind2Minute),
        wind10Minute: stringValue(pointData.wind10Minute),
        temperatureC: numberValue(pointData.temperatureC),
        humidityPercent: numberValue(pointData.humidityPercent),
        qnhHpa: numberValue(pointData.qnhHpa),
        pointJson: JSON.stringify(pointData),
      })
    }
  }
  return {
    apiVersion: stringValue(envelope.apiVersion), eventId: stringValue(envelope.eventId),
    producedAt: stringValue(envelope.producedAt), contentHash: stringValue(envelope.contentHash),
    cityCode: stringValue(data.cityCode)?.toUpperCase() ?? null,
    airportCode: stringValue(data.airportCode)?.toUpperCase() ?? null,
    stationObservedAtUtc: stringValue(station?.observedAtUtc),
    stationObservedAtLocal: stringValue(station?.observedAtLocal),
    stationTemperatureF: numberValue(station?.temperatureF), stationTemperatureC: numberValue(station?.temperatureC),
    metarReport: stringValue(station?.metarReport),
    observationId: stringValue(observation?.observationId),
    observationObservedAtUtc: stringValue(observation?.observedAtUtc), runwayCount: numberValue(observation?.runwayCount),
    points,
  }
}

export class AmscRunwayWorker {
  private readonly enabled = boolEnv('AMSC_RUNWAY_ENABLED', true)
  private readonly cityCodes = cityCodesFromEnv()
  private readonly apiBaseUrl = (process.env.AMSC_RUNWAY_API_BASE_URL?.trim() || DEFAULT_API_BASE_URL).replace(/\/+$/, '')
  private readonly wsBaseUrl = (process.env.AMSC_RUNWAY_WS_BASE_URL?.trim() || DEFAULT_WS_BASE_URL).replace(/\/+$/, '')
  private socket: WebSocket | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private flushTimer: ReturnType<typeof setInterval> | null = null
  private buffered: AmscRunwayEventInput[] = []
  private running = false
  private reconnectDelayMs = 1_000
  private reconnectCount = 0
  private startedAt: string | null = null
  private lastConnectedAt: string | null = null
  private lastMessageAt: string | null = null
  private lastError: string | null = null
  private resumeCursor: string | null = null

  start() {
    if (this.running) return
    this.running = true
    this.startedAt = new Date().toISOString()
    amscRunwayRepository.ensureTables()
    this.resumeCursor = amscRunwayRepository.getResumeCursor()
    this.publishStatus()
    if (!this.enabled) { console.log('[AMSC-RUNWAYS] disabled by configuration'); return }
    this.flushTimer = setInterval(() => this.flush(), FLUSH_INTERVAL_MS)
    void this.connect()
  }

  stop() {
    this.running = false
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.flushTimer) clearInterval(this.flushTimer)
    this.reconnectTimer = null
    this.flushTimer = null
    this.socket?.close()
    this.socket = null
    this.flush(true)
    this.publishStatus(false)
  }

  private publishStatus(connected = Boolean(this.socket && (this.socket as unknown as { readyState?: number }).readyState === 1)) {
    amscRunwayRepository.updateRuntimeStatus({
      enabled: this.enabled && this.running, connected, startedAt: this.startedAt,
      lastConnectedAt: this.lastConnectedAt, lastMessageAt: this.lastMessageAt, lastError: this.lastError,
      reconnectCount: this.reconnectCount, bufferedEventCount: this.buffered.length, resumeCursor: this.resumeCursor,
    })
  }

  private async requestTicket(connectionId: number) {
    const token = process.env.AMSC_API_KEY?.trim()
    if (!token) throw new Error('AMSC_API_KEY is required')
    const body: Record<string, unknown> = { cityCodes: this.cityCodes }
    if (this.resumeCursor) body.resumeCursor = this.resumeCursor
    const response = await fetch(`${this.apiBaseUrl}/api/open/v2/stream-tickets/runways`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'poly-lite-amsc-runway-archive/1.0' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`ticket request HTTP ${response.status}: ${text.slice(0, 300)}`)
    let payload: unknown
    try { payload = JSON.parse(text) } catch { throw new Error('ticket response is not valid JSON') }
    const ticket = ticketFromResponse(payload)
    if (!ticket) throw new Error('ticket response does not contain ticket')
    amscRunwayRepository.updateConnection(connectionId, { status: 'ticket_received', ticketReceivedAt: new Date().toISOString(), error: null })
    return ticket
  }

  private async connect() {
    if (!this.running || !this.enabled || this.socket) return
    const connectionId = amscRunwayRepository.createConnection(this.cityCodes, this.resumeCursor)
    try {
      const ticket = await this.requestTicket(connectionId)
      if (!this.running) return
      const url = new URL('/ws/v2/runways', this.wsBaseUrl)
      url.searchParams.set('ticket', ticket)
      const socket = new WebSocket(url.toString())
      this.socket = socket
      socket.on('open', () => {
        if (this.socket !== socket || !this.running) return
        this.reconnectDelayMs = 1_000
        this.lastConnectedAt = new Date().toISOString()
        this.lastError = null
        amscRunwayRepository.updateConnection(connectionId, { status: 'connected', connectedAt: this.lastConnectedAt, error: null })
        this.publishStatus(true)
        console.log(`[AMSC-RUNWAYS] connected cities=${this.cityCodes.join(',')} resumeCursor=${this.resumeCursor ?? 'none'}`)
      })
      socket.on('message', (data) => this.onMessage(connectionId, data.toString()))
      socket.on('error', (error) => { this.lastError = `WebSocket error: ${error.message}`; this.publishStatus(false) })
      socket.on('close', (code, reason) => {
        if (this.socket === socket) this.socket = null
        const closeReason = reason.toString() || null
        amscRunwayRepository.updateConnection(connectionId, { status: this.running ? 'closed' : 'stopped', closedAt: new Date().toISOString(), closeCode: code, closeReason, error: code === 1000 ? null : this.lastError ?? `WebSocket closed (${code})` })
        if (this.running) this.scheduleReconnect()
        this.publishStatus(false)
      })
    } catch (error) {
      const message = errorMessage(error)
      this.lastError = message
      amscRunwayRepository.updateConnection(connectionId, { status: 'ticket_failed', closedAt: new Date().toISOString(), error: message })
      this.publishStatus(false)
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect() {
    if (!this.running || !this.enabled || this.reconnectTimer) return
    const delay = this.reconnectDelayMs
    this.reconnectDelayMs = Math.min(MAX_RECONNECT_MS, this.reconnectDelayMs * 2)
    this.reconnectCount += 1
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; void this.connect() }, delay)
  }

  private onMessage(connectionId: number, raw: string) {
    this.lastMessageAt = new Date().toISOString()
    let envelope: RunwayEnvelope | null = null
    try { envelope = JSON.parse(raw) as RunwayEnvelope } catch { /* Persist malformed raw frames below. */ }
    if (stringValue(envelope?.type)?.toLowerCase() === 'heartbeat') { this.publishStatus(); return }
    if (this.buffered.length >= MAX_BUFFERED_EVENTS) {
      this.lastError = `event buffer limit reached (${MAX_BUFFERED_EVENTS}); closing socket to protect process memory`
      this.socket?.close(); this.publishStatus(false); return
    }
    this.buffered.push({
      connectionId, eventType: envelope ? stringValue(envelope.type) : null,
      topic: envelope ? stringValue(envelope.topic) : null, cursor: envelope ? stringValue(envelope.cursor) : null,
      dataJson: envelope?.data === undefined ? null : JSON.stringify(envelope.data), rawJson: raw, receivedAt: this.lastMessageAt,
      ...(envelope ? snapshot(envelope) : {}),
    })
    if (this.buffered.length >= FLUSH_BATCH_SIZE) this.flush()
    this.publishStatus()
  }

  private flush(final = false) {
    if (!this.buffered.length) return
    const batch = this.buffered.splice(0, final ? this.buffered.length : FLUSH_BATCH_SIZE)
    try {
      amscRunwayRepository.insertEvents(batch)
      // The protocol cursor is global even though topics are city-specific.  Advance it only after the transaction above succeeds.
      for (const event of batch) if (event.cursor) this.resumeCursor = event.cursor
    } catch (error) {
      this.buffered.unshift(...batch)
      this.lastError = `database write failed: ${errorMessage(error)}`
      console.error('[AMSC-RUNWAYS] event archive write failed', error)
    }
    this.publishStatus()
  }
}
