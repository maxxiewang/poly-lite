import WebSocket from 'ws'
import type { FeedStatus } from './scan'
import type { PolyEvent } from './books'
import type { Book } from './scan'

export type PredictEvent = {
  type: string
  requestId: number
  success: boolean
  topic: string
  data: Book & { tradingStatus: string }
}
type Handler = {
  predict: (message: PredictEvent) => void
  poly: (message: PolyEvent) => void
  lost: (ids: string[]) => void
}
type Shard = {
  ids: Set<string>
  socket?: WebSocket
  last: number
  heartbeat: number
  opened: number
  retry?: NodeJS.Timeout
  attempt: number
  pending: Map<number, string>
}
const PREDICT = 'wss://ws.predict.fun/ws'
const POLY = 'wss://ws-subscriptions-clob.polymarket.com/ws/market'

// Keep existing subscriptions when the next REST catalogue adds or removes games.
export class Feed {
  private shards = new Set<Shard>()
  private owners = new Map<string, Shard>()
  private timer: NodeJS.Timeout
  private request = 0
  private capacity: number
  private retries = 0
  private failures = 0
  private updates = 0
  private last = 0
  constructor(
    private side: 'predict' | 'poly',
    private handler: Handler,
    private key?: string,
    private Socket: typeof WebSocket = WebSocket,
  ) {
    this.capacity = side === 'predict' ? 100 : 200
    this.timer = setInterval(() => {
      for (const s of Array.from(this.shards)) {
        if (s.socket?.readyState !== WebSocket.OPEN) continue
        if (Date.now() - s.heartbeat > 35000) {
          s.socket.terminate()
          continue
        }
        if (this.side === 'poly') s.socket.send('PING')
      }
    }, 10000)
  }
  healthy(id: string, now: number) {
    const shard = this.owners.get(id)
    return !!shard && shard.socket?.readyState === WebSocket.OPEN && now - shard.heartbeat <= 35000
  }
  status(books: number): FeedStatus {
    return {
      connected: Array.from(this.shards).filter((s) => s.socket?.readyState === WebSocket.OPEN).length,
      connections: this.shards.size,
      target: this.owners.size,
      books,
      updates: this.updates,
      last: this.last,
      retries: this.retries,
      failures: this.failures,
    }
  }
  private send(s: Shard, ids: string[], adding: boolean, initial = false) {
    const socket = s.socket
    if (!ids.length || socket?.readyState !== WebSocket.OPEN) return
    const method = adding ? 'subscribe' : 'unsubscribe'
    if (this.side === 'predict') {
      for (const id of ids)
        for (const topic of ['predictTradingStatus', 'predictOrderbook']) {
          const requestId = ++this.request
          if (adding) s.pending.set(requestId, id)
          socket.send(JSON.stringify({ requestId, method, params: [topic + '/' + id] }))
        }
    } else
      socket.send(
        JSON.stringify({
          assets_ids: ids,
          ...(initial ? { type: 'market' } : { operation: method }),
          custom_feature_enabled: true,
        }),
      )
  }
  private connect(s: Shard) {
    const predict = this.side === 'predict'
    const socket = new this.Socket(predict ? PREDICT : POLY, {
      handshakeTimeout: 10000,
      ...(predict ? { headers: { 'x-api-key': this.key! } } : {}),
    })
    s.socket = socket
    socket.on('error', () => socket.terminate())
    socket.on('open', () => {
      if (socket !== s.socket) return
      s.opened = s.last = s.heartbeat = Date.now()
      this.send(s, Array.from(s.ids), true, true)
    })
    socket.on('message', (raw) => {
      if (socket !== s.socket || socket.readyState !== WebSocket.OPEN) return
      const text = raw.toString()
      s.last = Date.now()
      if (!predict && text === 'PONG') {
        s.heartbeat = s.last
        return
      }
      try {
        const msg = JSON.parse(text)
        if (predict) {
          if (msg.topic === 'heartbeat') {
            s.heartbeat = s.last
            socket.send(JSON.stringify({ method: 'heartbeat', data: msg.data }))
            return
          }
          if (msg.topic === 'system') {
            socket.terminate()
            return
          }
          if (msg.type === 'R') {
            const id = s.pending.get(msg.requestId)
            s.pending.delete(msg.requestId)
            if (!msg.success && id && s.ids.has(id)) {
              this.failures++
              if (text.includes('subscription_limit_exceeded') && s.ids.size > 1) {
                this.capacity = Math.max(1, Math.floor(s.ids.size / 2))
                const ids = Array.from(this.owners.keys())
                this.drop(s)
                this.sync(ids)
              } else socket.terminate()
            }
            return
          }
          const id = String(msg.data?.marketId)
          if (!s.ids.has(id) || !msg.topic?.endsWith('/' + id)) return
          this.handler.predict(msg)
        } else {
          for (const event of Array.isArray(msg) ? msg : [msg]) {
            if (event.asset_id && !s.ids.has(event.asset_id)) continue
            if (event.price_changes)
              event.price_changes = event.price_changes.filter((c: { asset_id: string }) =>
                s.ids.has(c.asset_id),
              )
            this.handler.poly(event)
          }
        }
        this.updates++
        this.last = s.last
      } catch {
        this.failures++
        socket.terminate()
      }
    })
    socket.on('close', () => {
      if (socket !== s.socket) return
      s.socket = undefined
      s.pending.clear()
      this.handler.lost(Array.from(s.ids))
      if (s.opened && Date.now() - s.opened > 60000) s.attempt = 0
      s.opened = 0
      this.retries++
      s.retry = setTimeout(
        () => this.connect(s),
        Math.min(30000, 1000 * 2 ** s.attempt++) + Math.random() * 500,
      )
    })
  }
  private drop(s: Shard) {
    this.shards.delete(s)
    clearTimeout(s.retry)
    const socket = s.socket
    s.socket = undefined
    socket?.terminate()
    const ids = Array.from(s.ids)
    ids.forEach((id) => this.owners.delete(id))
    this.handler.lost(ids)
  }
  sync(ids: string[]) {
    const wanted = new Set(ids)
    for (const s of Array.from(this.shards)) {
      const removed = Array.from(s.ids).filter((id) => !wanted.has(id))
      if (removed.length === s.ids.size) {
        this.drop(s)
        continue
      }
      if (removed.length) {
        this.send(s, removed, false)
        removed.forEach((id) => {
          this.owners.delete(id)
          s.ids.delete(id)
        })
        this.handler.lost(removed)
      }
    }
    const missing = Array.from(wanted).filter((id) => !this.owners.has(id))
    while (missing.length) {
      let s = Array.from(this.shards).find((x) => x.ids.size < this.capacity)
      if (!s) {
        s = { ids: new Set(), last: 0, heartbeat: 0, opened: 0, attempt: 0, pending: new Map() }
        this.shards.add(s)
        this.connect(s)
      }
      const added = missing.splice(0, this.capacity - s.ids.size)
      for (const id of added) {
        this.owners.set(id, s)
        s.ids.add(id)
      }
      this.send(s, added, true)
    }
  }
  resync(id: string) {
    const s = this.owners.get(id)
    if (!s) return
    this.send(s, [id], false)
    this.handler.lost([id])
    this.send(s, [id], true)
  }
  close() {
    clearInterval(this.timer)
    for (const s of Array.from(this.shards)) this.drop(s)
  }
}
