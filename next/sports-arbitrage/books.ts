import type { Book, PolyBook } from './scan'

type Cursor = { epoch?: string; seq?: number }
type Change = Cursor & { asset_id: string; price: string; size: string; side: string }
export type PolyEvent = Cursor & {
  asset_id: string
  event_type: string
  asks: PolyBook['asks']
  price_changes?: Change[]
  assets_ids?: string[]
}
type Depth = { levels: Map<number, number>; received: number; cursor: Cursor }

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
  readonly books = new Map<string, Depth>()
  apply(msg: PolyEvent, now: number) {
    const dirty = new Set<string>(),
      resync = new Set<string>()
    if (msg.event_type === 'book') {
      const { asset_id: id, epoch, seq } = msg
      const old = this.books.get(id)
      if (epoch && !Number.isSafeInteger(seq)) throw Error('invalid sequence')
      if (old && epoch && epoch === old.cursor.epoch && seq! < old.cursor.seq!) return { dirty, resync }
      this.books.set(id, { levels: levels(msg.asks), received: now, cursor: { epoch, seq } })
      dirty.add(id)
    } else if (msg.event_type === 'price_change') {
      for (const c of msg.price_changes ?? []) {
        const id = c.asset_id,
          book = this.books.get(id)
        if (!book) continue
        const old = book.cursor
        if (c.epoch && !Number.isSafeInteger(c.seq)) throw Error('invalid sequence')
        if (old.epoch && old.epoch === c.epoch && c.seq! <= old.seq!) continue
        if (old.epoch && (c.epoch !== old.epoch || c.seq !== old.seq! + 1)) {
          this.books.delete(id)
          resync.add(id)
          dirty.add(id)
          continue
        }
        if (c.side !== 'BUY' && c.side !== 'SELL') throw Error('invalid side')
        book.cursor = { epoch: c.epoch, seq: c.seq }
        if (c.side === 'BUY') continue
        const price = Number(c.price),
          size = Number(c.size)
        if (!valid(price, size)) throw Error('invalid price change')
        if (size === 0) book.levels.delete(price)
        else book.levels.set(price, size)
        book.received = now
        dirty.add(id)
      }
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
      min_order_size: min,
      asks: Array.from(book.levels, ([price, size]) => ({ price: String(price), size: String(size) })),
    }
  }
}
