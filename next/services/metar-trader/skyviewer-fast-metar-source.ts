import WebSocket from 'ws'
import { parseAviationRawMetarObservation, type ParsedMetarObservation } from './aviation-metar-client'

const WS_URL = 'wss://special.data-api.skyviewor.host/fast-metar/ws/raw'
const MAX_RECONNECT_MS = 60_000
const AUTH_RECONNECT_MS = 5 * 60_000
const CONNECTION_ROTATE_MS = 23 * 60 * 60_000 + 55 * 60_000

export type SkyviewerFastMetarStatus = {
  enabled: boolean
  connected: boolean
  subscribedIcaos: string[]
  lastMessageAt: string | null
  lastError: string | null
  reconnectCount: number
}

type SkyviewerMessage = {
  type?: string
  message?: string
  remaining_seconds?: number
  data?: Array<{ icao?: string; raw_metar?: string; obs_time?: string; arrived_at?: string }>
}

function uniqueIcaos(icaos: ReadonlyArray<string>) {
  return Array.from(new Set(icaos.map((icao) => icao.trim().toUpperCase()).filter((icao) => /^Z[A-Z0-9]{3}$/.test(icao)))).sort()
}

/** China-only Skyviewer Fast METAR transport. Domain logic remains in MetarPollingWorker. */
export class SkyviewerFastMetarSource {
  private socket: WebSocket | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private rotateTimer: ReturnType<typeof setTimeout> | null = null
  private stopped = true
  private reconnectDelayMs = 1_000
  private icaos: string[] = []
  private status: SkyviewerFastMetarStatus = { enabled: false, connected: false, subscribedIcaos: [], lastMessageAt: null, lastError: null, reconnectCount: 0 }

  constructor(
    private readonly options: {
      apiKey: string | undefined
      appName: string | undefined
      onObservations: (rows: ReadonlyArray<ParsedMetarObservation>) => void | Promise<void>
      onStatus: (status: SkyviewerFastMetarStatus) => void
    },
  ) {}

  get connected() { return this.status.connected }

  async start(icaos: ReadonlyArray<string>) {
    this.stopped = false
    this.icaos = uniqueIcaos(icaos)
    this.status.enabled = Boolean(this.options.apiKey && this.icaos.length)
    this.status.subscribedIcaos = [...this.icaos]
    if (!this.status.enabled) {
      this.status.lastError = this.options.apiKey ? 'Skyviewer 未发现可订阅的中国 ICAO' : '缺少 SKYVIEWER_API_KEY'
      this.publish()
      return
    }
    this.publish()
    this.connect()
  }

  updateIcaos(icaos: ReadonlyArray<string>) {
    const next = uniqueIcaos(icaos)
    if (next.join(',') === this.icaos.join(',')) return
    this.icaos = next
    this.status.subscribedIcaos = [...next]
    this.publish()
    if (this.socket) this.socket.close()
  }

  stop() {
    this.stopped = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.rotateTimer) clearTimeout(this.rotateTimer)
    this.reconnectTimer = null
    this.rotateTimer = null
    this.socket?.close()
    this.socket = null
    this.status.connected = false
    this.status.enabled = false
    this.publish()
  }

  private connect() {
    if (this.stopped || !this.options.apiKey || !this.icaos.length) return
    const NodeWebSocket = WebSocket as unknown as new (url: string, options: { headers: Record<string, string> }) => WebSocket
    const socket = new NodeWebSocket(WS_URL, { headers: { Authorization: `Bearer ${this.options.apiKey}`, 'User-Agent': `${this.options.appName?.trim() || 'poly-lite'}/1.0` } })
    this.socket = socket
    socket.on('open', () => {
      if (this.socket !== socket) return
      this.reconnectDelayMs = 1_000
      this.status.connected = true
      this.status.lastError = null
      socket.send(JSON.stringify({ action: 'subscribe', icaos: this.icaos }))
      this.publish()
      this.rotateTimer = setTimeout(() => socket.close(), CONNECTION_ROTATE_MS)
    })
    socket.on('message', (data) => {
      void this.handleMessage(data.toString()).catch((error) => {
        this.status.lastError = `Skyviewer 报文处理失败：${error instanceof Error ? error.message : String(error)}`
        this.publish()
      })
    })
    socket.on('error', (error) => { this.status.lastError = `Skyviewer WebSocket error: ${error.message}`; this.publish() })
    socket.on('close', (code) => {
      if (this.socket === socket) this.socket = null
      if (this.rotateTimer) clearTimeout(this.rotateTimer)
      this.rotateTimer = null
      this.status.connected = false
      if (!this.stopped) this.scheduleReconnect(code)
      this.publish()
    })
  }

  private scheduleReconnect(code: number) {
    if (this.reconnectTimer) return
    const delay = code === 4001 ? AUTH_RECONNECT_MS : code === 4009 ? 60_000 : this.reconnectDelayMs
    this.status.reconnectCount += 1
    this.status.lastError = this.status.lastError ?? `Skyviewer WebSocket closed (${code}); ${Math.round(delay / 1000)}s 后重连`
    this.reconnectDelayMs = Math.min(MAX_RECONNECT_MS, this.reconnectDelayMs * 2)
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.connect() }, delay)
  }

  private async handleMessage(raw: string) {
    let message: SkyviewerMessage
    try { message = JSON.parse(raw) as SkyviewerMessage } catch { return }
    if (message.type === 'ping') {
      this.socket?.send(JSON.stringify({ action: 'pong' }))
      return
    }
    if (message.type === 'server_notice') {
      this.status.lastError = message.message ?? null
      this.publish()
      return
    }
    if (message.type !== 'new_metar_arrived' || !Array.isArray(message.data)) return
    const rows = message.data
      .map((item) => typeof item.raw_metar === 'string' ? parseAviationRawMetarObservation(item.raw_metar, item.arrived_at ? new Date(item.arrived_at) : new Date()) : null)
      .filter((row): row is ParsedMetarObservation => row != null)
    this.status.lastMessageAt = new Date().toISOString()
    this.status.lastError = null
    this.publish()
    if (rows.length) await this.options.onObservations(rows)
  }

  private publish() { this.options.onStatus({ ...this.status, subscribedIcaos: [...this.status.subscribedIcaos] }) }
}

export function isSkyviewerChinaIcao(icao: string | null | undefined) {
  return /^Z[A-Z0-9]{3}$/.test(icao?.trim().toUpperCase() ?? '')
}
