import type { Alert } from './logic'
import type { Breach } from './breach'
import type { Appointment } from './review'
import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { getDatabase } from '../database/db'

export type PositionState = 'watching' | 'paused' | 'reviewing' | 'sizing' | 'exiting' | 'submitting' | 'reconciling' | 'unknown' | 'done'
export type StopPosition = {
  wallet: string; token: string; condition_id: string; title: string; initial: number; remaining: number
  state: PositionState; order_id: string | null; requested: number; attempt: string | null
  note: string; updated_at: number
}
export function executionWallet(env = process.env) {
  return (env.POLYMARKET_FUNDER_ADDRESS || env.POLYMARKET_WALLET_ADDRESS || '').trim().toLowerCase()
}
export class StopStore {
  constructor(readonly db: Database.Database) {
    db.pragma('synchronous = FULL')
    db.exec(`CREATE TABLE IF NOT EXISTS weather_stop_worker_status (wallet TEXT PRIMARY KEY, at INTEGER NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS weather_stop_cohorts (wallet TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS weather_stop_positions (
        wallet TEXT NOT NULL, token TEXT NOT NULL, condition_id TEXT NOT NULL, title TEXT NOT NULL,
        initial REAL NOT NULL, remaining REAL NOT NULL, state TEXT NOT NULL,
        order_id TEXT, requested REAL NOT NULL DEFAULT 0, attempt TEXT, note TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL,
        PRIMARY KEY(wallet, token));
      CREATE TABLE IF NOT EXISTS weather_execution_locks (
        wallet TEXT NOT NULL, token TEXT NOT NULL, request_id TEXT NOT NULL, owner TEXT NOT NULL,
        created_at INTEGER NOT NULL, PRIMARY KEY(wallet, token));
      CREATE TABLE IF NOT EXISTS weather_stop_reviews (
        wallet TEXT NOT NULL, token TEXT NOT NULL, due INTEGER NOT NULL DEFAULT 0,
        metar TEXT, reason TEXT, percent REAL, target REAL, PRIMARY KEY(wallet,token));
      CREATE TABLE IF NOT EXISTS weather_stop_events (
        id INTEGER PRIMARY KEY, at INTEGER NOT NULL, wallet TEXT NOT NULL, token TEXT, event TEXT NOT NULL, details TEXT NOT NULL);`)
    db.transaction(() => {
      const columns = db.pragma('table_info(weather_stop_reviews)') as { name: string }[]
      if (!columns.some(c => c.name === 'appointment')) db.exec('ALTER TABLE weather_stop_reviews ADD COLUMN appointment TEXT')
      if (!columns.some(c => c.name === 'alert')) db.exec('ALTER TABLE weather_stop_reviews ADD COLUMN alert TEXT')
    }).immediate()
  }
  heartbeat(wallet: string, payload: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO weather_stop_worker_status VALUES (?,?,?)').run(wallet,Date.now(),JSON.stringify(payload))
  }
  health(wallet: string) {
    const r = this.db.prepare('SELECT at,payload FROM weather_stop_worker_status WHERE wallet=?').get(wallet) as { at:number;payload:string } | undefined
    if (!r) return null
    const payload = JSON.parse(r.payload)
    const fresh = Date.now()-r.at < 30000
    return { ...payload,at:r.at,fresh,healthy:fresh && payload.phase !== 'initialization_failed' }
  }
  initialized(wallet: string) { return !!this.db.prepare('SELECT 1 FROM weather_stop_cohorts WHERE wallet=?').get(wallet) }
  initialize(wallet: string, positions: { token: string; conditionId: string; title: string; size: number }[]) {
    return this.db.transaction(() => {
      if (this.initialized(wallet)) return false
      for (const p of positions) this.db.prepare(`INSERT INTO weather_stop_positions
        (wallet,token,condition_id,title,initial,remaining,state,updated_at) VALUES (?,?,?,?,?,?,'watching',?)`)
        .run(wallet,p.token,p.conditionId,p.title,p.size,p.size,Date.now())
      this.db.prepare('INSERT INTO weather_stop_cohorts VALUES (?,?)').run(wallet,Date.now())
      return true
    }).immediate()
  }
  review(wallet: string, token: string) {
    const row = this.db.prepare('SELECT * FROM weather_stop_reviews WHERE wallet=? AND token=?').get(wallet,token) as
      { alert:Alert|null;due:number;metar:string|null;reason:string|null;percent:number|null;target:number|null;appointment:string|null } | undefined
    return row && { ...row, appointment: row.appointment ? JSON.parse(row.appointment) as Appointment : null }
  }
  endReview(wallet:string, token:string, updatedAt:number) {
    return this.db.transaction(() => {
      const p = this.get(wallet,token)
      if (!p || p.updated_at !== updatedAt || !['watching','reviewing','paused'].includes(p.state)
        || this.lock(wallet,token)) return false
      this.db.prepare('DELETE FROM weather_stop_reviews WHERE wallet=? AND token=?').run(wallet,token)
      this.save({...p,state:'done',note:'manual_review_ended'})
      this.event(wallet,token,'manual_review_ended',{marketTitle:p.title,previousState:p.state})
      return true
    }).immediate()
  }
  sync(wallet: string, positions: {token:string;conditionId:string;title:string;size:number;breach?:Breach}[]) {
    const active = new Set(positions.map(p => p.token))
    this.db.transaction(() => {
      this.initialize(wallet,positions)
      for (const p of positions) {
        const previous = this.get(wallet,p.token)
        if (previous?.state === 'done' && !['temperature_exceeded','manual_review_ended'].includes(previous.note) && !this.review(wallet,p.token)) {
          this.save({...previous,state:'watching',remaining:p.size,note:'awaiting_dsh_review'})
        }
        this.db.prepare(`INSERT INTO weather_stop_positions(wallet,token,condition_id,title,initial,remaining,state,updated_at)
          VALUES(?,?,?,?,?,?,'watching',?) ON CONFLICT(wallet,token) DO UPDATE SET remaining=excluded.remaining
          WHERE weather_stop_positions.state IN ('watching','reviewing','paused')`).run(wallet,p.token,p.conditionId,p.title,p.size,p.size,Date.now())
        if (p.breach) {
          const current = this.get(wallet,p.token)!
          if (!['watching','paused','reviewing'].includes(current.state) || this.lock(wallet,p.token)) continue
          this.db.prepare('DELETE FROM weather_stop_reviews WHERE wallet=? AND token=?').run(wallet,p.token)
          this.save({...current,state:'done',note:'temperature_exceeded'})
          this.event(wallet,p.token,'temperature_exceeded',{marketTitle:p.title,...p.breach})
        }
      }
      for (const p of this.positions(wallet)) {
        if (active.has(p.token) || this.lock(wallet,p.token) || ['unknown','submitting','reconciling'].includes(p.state)) continue
        this.db.prepare('DELETE FROM weather_stop_reviews WHERE wallet=? AND token=?').run(wallet,p.token)
        this.db.prepare('DELETE FROM weather_stop_positions WHERE wallet=? AND token=?').run(wallet,p.token)
        this.event(wallet,p.token,'position_left_monitor',{ marketTitle:p.title, previousState:p.state })
      }
    }).immediate()
  }
  positions(wallet: string) { return this.db.prepare('SELECT * FROM weather_stop_positions WHERE wallet=?').all(wallet) as StopPosition[] }
  get(wallet: string, token: string) { return this.db.prepare('SELECT * FROM weather_stop_positions WHERE wallet=? AND token=?').get(wallet,token) as StopPosition | undefined }
  save(p: StopPosition) {
    this.db.prepare(`UPDATE weather_stop_positions SET remaining=@remaining,state=@state,order_id=@order_id,
      requested=@requested,attempt=@attempt,note=@note,updated_at=@updated_at WHERE wallet=@wallet AND token=@token`)
      .run({ ...p, updated_at: Date.now() })
  }
  event(wallet: string, token: string | null, event: string, details: unknown = {}) {
    this.db.prepare('INSERT INTO weather_stop_events(at,wallet,token,event,details) VALUES (?,?,?,?,?)')
      .run(Date.now(),wallet,token,event,JSON.stringify(details))
    this.db.prepare('DELETE FROM weather_stop_events WHERE id < (SELECT max(id)-20000 FROM weather_stop_events)').run()
  }
  lock(wallet: string, token: string) {
    return this.db.prepare('SELECT * FROM weather_execution_locks WHERE wallet=? AND token=?').get(wallet,token) as
      { request_id: string; owner: string } | undefined
  }
  acquire(wallet: string, token: string, owner: 'external' | 'stop', requestId: string = randomUUID()) {
    return this.db.transaction(() => {
      const p = this.get(wallet,token)
      // Only an active exit or an unresolved submission owns the asset.
      if (owner === 'external' && p && ['sizing','exiting','submitting','reconciling','unknown'].includes(p.state)) throw new Error('weather_stop_owned_asset')
      if (owner === 'stop' && (!p || p.state !== 'submitting' || p.attempt !== requestId)) throw new Error('weather_stop_invalid_attempt')
      if (this.lock(wallet,token)) throw new Error('weather_token_execution_locked')
      this.db.prepare('INSERT INTO weather_execution_locks VALUES (?,?,?,?,?)').run(wallet,token,requestId,owner,Date.now())
      return requestId
    }).immediate()
  }
  release(wallet: string, token: string, id: string) {
    this.db.prepare('DELETE FROM weather_execution_locks WHERE wallet=? AND token=? AND request_id=?').run(wallet,token,id)
  }
  unresolvedExternal(token: string) {
    const exists = (name: string) => !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
    return (exists('hermes_trading_order_requests') && !!this.db.prepare("SELECT 1 FROM hermes_trading_order_requests WHERE token_id=? AND status IN ('PENDING','UNKNOWN') LIMIT 1").get(token))
      || (exists('weather_entry_claims') && !!this.db.prepare("SELECT 1 FROM weather_entry_claims WHERE token=? AND status IN ('claimed','unknown') LIMIT 1").get(token))
  }
  claimAttempt(p: StopPosition, shares: number) {
    return this.db.transaction(() => {
      const current = this.get(p.wallet,p.token)
      if (current?.state !== 'exiting' || this.lock(p.wallet,p.token)) return null
      const attempt = randomUUID()
      const next = { ...current, state: 'submitting' as const, requested: shares, attempt, order_id: null, note: '' }
      this.save(next)
      return next
    }).immediate()
  }
}
let sharedStore: StopStore | undefined
export function stopStore() { return sharedStore ??= new StopStore(getDatabase(true)) }
