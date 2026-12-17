import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { createTrial } from '../sports-arbitrage/trial'
import settings from '../sports-arbitrage/trial.json'
import { LiveMarkets } from '../sports-arbitrage/live'
import { PolyDepth, type PolyEvent } from '../sports-arbitrage/books'
import type { PredictEvent } from '../sports-arbitrage/feed'
import { coverageOf, priceMarket, type Snapshot } from '../sports-arbitrage/scan'
import { openArchive, archivePage, recordRows } from '../sports-arbitrage/archive'

const book = (asset_id: string, price: string, seq = 1): PolyEvent => ({
  asset_id,
  event_type: 'book',
  timestamp: Date.now(),
  asks: [{ price, size: '20' }],
  epoch: 'a',
  seq,
})
const change = (seq: number, price: string, size: string, epoch = 'a'): PolyEvent => ({
  event_type: 'price_change',
  timestamp: Date.now(),
  asset_id: '',
  asks: [],
  price_changes: [{ asset_id: 'over', side: 'SELL', price, size, epoch, seq }],
})
const message = (bid: number, ts: number, status?: string) =>
  ({
    topic: (status ? 'predictTradingStatus' : 'predictOrderbook') + '/1',
    data: { marketId: 1, tradingStatus: status, bids: [[bid, 20]], asks: [[0.6, 20]], updateTimestampMs: ts },
  }) as PredictEvent
