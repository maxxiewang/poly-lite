import WebSocket from 'ws'

import { amscStrategySignalRepository, type AmscStrategySignalEventInput } from '@/database/repositories/amsc-strategy-signal-repository'

const DEFAULT_CODES = ['STRATEGY_80', 'STRATEGY_81', 'STRATEGY_82', 'STRATEGY_83', 'STRATEGY_84']
const DEFAULT_API_BASE_URL = 'https://us-alpha.com'
const DEFAULT_WS_BASE_URL = 'wss://us-alpha.com'
const FLUSH_INTERVAL_MS = 500
const FLUSH_BATCH_SIZE = 100
const MAX_BUFFERED_EVENTS = 50_000
const MAX_RECONNECT_MS = 60_000

type StrategySignalEnvelope = {
  type?: unknown
  topic?: unknown
  cursor?: unknown
  data?: unknown
}

function boolEnv(name: string, fallback = false) {
  const value = process.env[name]?.trim().toLowerCase()
  return value ? ['1', 'true', 'yes', 'on'].includes(value) : fallback
}

function codesFromEnv() {
  const values = (process.env.AMSC_STRATEGY_SIGNAL_CODES ?? DEFAULT_CODES.join(','))
    .split(',').map((value) => value.trim().toUpperCase()).filter(Boolean)
  return Array.from(new Set(values.length ? values : DEFAULT_CODES))
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function ticketFromResponse(payload: unknown) {
  if (!payload || typeof payload !== 'object') return null
  const root = payload as Record<string, unknown>
  const nested = root.data && typeof root.data === 'object' ? root.data as Record<string, unknown> : null
  for (const source of [root, nested]) {
    const ticket = source?.ticket ?? source?.streamTicket
    if (typeof ticket === 'string' && ticket.trim()) return ticket.trim()
  }
  return null
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value ? value : value == null ? null : String(value)
}

function strategyCode(data: unknown) {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  for (const field of ['strategyCode', 'strategy_code', 'code']) {
    const value = record[field]
    if (typeof value === 'string' && value) return value
  }
  return null
}

export class AmscStrategySignalWorker {
  private readonly enabled = boolEnv('AMSC_STRATEGY_SIGNAL_ENABLED', true)
  private readonly codes = codesFromEnv()
  private readonly apiBaseUrl = (process.env.AMSC_STRATEGY_SIGNAL_API_BASE_URL?.trim() || DEFAULT_API_BASE_URL).replace(/\/+$/, '')
  private readonly wsBaseUrl = (process.env.AMSC_STRATEGY_SIGNAL_WS_BASE_URL?.trim() || DEFAULT_WS_BASE_URL).replace(/\/+$/, '')
  private socket: WebSocket | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private flushTimer: ReturnType<typeof setInterval> | null = null
  private buffered: AmscStrategySignalEventInput[] = []
  private running = false
  private connectionId: number | null = null
  private reconnectDelayMs = 1_000
  private reconnectCount = 0
  private startedAt: string | null = null
  private lastConnectedAt: string | null = null
  private lastMessageAt: string | null = null
  private lastError: string | null = null

  start() {
    if (this.running) return
    this.running = true
    this.startedAt = new Date().toISOString()
    amscStrategySignalRepository.ensureTables()
    this.publishStatus()
    if (!this.enabled) {
      console.log('[AMSC-STRATEGY-SIGNALS] disabled by configuration')
      return
    }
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
    amscStrategySignalRepository.updateRuntimeStatus({
      enabled: this.enabled && this.running,
      connected,
      startedAt: this.startedAt,
      lastConnectedAt: this.lastConnectedAt,
      lastMessageAt: this.lastMessageAt,
      lastError: this.lastError,
      reconnectCount: this.reconnectCount,
      bufferedEventCount: this.buffered.length,
    })
  }

  private async requestTicket(connectionId: number) {
    const token = process.env.AMSC_API_KEY?.trim()
    if (!token) throw new Error('AMSC_API_KEY is required')
    const response = await fetch(`${this.apiBaseUrl}/api/open/v2/stream-tickets/strategy-signals`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'poly-lite-amsc-strategy-signal-archive/1.0',
      },
      body: JSON.stringify({ strategyCodes: this.codes }),
      signal: AbortSignal.timeout(15_000),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`ticket request HTTP ${response.status}: ${text.slice(0, 300)}`)
    let payload: unknown
    try { payload = JSON.parse(text) } catch { throw new Error('ticket response is not valid JSON') }
    const ticket = ticketFromResponse(payload)
    if (!ticket) throw new Error('ticket response does not contain ticket')
    amscStrategySignalRepository.updateConnection(connectionId, { status: 'ticket_received', ticketReceivedAt: new Date().toISOString(), error: null })
    return ticket
  }

  private async connect() {
    if (!this.running || !this.enabled || this.socket) return
    const connectionId = amscStrategySignalRepository.createConnection(this.codes)
    this.connectionId = connectionId
    try {
      const ticket = await this.requestTicket(connectionId)
      if (!this.running) return
      const url = new URL('/ws/v2/strategy-signals', this.wsBaseUrl)
      url.searchParams.set('ticket', ticket)
      const socket = new WebSocket(url.toString())
      this.socket = socket
      socket.on('open', () => {
        if (this.socket !== socket || !this.running) return
        this.reconnectDelayMs = 1_000
        this.lastConnectedAt = new Date().toISOString()
        this.lastError = null
        amscStrategySignalRepository.updateConnection(connectionId, { status: 'connected', connectedAt: this.lastConnectedAt, error: null })
        this.publishStatus(true)
        console.log(`[AMSC-STRATEGY-SIGNALS] connected strategies=${this.codes.join(',')}`)
      })
      socket.on('message', (data) => this.onMessage(connectionId, data.toString()))
      socket.on('error', (error) => {
        this.lastError = `WebSocket error: ${error.message}`
        this.publishStatus(false)
      })
      socket.on('close', (code, reason) => {
        if (this.socket === socket) this.socket = null
        const closeReason = reason.toString() || null
        amscStrategySignalRepository.updateConnection(connectionId, {
          status: this.running ? 'closed' : 'stopped', closedAt: new Date().toISOString(), closeCode: code, closeReason,
          error: code === 1000 ? null : this.lastError ?? `WebSocket closed (${code})`,
        })
        if (this.running) this.scheduleReconnect()
        this.publishStatus(false)
      })
    } catch (error) {
      const message = errorMessage(error)
      this.lastError = message
      amscStrategySignalRepository.updateConnection(connectionId, { status: 'ticket_failed', closedAt: new Date().toISOString(), error: message })
      this.publishStatus(false)
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect() {
    if (!this.running || !this.enabled || this.reconnectTimer) return
    const delay = this.reconnectDelayMs
    this.reconnectDelayMs = Math.min(MAX_RECONNECT_MS, this.reconnectDelayMs * 2)
    this.reconnectCount += 1
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.connect()
    }, delay)
  }

  private onMessage(connectionId: number, raw: string) {
    this.lastMessageAt = new Date().toISOString()
    let envelope: StrategySignalEnvelope | null = null
    try { envelope = JSON.parse(raw) as StrategySignalEnvelope } catch { /* raw frame is intentionally archived below */ }
    if (stringValue(envelope?.type)?.toLowerCase() === 'heartbeat') {
      this.publishStatus()
      return
    }
    if (this.buffered.length >= MAX_BUFFERED_EVENTS) {
      this.lastError = `event buffer limit reached (${MAX_BUFFERED_EVENTS}); closing socket to protect process memory`
      this.socket?.close()
      this.publishStatus(false)
      return
    }
    this.buffered.push({
      connectionId,
      eventType: envelope ? stringValue(envelope.type) : null,
      topic: envelope ? stringValue(envelope.topic) : null,
      cursor: envelope ? stringValue(envelope.cursor) : null,
      strategyCode: envelope ? strategyCode(envelope.data) : null,
      dataJson: envelope && envelope.data !== undefined ? JSON.stringify(envelope.data) : null,
      rawJson: raw,
      receivedAt: this.lastMessageAt,
    })
    if (this.buffered.length >= FLUSH_BATCH_SIZE) this.flush()
    this.publishStatus()
  }

  private flush(final = false) {
    if (!this.buffered.length) return
    const batch = this.buffered.splice(0, final ? this.buffered.length : FLUSH_BATCH_SIZE)
    try {
      amscStrategySignalRepository.insertEvents(batch)
    } catch (error) {
      this.buffered.unshift(...batch)
      this.lastError = `database write failed: ${errorMessage(error)}`
      console.error('[AMSC-STRATEGY-SIGNALS] event archive write failed', error)
    }
    this.publishStatus()
  }
}
