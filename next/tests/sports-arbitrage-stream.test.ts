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
  asks: [{ price, size: '20' }],
  epoch: 'a',
  seq,
})
const change = (seq: number, price: string, size: string, epoch = 'a'): PolyEvent => ({
  event_type: 'price_change',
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
test('WS archives a positive spread that opens and closes entirely between dashboard polls', () => {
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
    live.onPredict(message(0.5, 1, 'OPEN'))
    live.onPredict(message(0.5, 2))
    live.onPoly(book('under', '.55'))
    live.onPoly(book('over', '.49'))
    const page = () => archivePage(db, 1, '', '', 5)
    assert.equal(page().total, 0)
    live.onPoly(change(2, '.46', '10'))
    assert.equal(page().periods[0].state, 'open')
    live.onPredict(message(0.45, 3))
    assert.equal(page().periods[0].state, 'ended')
    assert.ok(page().periods[0].endAt)
    live.onPredict(message(0.5, 2))
    assert.equal(page().total, 1)
    live.onPredict(message(0.5, 4))
    assert.equal(page().total, 2)
    live.onPoly(change(4, '.47', '20'))
    assert.equal(resync.at(-1), 'over')
    assert.equal(page().periods[0].state, 'gap')
    live.onPoly(book('over', '.46', 5))
    live.lost('predict', ['1'])
    assert.equal(page().periods[0].state, 'gap')
    live.onPredict(message(0.5, 5))
    assert.equal(page().total, 3)
    live.onPredict(message(0.5, 6, 'OPEN'))
    assert.equal(page().total, 4)
    live.onPredict(message(0.5, 7, 'PAUSED'))
    assert.equal(page().periods[0].state, 'gap')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
test('NEX snapshots, replayed deltas, stale snapshots, deletion, epoch change and gap recovery', () => {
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
    a.terminate()
    assert.deepEqual(lost.at(-1), ['o', 'x'])
    await new Promise((resolve) => setTimeout(resolve, 1600))
    sockets[2].start()
    assert.deepEqual(JSON.parse(sockets[2].sent[0]).assets_ids, ['o', 'x'])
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