function setup() {
  const row = priceMarket(
    {
      id: 1,
      slug: 'nba-a-b',
      question: 'A vs B',
      kind: '胜负',
      conditionId: 'a',
      matched: true,
      linked: true,
      labels: ['A', 'B'],
      tokens: ['over', 'under'],
      polyFees: { rate: 0.05, exponent: 1 },
      bps: 200,
    },
    undefined,
    new Map(),
    Date.now(),
  )
  const s: Snapshot = {
    at: Date.now(),
    duration: 1,
    calls: { Predict: 1, CLOB: 1, Gamma: 1 },
    errors: {},
    rows: [row],
    coverage: { ...coverageOf([row]), complete: true, pages: 1, fetched: 1, duplicates: 0, excluded: 0 },
  }
  const poly = new Map(['over', 'under'].map((id) => [id, { asset_id: id, min_order_size: '5', asks: [] }]))
  return { s, audit: { poly, predict: new Map() } }
}
test('WS archives a positive spread that opens and closes entirely between dashboard polls', (t) => {
  const start = Date.now()
  t.mock.method(Date, 'now', () => start)
  const dir = mkdtempSync(join(tmpdir(), 'arb-ws-'))
  const db = openArchive(dir)
  try {
    const { s, audit } = setup()
    const resync: string[] = []
    const live = new LiveMarkets(
      (row) => recordRows(db, [row], true),
      (_, id) => resync.push(id),
    )
    live.replace(s, audit, Date.now())
    live.onPredict(message(0.5, start + 1, 'OPEN'))
    live.onPredict(message(0.5, start + 2))
    live.onPoly(book('under', '.55'))
    live.onPoly(book('over', '.49'))
    const page = () => archivePage(db, 1, '', '', 5)
    assert.equal(page().total, 0)
    live.onPoly(change(2, '.46', '10'))
    assert.equal(page().opportunities[0].state, 'open')
    live.onPredict(message(0.45, start + 3))
    assert.equal(page().opportunities[0].state, 'ended')
    assert.ok(page().opportunities[0].periods[0].endAt)
    live.onPredict(message(0.5, start + 2))
    assert.equal(page().total, 1)
    live.onPredict(message(0.5, start + 4))
    assert.equal(page().total, 2)
    live.onPoly(change(4, '.47', '20'))
    assert.equal(resync.at(-1), 'over')
    assert.equal(page().opportunities[0].state, 'gap')
    live.onPoly(book('over', '.46', 5))
    live.lost('predict', ['1'])
    assert.equal(page().opportunities[0].state, 'gap')
    live.onPredict(message(0.5, start + 5))
    assert.equal(page().total, 3)
    live.onPredict(message(0.5, start + 6, 'OPEN'))
    assert.equal(page().total, 4)
    live.onPredict(message(0.5, start + 7, 'PAUSED'))
    assert.equal(page().opportunities[0].state, 'gap')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
test('NEX snapshots, replayed deltas, stale snapshots, deletion, epoch change and gap recovery', (t) => {
  t.mock.method(Date, 'now', () => 1)
  const d = new PolyDepth()
  const initial = book('over', '.50')
  delete initial.epoch
  delete initial.seq
  d.apply(initial, 1)
  d.apply(change(20, '.47', '42'), 2)
  d.apply(change(20, '.47', '21'), 3)
  d.apply(book('over', '.51', 19), 4)
  assert.equal(d.books.get('over')?.levels.get(0.47), 42)
  d.apply(change(21, '.47', '0'), 5)
  assert.equal(d.books.get('over')?.levels.has(0.47), false)
  assert.ok(d.apply(change(22, '.46', '20', 'other'), 6).resync.has('over'))
  d.apply(change(23, '.45', '15'), 7)
  assert.equal(d.books.size, 0)
  d.apply(book('over', '.46', 24), 8)
  assert.equal(d.books.get('over')?.levels.get(0.46), 20)
})

import { EventEmitter } from 'node:events'
import WebSocket from 'ws'
import { Feed } from '../sports-arbitrage/feed'

test('transport echoes heartbeat, scopes credentials and restores subscriptions after disconnect', async () => {
  const sockets: Stub[] = []
  class Stub extends EventEmitter {
    readyState = 0
    sent: string[] = []
    constructor(
      readonly url: string,
      readonly options: { headers?: Record<string, string> },
    ) {
      super()
      sockets.push(this)
    }
    start() {
      this.readyState = 1
      this.emit('open')
    }
    send(text: string) {
      this.sent.push(text)
    }
    terminate() {
      this.readyState = 3
      this.emit('close', 1006)
    }
  }
  const lost: string[][] = []
  const handlers = { lost: (ids: string[]) => lost.push(ids), predict: () => {}, poly: () => {} }
  const pred = new Feed('predict', handlers, 'dummy', Stub as unknown as typeof WebSocket)
  const poly = new Feed('poly', handlers, undefined, Stub as unknown as typeof WebSocket)
  try {
    pred.sync(['42'])
    poly.sync(['o', 'u'])
    const [p, a] = sockets
    p.start()
    a.start()
    assert.equal(p.options.headers?.['x-api-key'], 'dummy')
    assert.equal(a.options.headers, undefined)
    assert.equal(p.url.includes('dummy'), false)
    assert.deepEqual(
      p.sent.map((x) => JSON.parse(x).params[0]),
      ['predictTradingStatus/42', 'predictOrderbook/42'],
    )
    p.emit('message', Buffer.from('{"topic":"heartbeat","data":123}'))
    assert.deepEqual(JSON.parse(p.sent[2]), { method: 'heartbeat', data: 123 })
    assert.deepEqual(JSON.parse(a.sent[0]).assets_ids, ['o', 'u'])
    poly.sync(['o', 'x'])
    assert.deepEqual(JSON.parse(a.sent[1]).assets_ids, ['u'])
    assert.equal(JSON.parse(a.sent[2]).operation, 'subscribe')
    assert.equal(poly.healthy('o', Date.now()), true)
    assert.equal(poly.healthy('o', Date.now() + 36000), false)
    assert.equal(poly.healthy('missing', Date.now()), false)
    poly.resync('o')
    assert.deepEqual(
      a.sent.slice(3).map((raw) => {
        const { operation, assets_ids } = JSON.parse(raw)
        return [operation, assets_ids]
      }),
      [
        ['unsubscribe', ['o']],
        ['subscribe', ['o']],
      ],
    )
    assert.deepEqual(lost.at(-1), ['o'])
    assert.equal(poly.healthy('x', Date.now()), true)
    a.terminate()
    assert.equal(poly.healthy('o', Date.now()), false)
    assert.equal(pred.healthy('42', Date.now()), true)
    assert.deepEqual(lost.at(-1), ['o', 'x'])
    await new Promise((resolve) => setTimeout(resolve, 1600))
    sockets[2].start()
    assert.deepEqual(JSON.parse(sockets[2].sent[0]).assets_ids, ['o', 'x'])
    poly.sync(['o', 'x', ...Array.from({ length: 199 }, (_, i) => String(i))])
    sockets[3].start()
    assert.equal(poly.healthy('198', Date.now()), true)
    sockets[3].terminate()
    assert.equal(poly.healthy('198', Date.now()), false)
    assert.equal(poly.healthy('o', Date.now()), true)
    assert.equal(poly.status(0).connected, 1)
    assert.equal(poly.status(0).connections, 2)
  } finally {
    pred.close()
    poly.close()
  }
})

test('unchanged WS levels can confirm a trade between dashboard reports without duplicate archive writes', (t) => {
  const db = new Database(':memory:')
  t.after(() => db.close())
  const trial = createTrial(db, { ...settings, mode: 'paper' })
  let now = 10000
  t.mock.method(Date, 'now', () => now)
  const { s, audit } = setup()
  const feed = {
    connected: 1,
    connections: 1,
    target: 1,
    books: 1,
    updates: 1,
    retries: 0,
    last: now,
    failures: 0,
  }
  s.live = { catalogAt: now, predict: feed, poly: feed, calculations: 0 }
  let changes = 0
  const live = new LiveMarkets(
    () => changes++,
    () => {},
    (row) => trial.update({ ...s, at: now }, row),
  )
  live.replace(s, audit, now)
  live.onPredict(message(0.59, now, 'OPEN'))
  live.onPredict(message(0.59, now))
  live.onPoly(book('over', '.5'))
  const history = () => db.prepare('SELECT at FROM paper_signals').all()
  for (let i = 1; i <= 8; i++) {
    assert.deepEqual(history(), [])
    now += 400
    live.onPredict(message(0.59, now))
    live.onPoly(book('over', '.5', i + 1))
  }
  assert.deepEqual(history(), [{ at: 13200 }])
  assert.equal(changes, 1)
})

test('Dec 16 false spike: expired, absent or skewed exchange times never make a paired quote', () => {
  const { s } = setup()
  const now = 1797404067164
  const quote = (pAt: number, cAt: number | undefined, price = '.1681', pBid = 0.99, received = now) => {
    return priceMarket(
      {
        ...s.rows[0],
        id: 5260467,
        kind: '大小分',
        question: 'Nuggets vs. Trail Blazers: O/U 230.5',
        labels: ['Over 230.5', 'Under 230.5'],
      },
      { at: now, book: { marketId: 5260467, updateTimestampMs: pAt, asks: [], bids: [[pBid, 300]] } },
      new Map([
        [
          'over',
          {
            at: received,
            book: {
              timestamp: cAt,
              asset_id: 'over',
              market: 'a',
              min_order_size: '5',
              asks: [{ price, size: '150' }],
            },
          },
        ],
      ]),
      now,
    )
  }
  const limit = settings.maxSkewMs
  for (const time of [undefined, NaN, now - limit - 1, now - 60000, now + 251]) {
    const r = quote(now, time, '.47', 0.56)
    assert.equal(r.reason, '盘口过期或不同步')
    assert.equal(r.quotes.length, 0)
  }
  assert.equal(quote(now, now, '.47', 0.56, now - limit - 1).quotes.length, 0)
  assert.equal(quote(now - 2000, now - 2000, '.47', 0.56).quotes.length, 0)
  const extreme = quote(now, now)
  assert.equal(extreme.reason, '双边成本异常，待核验')
  assert.equal(extreme.quotes.length, 0)
  const q = quote(now, now - limit, '.47', 0.56, now - limit).quotes.find((q) => q.q === 100)!
  assert.ok(q.positive)
  assert.equal(q.i, 1)
  assert.equal(q.polyPrice, 0.47)
  assert.equal(q.predictPrice.toFixed(2), '0.44')
})
test('Poly best ask contradicting cached levels invalidates them even on a bid-only change', (t) => {
  t.mock.method(Date, 'now', () => 1000)
  const d = new PolyDepth()
  const original = book('over', '.17')
  d.apply(original, 1000)
  const event = change(2, '.97', '8')
  event.price_changes![0] = { ...event.price_changes![0], side: 'BUY', best_ask: '.99', best_bid: '.97' }
  assert.ok(d.apply(event, 1001).resync.has('over'))
  assert.equal(d.asks('over', '5'), undefined)
  d.apply(book('over', '.17', 3), 1002)
  assert.ok(
    d.apply({ ...book('over', '.17'), event_type: 'best_bid_ask', best_ask: '.98' }, 1003).resync.has('over'),
  )
  d.apply(book('over', '.17', 4), 1004)
  const batch = change(5, '.17', '0')
  batch.price_changes!.push({ ...change(6, '.98', '10').price_changes![0], best_ask: '.98' })
  assert.equal(d.apply(batch, 1005).resync.size, 0)
  assert.deepEqual(d.asks('over', '5')?.asks, [{ price: '0.98', size: '10' }])
})
test('healthy quiet books remain visible until the catalogue expires and the archive closes as a gap', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sports-quiet-'))
  const db = openArchive(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { s, audit } = setup()
  const live = new LiveMarkets(
    (row) => recordRows(db, [row], true),
    () => {},
  )
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  live.replace(s, audit, now)
  live.onPredict(message(0.5, now, 'OPEN'))
  live.onPredict(message(0.5, now))
  live.onPoly(book('over', '.46'))
  assert.ok(live.snapshot(now + 1999)?.rows[0].quotes.some((q) => q.positive))
  assert.equal(archivePage(db).opportunities[0].state, 'open')
  assert.ok(live.snapshot(now + 10000)?.rows[0].quotes.some((q) => q.positive))
  assert.equal(live.snapshot(now + 120001)?.rows[0].quotes.length, 0)
  assert.equal(archivePage(db).opportunities[0].state, 'gap')
})

test('same-platform crossed Poly asks cannot become an apparent cross-platform opportunity', (t) => {
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { s, audit } = setup()
  const live = new LiveMarkets(
    () => {},
    () => {},
  )
  live.replace(s, audit, now)
  live.onPredict(message(0.5, now, 'OPEN'))
  live.onPredict(message(0.5, now))
  live.onPoly(book('under', '.17'))
  live.onPoly(book('over', '.46'))
  assert.equal(live.snapshot()?.rows[0].quotes.length, 0)
  assert.equal(live.snapshot()?.rows[0].reason, 'Poly 盘口交叉')
  live.onPoly(book('under', '.55', 2))
  assert.ok(live.snapshot()?.rows[0].quotes.some((q) => q.positive && q.i === 1))
})

test('a fresh Poly update can match a quiet Predict book, then loss of that subscription ends the interval', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sports-static-'))
  const db = openArchive(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  let now = 100000
  t.mock.method(Date, 'now', () => now)
  const { s, audit } = setup()
  const offline = new Set<string>(['under'])
  let triggers = 0
  const live = new LiveMarkets(
    (row) => recordRows(db, [row], true),
    () => {},
    (row) => {
      if (row.quotes.some((q) => q.positive)) triggers++
    },
    (_, id) => !offline.has(id),
  )
  live.replace(s, audit, now)
  live.onPredict(message(0.56, now, 'OPEN'))
  live.onPredict(message(0.56, now))
  now += 10000
  live.onPoly(book('over', '.47'))
  const row = live.snapshot()!.rows[0]
  assert.equal(live.currentRow(row.id), row)
  assert.equal(live.currentRow(-1), undefined)
  const q = row.quotes.find((q) => q.q === 5 && q.i === 1)!
  assert.ok(q.positive)
  assert.equal(q.predictPrice.toFixed(2), '0.44')
  assert.equal(q.polyPrice.toFixed(2), '0.47')
  const history = () => archivePage(db, 1, '', '', 5)
  assert.equal(history().total, 1)
  assert.equal(history().opportunities[0].state, 'open')
  const stored = JSON.parse(
    (
      db
        .prepare('SELECT quote FROM observations WHERE period=?')
        .get(history().opportunities[0].periods[0].id) as {
        quote: string
      }
    ).quote,
  )
  assert.equal(stored.polyAt - stored.predictAt, 10000)
  assert.equal(triggers, 1)
  live.lost('poly', ['under'])
  assert.equal(triggers, 1)
  assert.equal(history().opportunities[0].state, 'open')
  offline.add('over')
  assert.equal(live.snapshot()!.rows[0].quotes.length, 0)
  assert.equal(history().opportunities[0].state, 'gap')
  live.lost('poly', ['over'])
  offline.clear()
  live.onPoly(change(2, '.47', '20'))
  assert.equal(live.snapshot()!.rows[0].quotes.length, 0)
  live.onPoly(book('over', '.47', 3))
  assert.equal(history().total, 2)
  live.lost('predict', ['1'])
  assert.equal(live.currentRow(row.id)?.quotes.length, 0)
  assert.equal(live.snapshot()!.rows[0].quotes.length, 0)
})

test('stream scanning still rejects missing timestamps, future timestamps, crossed or implausible books', (t) => {
  const now = 100000
  t.mock.method(Date, 'now', () => now)
  const { s, audit } = setup()
  const live = new LiveMarkets(
    () => {},
    () => {},
  )
  live.replace(s, audit, now)
  live.onPredict(message(0.56, now, 'OPEN'))
  live.onPredict(message(0.56, now))
  live.onPoly({ ...book('over', '.47'), timestamp: undefined })
  assert.equal(live.snapshot()!.coverage.priced, 0)
  live.onPoly(change(2, '.47', '20'))
  assert.equal(live.snapshot()!.coverage.priced, 0)
  live.onPoly({ ...book('over', '.47', 2), timestamp: now + 251 })
  assert.equal(live.snapshot()!.coverage.priced, 0)
  live.lost('poly', ['over'])
  live.onPoly(book('over', '.03'))
  assert.equal(live.snapshot()!.rows[0].reason, '双边成本异常，待核验')
  assert.equal(live.snapshot()!.coverage.priced, 0)
  live.onPoly(book('over', '.47', 2))
  assert.equal(live.snapshot()!.coverage.priced, 1)
  live.onPredict({
    ...message(0.56, now),
    data: { ...message(0.56, now).data, updateTimestampMs: undefined },
  })
  assert.equal(live.snapshot()!.coverage.priced, 0)
})

test('a REST-rejected Poly ask cannot retrigger from Predict ticks or stale snapshots after cooldown', (t) => {
  let now = 100000
  t.mock.method(Date, 'now', () => now)
  const { s, audit } = setup()
  const requests: string[] = []
  const changes: boolean[] = []
  let signals = 0
  const live = new LiveMarkets(
    (row) => changes.push(row.quotes.some((q) => q.positive)),
    (side, token) => requests.push(side + '/' + token),
    (row) => {
      if (row.quotes.some((q) => q.positive && q.i === 1)) signals++
    },
  )
  live.replace(s, audit, now)
  requests.length = 0
  live.onPoly(book('under', '.55'))
  const old = book('over', '.46')
  live.onPoly(old)
  now += 25637
  live.onPredict(message(0.5, now, 'OPEN'))
  live.onPredict(message(0.5, now))
  const version = live.poly.books.get('over')!.askVersion
  assert.equal(signals, 1)
  assert.equal(live.invalidatePoly('over', version, Number(old.timestamp) - 1), 'older-rest')
  assert.ok(live.currentRow(1)?.quotes.some((q) => q.positive))
  assert.equal(live.invalidatePoly('over', version, now), 'requested')
  assert.equal(live.invalidatePoly('over', version, now), 'updated')
  assert.deepEqual(requests, ['poly/over'])
  assert.deepEqual(changes, [true, false])
  assert.equal(
    live.currentRow(1)?.quotes.some((q) => q.i === 1),
    false,
  )
  assert.ok(live.poly.books.has('under'))
  assert.ok(live.predict.has(1))
  now += settings.minWaitMs + 5
  live.onPredict(message(0.5, now))
  live.onPoly(old)
  live.onPoly(change(2, '.46', '100'))
  live.onPredict(message(0.5, now))
  assert.equal(signals, 1)
  assert.equal(live.poly.books.has('over'), false)
  assert.deepEqual(requests, ['poly/over'])
  live.onPoly(book('over', '.57', 3))
  assert.ok(live.poly.books.has('over'))
  assert.equal(signals, 1)
  live.onPoly(change(4, '.46', '20'))
  assert.equal(signals, 2)
  assert.equal(live.invalidatePoly('over', version, now), 'updated')
  assert.ok(live.poly.books.has('over'))
  assert.deepEqual(requests, ['poly/over'])
})
