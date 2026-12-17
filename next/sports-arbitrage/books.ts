import type { Book, PolyBook } from './scan'
import settings from './trial.json'

// Receipt time alone cannot distinguish a delayed/replayed WS snapshot from a fresh book.
type Timing = Pick<typeof settings, 'maxSkewMs' | 'maxBookAgeMs'>
export function synchronized(p: number, c: number, now: number, limits: Timing, clockTolerance = 0) {
  return (
    Number.isSafeInteger(p) &&
    Number.isSafeInteger(c) &&
    Math.min(p, c) > 0 &&
    Math.max(p, c) <= now + clockTolerance &&
    now - Math.min(p, c) < limits.maxBookAgeMs &&
    Math.abs(p - c) <= limits.maxSkewMs
  )
}

type Timestamps = { predict?: number; poly: (number | undefined)[] }
export type BookTimes = { bookTimes?: Timestamps; exchangeTimes?: Timestamps; streamCatalogAt?: number }
export function freshPair(row: BookTimes, i: number, now: number, limits: Timing = settings) {
  return (
    synchronized(Number(row.bookTimes?.predict), Number(row.bookTimes?.poly[1 - i]), now, limits) &&
    synchronized(Number(row.exchangeTimes?.predict), Number(row.exchangeTimes?.poly[1 - i]), now, limits, 250)
  )
}

function validExchangeTime(changed: number, received: number) {
  return Number.isSafeInteger(changed) && changed > 0 && changed <= received + 250
}

// Only LiveMarkets supplies a catalogue timestamp, after checking the owning sockets.
// A WS update time describes the last change, not the age of an unchanged order.
export function scannablePair(row: BookTimes, i: number, now: number, limits: Timing = settings) {
  if (row.streamCatalogAt == null) return freshPair(row, i, now, limits)
  if (!(row.streamCatalogAt > 0 && row.streamCatalogAt <= now && now - row.streamCatalogAt <= 120000))
    return false
  function validTime(received?: number, changed?: number) {
    return (
      received != null &&
      changed != null &&
      Number.isSafeInteger(received) &&
      received > 0 &&
      received <= now &&
      validExchangeTime(changed, received)
    )
  }
  return (
    validTime(row.bookTimes?.predict, row.exchangeTimes?.predict) &&
    validTime(row.bookTimes?.poly[1 - i], row.exchangeTimes?.poly[1 - i])
  )
}

type Cursor = { epoch?: string; seq?: number }
type Change = Cursor & {
  best_ask?: string
  best_bid?: string
  asset_id: string
  price: string
  size: string
  side: string
}
export type PolyEvent = Cursor & {
  timestamp?: string | number
  market?: string
  best_ask?: string
  best_bid?: string
  asset_id: string
  event_type: string
  asks: PolyBook['asks']
  price_changes?: Change[]
  assets_ids?: string[]
}
type Depth = {
  askVersion: number
  timestamp: number
  market?: string
  levels: Map<number, number>
  received: number
  cursor: Cursor
}

function valid(p: number, n: number) {
  return p > 0 && p < 1 && Number.isFinite(n) && n >= 0
}
function levels(asks: PolyBook['asks']) {
  const result = new Map<number, number>()
  for (const l of asks) {
    const p = Number(l.price),
      n = Number(l.size)
    if (!valid(p, n)) throw Error('invalid depth')
    if (n) result.set(p, n)
  }
  return result
}
export function validPredict(book: Book) {
  return [book.asks, book.bids].every((a) => Array.isArray(a) && a.every(([p, n]) => valid(p, n) && n > 0))
}

export class PolyDepth {
  // Deltas mutate levels in place, and multiple updates can share a timestamp.
  private nextAskVersion = 0
  readonly books = new Map<string, Depth>()
  apply(msg: PolyEvent, now: number) {
    const dirty = new Set<string>(),
      resync = new Set<string>()
    const timestamp = Number(msg.timestamp)
    const invalidate = (id: string) => {
      this.books.delete(id)
      resync.add(id)
      dirty.add(id)
    }
    function disagrees(book: Depth, top: { best_bid?: string; best_ask?: string }) {
      const ask = Math.min(1, ...Array.from(book.levels.keys()))
      return (
        (top.best_ask != null && Number(top.best_ask) !== ask) ||
        (top.best_bid != null && Number(top.best_bid) >= ask)
      )
    }
    if (msg.event_type === 'book') {
      const { asset_id: id, epoch, seq } = msg
      const old = this.books.get(id)
      if (epoch && !Number.isSafeInteger(seq)) throw Error('invalid sequence')
      if (old && epoch && epoch === old.cursor.epoch && seq! < old.cursor.seq!) return { dirty, resync }
      if (!validExchangeTime(timestamp, now) || (old && timestamp < old.timestamp)) {
        invalidate(id)
        return { dirty, resync }
      }
      const book = {
        askVersion: ++this.nextAskVersion,
        levels: levels(msg.asks),
        received: now,
        timestamp,
        market: msg.market,
        cursor: { epoch, seq },
      }
      this.books.set(id, book)
      if (disagrees(book, msg)) invalidate(id)
      dirty.add(id)
    } else if (msg.event_type === 'best_bid_ask') {
      const book = this.books.get(msg.asset_id)
      if (book && timestamp >= book.timestamp && disagrees(book, msg)) invalidate(msg.asset_id)
    } else if (msg.event_type === 'price_change') {
      const tops = new Map<string, Change>()
      for (const c of msg.price_changes ?? []) {
        const id = c.asset_id,
          book = this.books.get(id)
        if (!book) continue
        const old = book.cursor
        if (c.epoch && !Number.isSafeInteger(c.seq)) throw Error('invalid sequence')
        if (old.epoch && old.epoch === c.epoch && c.seq! <= old.seq!) continue
        if (
          (old.epoch && (c.epoch !== old.epoch || c.seq !== old.seq! + 1)) ||
          !validExchangeTime(timestamp, now) ||
          timestamp < book.timestamp ||
          (book.market && msg.market && book.market !== msg.market)
        ) {
          invalidate(id)
          continue
        }
        if (c.side !== 'BUY' && c.side !== 'SELL') throw Error('invalid side')
        book.cursor = { epoch: c.epoch, seq: c.seq }
        tops.set(id, c)
        if (c.side === 'BUY') continue
        const price = Number(c.price),
          size = Number(c.size)
        if (!valid(price, size)) throw Error('invalid price change')
        if (size === 0) book.levels.delete(price)
        else book.levels.set(price, size)
        book.askVersion = ++this.nextAskVersion
        book.received = now
        book.timestamp = timestamp
        dirty.add(id)
      }
      // A single message can replace several levels. Compare the final best ask,
      // including on BUY events, without refreshing the age of untouched asks.
      tops.forEach((top, id) => {
        const book = this.books.get(id)
        if (book && disagrees(book, top)) invalidate(id)
      })
    }
    return { dirty, resync }
  }
  agrees(token: string, rest: PolyBook) {
    const current = this.books.get(token)?.levels
    if (!current) return false
    const reference = levels(rest.asks)
    return current.size === reference.size && Array.from(reference).every(([p, n]) => current.get(p) === n)
  }
  asks(token: string, min: string) {
    const book = this.books.get(token)
    if (!book) return
    return {
      asset_id: token,
      timestamp: book.timestamp,
      market: book.market,
      min_order_size: min,
      asks: Array.from(book.levels, ([price, size]) => ({ price: String(price), size: String(size) })),
    }
  }
}
