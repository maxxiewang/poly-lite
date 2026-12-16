import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Snapshot } from './scan'

type Row = Snapshot['rows'][number]
type Quote = Row['quotes'][number]
export type Observation = { at: number; quote: Quote }
export type Period = {
  id: number
  firstAt: number
  lastAt: number
  count: number
  peak: number
  state: 'open' | 'ended' | 'gap'
  market: Omit<Row, 'quotes'>
  first: Quote
  last: Quote
}
export type ArchivePage = { periods: Period[]; total: number; pages: number }
export const staleMs = 120000

export function openArchive(dir = join(process.cwd(), 'sports-arbitrage', 'state')) {
  mkdirSync(dir, { recursive: true })
  const db = new Database(join(dir, 'opportunities.sqlite'))
  db.pragma('journal_mode = WAL')
  db.exec(`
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
  return db
}

export function saveScan(db: Database.Database, s: Snapshot) {
  const add =
    db.prepare(`INSERT INTO periods(identity,firstAt,lastAt,state,count,peak,market,first,last,size,kind,search)
    VALUES(?,?,?,'open',1,?,?,?,?,?,?,?)`)
  const update = db.prepare('UPDATE periods SET lastAt=?,count=count+1,peak=max(peak,?),last=? WHERE id=?')
  const observe = db.prepare('INSERT INTO observations VALUES(?,?,?)')
  const close = db.prepare('UPDATE periods SET state=? WHERE id=?')
  db.transaction(() => {
    const prev = db.prepare('SELECT at FROM latest WHERE id=1').get() as { at: number } | undefined
    if (prev && prev.at >= s.at) return
    const active = db.prepare("SELECT identity,id,lastAt FROM periods WHERE state='open'").all() as {
      identity: string
      id: number
      lastAt: number
    }[]
    const open = new Map(active.map((x) => [x.identity, x]))
    for (const { quotes, ...market } of s.rows) {
      for (const q of quotes) {
        const key = JSON.stringify([
          market.id,
          market.conditionId,
          market.tokens,
          market.question,
          market.labels,
          q.i,
          q.q,
        ])
        let prior = open.get(key)
        open.delete(key)
        const at = market.observedAt
        if (prior && at - prior.lastAt > staleMs) {
          close.run('gap', prior.id)
          prior = undefined
        }
        if (!(q.positive && q.pnl > 0 && q.total > 0 && q.total < q.q)) {
          if (prior) close.run('ended', prior.id)
          continue
        }
        const json = JSON.stringify(q)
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
    for (const x of Array.from(open.values())) close.run('gap', x.id)
    db.prepare('INSERT OR REPLACE INTO latest VALUES(1,?,?)').run(s.at, JSON.stringify(s))
  }).immediate()
}

export function latestScan(db: Database.Database): Snapshot | null {
  const row = db.prepare('SELECT snapshot FROM latest WHERE id=1').get() as { snapshot: string } | undefined
  return row ? JSON.parse(row.snapshot) : null
}

export function archivePage(db: Database.Database, page = 1, term = '', kind = '', size = 0): ArchivePage {
  const where = "WHERE (?=0 OR size=?) AND (?='' OR kind=?) AND instr(search,?)>0"
  const args = [size, size, kind, kind, term.trim().toLowerCase()]
  return db.transaction(() => {
    const { total } = db.prepare('SELECT COUNT(*) total FROM periods ' + where).get(...args) as {
      total: number
    }
    const rows = db
      .prepare(
        'SELECT id,firstAt,lastAt,count,peak,state,market,first,last FROM periods ' +
          where +
          ' ORDER BY lastAt DESC,id DESC LIMIT 20 OFFSET ?',
      )
      .all(...args, (page - 1) * 20) as (Omit<Period, 'market' | 'first' | 'last'> & {
      market: string
      first: string
      last: string
    })[]
    return {
      total,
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
