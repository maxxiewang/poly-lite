import { plausibleCost, thresholds, type Filter, type Basis } from './filters'
import { gzipSync, gunzipSync } from 'node:zlib'
import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Snapshot } from './scan'
import { scannablePair } from './books'

type Row = Snapshot['rows'][number]
type Quote = Row['quotes'][number]
export type Observation = { at: number; quote: Quote & { predictAt?: number; polyAt?: number } }
export type Period = {
  id: number
  firstAt: number
  lastAt: number
  endAt: number | null
  count: number
  peak: number
  state: 'open' | 'ended' | 'gap'
  market: Omit<Row, 'quotes'>
  first: Quote
  last: Quote
}
export type ArchivePage = { periods: Period[]; total: number; pages: number; counts: number[] }
export const staleMs = 120000

export function openArchive(dir = join(process.cwd(), 'sports-arbitrage', 'state')) {
  mkdirSync(dir, { recursive: true })
  const db = new Database(join(dir, 'opportunities.sqlite'))
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS sports_worker(id INTEGER PRIMARY KEY, details TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS latest(id INTEGER PRIMARY KEY, at INTEGER, snapshot TEXT);
    CREATE TABLE IF NOT EXISTS periods(
      id INTEGER PRIMARY KEY, identity TEXT NOT NULL, firstAt INTEGER, lastAt INTEGER,
      state TEXT, count INTEGER, peak REAL, market TEXT, first TEXT, last TEXT,
      size INTEGER, kind TEXT, search TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS open_period ON periods(identity) WHERE state='open';
    CREATE INDEX IF NOT EXISTS recent ON periods(lastAt DESC,id DESC);
    CREATE TABLE IF NOT EXISTS observations(
      period INTEGER, at INTEGER, quote TEXT, PRIMARY KEY(period,at));
  `)
  db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('periods') WHERE name='endAt'").get())
      db.exec('ALTER TABLE periods ADD COLUMN endAt INTEGER')
  }).immediate()
  return db
}

export function saveScan(db: Database.Database, s: Snapshot) {
  db.transaction(() => {
    const prev = db.prepare('SELECT at FROM latest WHERE id=1').get() as { at: number } | undefined
    if (prev && prev.at >= s.at) return
    recordRows(db, s.rows)
    publish(db, s)
  }).immediate()
}
export function publish(db: Database.Database, s: Snapshot) {
  db.prepare('INSERT OR REPLACE INTO latest VALUES(1,?,?)').run(
    s.at,
    gzipSync(JSON.stringify(s), { level: 1 }),
  )
}

// Stream updates for a single market must not close other markets' intervals.
export function recordRows(db: Database.Database, rows: Row[], partial = false) {
  const add =
    db.prepare(`INSERT INTO periods(identity,firstAt,lastAt,state,count,peak,market,first,last,size,kind,search)
    VALUES(?,?,?,'open',1,?,?,?,?,?,?,?)`)
  const update = db.prepare('UPDATE periods SET lastAt=?,count=count+1,peak=max(peak,?),last=? WHERE id=?')
  const observe = db.prepare('INSERT INTO observations VALUES(?,?,?)')
  const close = db.prepare('UPDATE periods SET state=?,endAt=? WHERE id=?')
  db.transaction(() => {
    if (!rows.length && partial) return
    const affected = new Set(rows.map((row) => row.id))
    const active = db.prepare("SELECT identity,id,lastAt FROM periods WHERE state='open'").all() as {
      identity: string
      id: number
      lastAt: number
    }[]
    const open = new Map(
      active.filter((x) => !partial || affected.has(JSON.parse(x.identity)[0])).map((x) => [x.identity, x]),
    )
    for (const { quotes, ...market } of rows) {
      for (const q of quotes) {
        if (!scannablePair(market, q.i, market.observedAt) || !plausibleCost(q.q, q.total)) continue
        const key = JSON.stringify([
          market.id,
          market.conditionId,
          market.tokens,
          market.question,
          market.labels,
          market.directions,
          market.predictTokens,
          q.i,
          q.q,
        ])
        let prior = open.get(key)
        open.delete(key)
        const at = Math.max(market.observedAt, (prior?.lastAt ?? -1) + 1)
        if (prior && at - prior.lastAt > staleMs) {
          close.run('gap', null, prior.id)
          prior = undefined
        }
        if (!(q.positive && q.pnl > 0 && q.total > 0 && q.total < q.q)) {
          if (prior) close.run('ended', at, prior.id)
          continue
        }
        const json = JSON.stringify({
          ...q,
          predictAt: market.exchangeTimes?.predict,
          polyAt: market.exchangeTimes?.poly[1 - q.i],
        })
        let id = prior?.id
        if (id) update.run(at, q.pnl, json, id)
        else
          id = Number(
            add.run(
              key,
              at,
              at,
              q.pnl,
              JSON.stringify(market),
              json,
              json,
              q.q,
              market.kind,
              [market.slug, market.question, market.id, ...market.labels, market.conditionId]
                .join(' ')
                .toLowerCase(),
            ).lastInsertRowid,
          )
        observe.run(id, at, json)
      }
    }
    // An absent quote may be a feed failure. Never infer a loss from a gap.
    for (const x of Array.from(open.values())) close.run('gap', null, x.id)
  }).immediate()
}

export function latestScan(db: Database.Database): Snapshot | null {
  const row = db.prepare('SELECT snapshot FROM latest WHERE id=1').get() as
    | { snapshot: string | Buffer }
    | undefined
  return row
    ? JSON.parse(typeof row.snapshot === 'string' ? row.snapshot : gunzipSync(row.snapshot).toString())
    : null
}

export function archivePage(
  db: Database.Database,
  page = 1,
  term = '',
  kind = '',
  size = 0,
  filter: Filter & { basis: Basis } = { basis: 'peak', metric: 'usd', min: 0, budget: 0 },
  legacy = false,
): ArchivePage {
  const column = filter.basis === 'first' ? 'first' : 'last'
  const profit = filter.basis === 'peak' ? 'peak' : `json_extract(${column},'$.pnl')`
  // In a fully hedged pair the minimum modeled payout is the net share count.
  const cost = filter.basis === 'peak' ? '(size-peak)' : `json_extract(${column},'$.total')`
  const metric =
    filter.metric === 'usd'
      ? profit
      : filter.metric === 'roi'
        ? `(100.0*${profit}/${cost})`
        : `(100.0*${profit}/size)`
  // Old observations lack per-leg exchange timestamps. Keep them available separately.
  const version = legacy
    ? "json_type(market,'$.exchangeTimes') IS NULL"
    : "json_type(market,'$.exchangeTimes')='object'"
  const base = `WHERE ${version} AND (?=0 OR size=?) AND (?='' OR kind=?) AND instr(search,?)>0 AND (?=0 OR ${cost}<=?+1e-9)`
  const args = [size, size, kind, kind, term.trim().toLowerCase(), filter.budget, filter.budget]
  const where = base + ` AND ${metric}+1e-9>=?`
  return db.transaction(() => {
    const fields = [filter.min, ...thresholds]
      .map((_, i) => `COUNT(*) FILTER (WHERE ${metric}+1e-9>=?) AS n${i}`)
      .join(',')
    const result = db
      .prepare('SELECT ' + fields + ' FROM periods ' + base)
      .get(filter.min, ...thresholds, ...args) as Record<string, number>
    const total = result.n0
    const counts = thresholds.map((_, i) => result['n' + (i + 1)])
    const rows = db
      .prepare(
        'SELECT id,firstAt,lastAt,endAt,count,peak,state,market,first,last FROM periods ' +
          where +
          ' ORDER BY lastAt DESC,id DESC LIMIT 20 OFFSET ?',
      )
      .all(...args, filter.min, (page - 1) * 20) as (Omit<Period, 'market' | 'first' | 'last'> & {
      market: string
      first: string
      last: string
    })[]
    return {
      total,
      counts,
      pages: Math.ceil(total / 20),
      periods: rows.map((r) => ({
        ...r,
        state: r.state === 'open' && Date.now() - r.lastAt > staleMs ? ('gap' as const) : r.state,
        market: JSON.parse(r.market),
        first: JSON.parse(r.first),
        last: JSON.parse(r.last),
      })),
    }
  })()
}
export function observations(db: Database.Database, id: number, page: number) {
  const rows = db
    .prepare('SELECT at,quote FROM observations WHERE period=? ORDER BY at LIMIT 50 OFFSET ?')
    .all(id, (page - 1) * 50) as { at: number; quote: string }[]
  return rows.map((r) => ({ at: r.at, quote: JSON.parse(r.quote) }))
}
