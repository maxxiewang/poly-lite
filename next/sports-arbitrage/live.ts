import { freshPair, PolyDepth, validPredict, type PolyEvent } from './books'
import type { PredictEvent } from './feed'
import {
  coverageOf,
  priceMarket,
  type LiveRow,
  type Snapshot,
  type Book,
  type Audit,
  type PolyBook,
} from './scan'

type Side = 'predict' | 'poly'
export class LiveMarkets {
  readonly predict = new Map<number, { book: Book; received: number }>()
  readonly poly = new PolyDepth()
  readonly trading = new Map<number, boolean>()
  private resolved = new Set<string>()
  private markets = new Map<number, LiveRow>()
  private assets = new Map<string, number>()
  private minimum = new Map<string, string>()
  private catalog?: Snapshot
  calculations = 0
  constructor(
    private changed: (row: LiveRow) => void,
    private resync: (side: Side, id: string) => void,
    private onQuote?: (row: LiveRow) => void,
  ) {}
  replace(snapshot: Snapshot, audit: Audit, started: number) {
    const old = this.markets
    this.catalog = snapshot
    this.markets = new Map()
    this.assets.clear()
    this.minimum.clear()
    for (const meta of snapshot.rows) {
      this.markets.set(meta.id, { ...meta, quotes: [] })
      old.delete(meta.id)
      for (const token of meta.tokens ?? []) {
        this.assets.set(token, meta.id)
        const rest = audit.poly.get(token)
        const current = this.poly.books.get(token)
        if (rest && Number(rest.min_order_size) > 0) this.minimum.set(token, rest.min_order_size)
        if (!current || (rest && current.received < started && !this.poly.agrees(token, rest))) {
          this.poly.books.delete(token)
          this.resync('poly', token)
        }
      }
      const current = this.predict.get(meta.id)
      const rest = audit.predict.get(meta.id)
      if (
        !current ||
        !this.trading.has(meta.id) ||
        (rest &&
          current.received < started &&
          JSON.stringify([rest.asks, rest.bids]) !== JSON.stringify([current.book.asks, current.book.bids]))
      ) {
        this.predict.delete(meta.id)
        this.trading.delete(meta.id)
        this.resync('predict', String(meta.id))
      }
      this.reprice(meta.id, false)
    }
    old.forEach((row) => {
      if (row.quotes.some((q) => q.positive)) this.changed({ ...row, quotes: [] })
    })
  }
  onPredict(message: PredictEvent) {
    const book = message.data
    const id = Number(book.marketId)
    if (!this.markets.has(id)) return
    if (message.topic === 'predictTradingStatus/' + id) {
      const open = book.tradingStatus === 'OPEN'
      const previous = this.trading.get(id)
      this.trading.set(id, open)
      if (!open || previous === false) this.predict.delete(id)
      if (open && previous === false) this.resync('predict', String(id))
    } else if (message.topic === 'predictOrderbook/' + id) {
      if (!validPredict(book)) throw Error('invalid Predict depth')
      const prev = this.predict.get(id)
      if (prev && Number(book.updateTimestampMs) < Number(prev.book.updateTimestampMs)) return
      this.predict.set(id, { book, received: Date.now() })
    } else return
    this.reprice(id)
  }
  onPoly(msg: PolyEvent) {
    const { dirty, resync } = this.poly.apply(msg, Date.now())
    if (msg.event_type === 'market_resolved') {
      for (const id of msg.assets_ids ?? []) {
        this.resolved.add(id)
        dirty.add(id)
      }
    }
    resync.forEach((id) => this.resync('poly', id))
    const ids = new Set<number>()
    dirty.forEach((token) => {
      const id = this.assets.get(token)
      if (id != null) ids.add(id)
    })
    ids.forEach((id) => this.reprice(id))
  }
  lost(side: Side, keys: string[]) {
    const ids = new Set<number>()
    for (const key of keys) {
      if (side === 'predict') {
        const id = Number(key)
        this.predict.delete(id)
        this.trading.delete(id)
        ids.add(id)
      } else {
        this.poly.books.delete(key)
        const id = this.assets.get(key)
        if (id != null) ids.add(id)
      }
    }
    ids.forEach((id) => this.reprice(id))
  }
  private reprice(id: number, record = true) {
    const row = this.markets.get(id)
    if (!row) return
    const now = Date.now()
    const p = this.predict.get(id)
    const trading = this.trading.get(id)
    const reason =
      (!this.catalog || now - this.catalog.at > 120000 ? '目录已过期' : row.blocked) ||
      (!p
        ? '等待 Predict 快照'
        : trading !== true
          ? '等待 Predict 开盘确认'
          : row.tokens?.some((t) => this.resolved.has(t))
            ? '市场已结束'
            : row.tokens?.some((t) => !this.minimum.has(t))
              ? '缺少 Poly 最小订单'
              : undefined)
    let next: LiveRow
    if (reason || !p) {
      next = { ...row, quotes: [], observedAt: now, hasBook: !!p, reason: reason || '等待盘口' }
    } else {
      const depth = new Map<string, { book: PolyBook; at: number }>()
      for (const token of row.tokens ?? []) {
        const book = this.poly.asks(token, this.minimum.get(token)!)
        if (book) depth.set(token, { book, at: this.poly.books.get(token)!.received })
      }
      this.calculations++
      next = priceMarket(row, { book: p.book, at: p.received }, depth, now)
    }
    this.markets.set(id, next)
    if (!record) return
    const positive = (r: LiveRow) => r.quotes.filter((q) => q.positive)
    const before = positive(row),
      after = positive(next)
    if (before.length || after.length) {
      // Even a same-price book refresh can complete the two-sided confirmation window.
      this.onQuote?.(next)
      if (JSON.stringify(before) !== JSON.stringify(after)) this.changed(next)
    }
  }
  snapshot(now = Date.now()): Snapshot | undefined {
    const catalog = this.catalog
    if (!catalog) return
    const rows = Array.from(this.markets.values(), (row) => {
      if (!row.quotes.length) return row
      const quotes = row.quotes.filter(({ i }) => freshPair(row, i, now))
      if (quotes.length === row.quotes.length) return row
      const next = { ...row, quotes, reason: '盘口过期或不同步', observedAt: now }
      this.markets.set(row.id, next)
      if (row.quotes.some((q) => q.positive && !quotes.includes(q))) this.changed(next)
      return next
    })
    return { ...catalog, at: now, rows, coverage: { ...catalog.coverage, ...coverageOf(rows) } }
  }
}
