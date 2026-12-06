import type { TerminalEvidence } from './terminal-market'
import type Database from 'better-sqlite3'
import { getDatabase } from '../database/db'
import type { WorkerStatus } from './status-types'

export type Claim = {
  key: string
  signal_id: string
  token: string
  status: 'claimed' | 'unknown' | 'acknowledged' | 'closed'
  order_id: string | null
}

type GtdPlan = { price: number; shares: number; expiresAt: number }
export type GtdClaim = GtdPlan & { key: string; token: string; orderId: string | null; status: 'claimed' | 'unknown' | 'acknowledged' | 'rejected' | 'closed' }

export function entryGtdOrderIds(db: Database.Database, token: string) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'weather_entry_gtd'").get()) return []
  return db.prepare("SELECT order_id FROM weather_entry_gtd WHERE token = ? AND status = 'acknowledged' AND order_id IS NOT NULL")
    .pluck().all(token) as string[]
}

const legacyRejection = `(
  (event = 'pre_submit' AND json_extract(fields, '$.reason') = 'ask_above_cap'
    AND json_extract(fields, '$.comparisonMaxPrice') < json_extract(fields, '$.globalMaxPrice'))
  OR   (event = 'execution_skipped' AND json_extract(fields, '$.reason') = 'book_stale_after_warm')
  OR (event = 'pre_submit' AND json_extract(fields, '$.reason') = 'book_timestamp_stale'
    AND json_extract(fields, '$.bookAgeMs') > 3000)
  OR (event = 'order_claim' AND json_extract(fields, '$.reason') = 'pilot_budget_exhausted')
)`

export class OrderJournal {
  constructor(private readonly db: Database.Database = getDatabase(true)) {
    this.db.pragma('synchronous = FULL')
    this.db.exec(`CREATE TABLE IF NOT EXISTS weather_entry_claims (
      key TEXT PRIMARY KEY, signal_id TEXT NOT NULL, token TEXT NOT NULL,
      reserved REAL NOT NULL, status TEXT NOT NULL, order_id TEXT,
      updated_at TEXT NOT NULL, details TEXT
    );
    CREATE TABLE IF NOT EXISTS weather_entry_gtd (
      key TEXT PRIMARY KEY, token TEXT NOT NULL, price REAL NOT NULL, shares REAL NOT NULL,
      expires_at INTEGER NOT NULL, status TEXT NOT NULL, order_id TEXT, details TEXT
    );
    CREATE TABLE IF NOT EXISTS weather_entry_signals (city_key TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS weather_entry_ended (city_key TEXT PRIMARY KEY, reason TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS weather_entry_end_evidence (city_key TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS weather_entry_worker_status (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1), updated_at TEXT NOT NULL, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS weather_entry_events (
      id INTEGER PRIMARY KEY, at TEXT NOT NULL, run_id TEXT NOT NULL, event TEXT NOT NULL, city_key TEXT, fields TEXT NOT NULL
    );
    DELETE FROM weather_entry_ended WHERE reason = 'price_at_100';
    CREATE INDEX IF NOT EXISTS weather_entry_event_city ON weather_entry_events(city_key, id);
    CREATE INDEX IF NOT EXISTS weather_entry_event_name ON weather_entry_events(event, id);
    CREATE TABLE IF NOT EXISTS weather_entry_price_wait (
      city_key TEXT NOT NULL, token TEXT NOT NULL, condition_id TEXT NOT NULL, at TEXT NOT NULL,
      PRIMARY KEY(city_key, token));
    INSERT OR IGNORE INTO weather_entry_price_wait
      SELECT city_key, json_extract(fields, '$.token'), json_extract(fields, '$.conditionId'), at
      FROM weather_entry_events WHERE event = 'pre_submit'
      AND json_extract(fields, '$.reason') = 'ask_above_cap'
      AND city_key IS NOT NULL AND json_extract(fields, '$.token') IS NOT NULL
      AND json_extract(fields, '$.conditionId') IS NOT NULL ORDER BY id DESC;
    DELETE FROM weather_entry_claims
      WHERE status = 'closed' AND order_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM weather_entry_gtd g WHERE g.key = weather_entry_claims.key)
      AND EXISTS (SELECT 1 FROM weather_entry_events e
        WHERE e.city_key = weather_entry_claims.key AND e.event = 'order_not_sent'
        AND json_extract(e.fields, '$.token') = weather_entry_claims.token);`)
  }

  recordSignal(key: string, fields: Record<string, unknown>) {
    return this.db.prepare('INSERT OR IGNORE INTO weather_entry_signals VALUES (?, ?)').run(key, JSON.stringify(fields)).changes === 1
  }

  signal(key: string) {
    const row = this.db.prepare('SELECT payload FROM weather_entry_signals WHERE city_key = ?').get(key) as {payload: string} | undefined
    return row ? JSON.parse(row.payload) as {bucket: string; at: string} : undefined
  }

  endDay(key: string, reason: string, evidence?: TerminalEvidence) {
    this.db.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO weather_entry_ended VALUES (?, ?)').run(key, reason)
      if(evidence)this.db.prepare('INSERT OR IGNORE INTO weather_entry_end_evidence VALUES (?, ?)').run(key,JSON.stringify(evidence))
    })()
  }

  endEvidence(key:string):TerminalEvidence|undefined {
    const row=this.db.prepare('SELECT payload FROM weather_entry_end_evidence WHERE city_key = ?').get(key) as {payload:string}|undefined
    return row?JSON.parse(row.payload):undefined
  }

  isEnded(key: string) {
    return Boolean(this.db.prepare('SELECT 1 FROM weather_entry_ended WHERE city_key = ?').get(key))
  }

  releaseNotSent(key: string) {
    // Only the caller proving no dispatch may release a reservation. Unknown stays locked.
    this.db.transaction(() => {
      const removed = this.db.prepare("DELETE FROM weather_entry_claims WHERE key = ? AND order_id IS NULL AND status = 'claimed'").run(key)
      if (removed.changes) this.db.prepare("DELETE FROM weather_entry_gtd WHERE key = ? AND status = 'claimed'").run(key)
    })()
  }

  findPriceWait(key: string, token?: string) {
    if (this.hasClaim(key)) return undefined
    return this.db.prepare(`SELECT at, token, condition_id AS conditionId FROM weather_entry_price_wait
      WHERE city_key = ? AND (? IS NULL OR token = ?) ORDER BY at DESC LIMIT 1`)
      .get(key, token ?? null, token ?? null) as { at: string; token: string; conditionId: string } | undefined
  }

  hasClaim(key: string) {
    return Boolean(this.db.prepare('SELECT 1 FROM weather_entry_claims WHERE key = ?').get(key))
  }

  canRecover(key: string, now = Date.now()) {
    if (this.hasClaim(key)) return false
    if (this.findPriceWait(key)) return true
    const attempt = this.db.prepare(`SELECT id, run_id, json_extract(fields, '$.token') AS token
      FROM weather_entry_events WHERE city_key = ? AND event = 'recovery_evaluated' ORDER BY id DESC LIMIT 1`)
      .get(key) as { id: number; run_id: string; token: string | null } | undefined
    if (!attempt) return true
    if (this.findPreSubmitRetry(key, now)) return true
    // These retired rules blocked the attempt without creating a ledger entry.
    return Boolean(this.db.prepare(`SELECT 1 FROM weather_entry_events
      WHERE city_key = ? AND id > ? AND run_id = ? AND ${legacyRejection}
      AND json_extract(fields, '$.token') = ?
      LIMIT 1`)
      .get(key, attempt.id, attempt.run_id, attempt.token))
  }

  findPreSubmitRetry(key: string, now: number) {
    return this.db.prepare(`SELECT at, json_extract(fields, '$.token') AS token,
      json_extract(fields, '$.conditionId') AS conditionId,
      json_extract(fields, '$.comparisonMaxPrice') AS cap,
      json_extract(fields, '$.retryNotBefore') AS notBefore,
      json_extract(fields, '$.retryHistoryAt') AS historyAt
      FROM weather_entry_events WHERE city_key = @key AND event = 'execution_skipped'
      AND at >= @since AND json_extract(fields, '$.retryablePreSubmit') = 1
      AND id > coalesce((SELECT max(id) FROM weather_entry_events
        WHERE city_key = @key AND event = 'recovery_evaluated'), 0)
      AND NOT EXISTS (SELECT 1 FROM weather_entry_claims WHERE key = @key)
      ORDER BY id DESC LIMIT 1`).get({ key, since: new Date(now - 5 * 60_000).toISOString() }) as
      { at: string; token: string; conditionId: string; cap: number; notBefore: number | null; historyAt: number | null } | undefined
  }

  findLegacyBlockedSignal(key: string, token: string) {
    return this.db.prepare(`SELECT at FROM weather_entry_events WHERE city_key = ?
      AND ${legacyRejection}
      AND json_extract(fields, '$.token') = ? ORDER BY id DESC LIMIT 1`)
      .get(key, token) as { at: string } | undefined
  }

  hasFinalSignal(key: string) {
    return Boolean(this.db.prepare(`SELECT 1 FROM weather_entry_events
      WHERE city_key = ? AND event = 'first_touch'
      AND json_extract(fields, '$.reason') = 'qualified'
      LIMIT 1`).get(key))
  }

  lastAmbiguousCrossAt(key: string) {
    const row = this.db.prepare(`SELECT at FROM weather_entry_events WHERE city_key = ? AND event = 'first_touch'
      AND json_extract(fields, '$.reason') = 'ambiguous_first_touch' ORDER BY id DESC LIMIT 1`)
      .get(key) as { at: string } | undefined
    return row ? Date.parse(row.at) : undefined
  }

  findBudgetBlockedSignal(key: string, token: string, maxSpend: number) {
    return this.db.prepare(`SELECT at FROM weather_entry_events
      WHERE city_key = ? AND event = 'pre_submit'
      AND json_extract(fields, '$.reason') = 'budget_below_minimum_size'
      AND json_extract(fields, '$.token') = ?
      AND json_extract(fields, '$.maxSpendUsd') < ?
      AND json_extract(fields, '$.minimumNotionalAtCapUsd') <= ?
      ORDER BY id DESC LIMIT 1`).get(key, token, maxSpend, maxSpend) as { at: string } | undefined
  }

  claim(key: string, signalId: string, token: string, maxSpendUsd: number, gtd?: GtdPlan) {
    return this.db.transaction(() => {
      const result = this.db.prepare(`INSERT INTO weather_entry_claims (key, signal_id, token, reserved, status, updated_at)
        VALUES (?, ?, ?, ?, 'claimed', ?) ON CONFLICT(key) DO NOTHING`)
        .run(key, signalId, token, maxSpendUsd, new Date().toISOString())
      if (!result.changes) return 'duplicate_city_day'
      if (gtd) this.planGtd(key, token, gtd)
      return 'claimed'
    })()
  }

  setClaimAmount(key: string, amountUsd: number) {
    const result = this.db.prepare("UPDATE weather_entry_claims SET reserved=? WHERE key=? AND status='claimed'").run(amountUsd, key)
    if (result.changes !== 1) throw new Error('missing_order_claim')
  }

  recordPair(key: string, fak: { orderId: string; status?: string } | { error: 'unknown' | 'rejected' },
    limit: { orderId: string; status?: string } | { error: 'unknown' | 'rejected' }) {
    this.db.transaction(() => {
      this.updateGtd(key, 'error' in limit ? limit.error : 'acknowledged', 'orderId' in limit ? limit.orderId : null, limit)
      this.update(key, 'error' in fak ? (fak.error === 'rejected' ? 'closed' : 'unknown') : 'acknowledged',
        'orderId' in fak ? fak.orderId : null, fak)
    })()
  }

  planGtd(key: string, token: string, gtd: GtdPlan) {
    this.db.prepare(`INSERT INTO weather_entry_gtd (key, token, price, shares, expires_at, status)
      VALUES (?, ?, ?, ?, ?, 'claimed')`).run(key, token, gtd.price, gtd.shares, gtd.expiresAt)
  }

  updateGtd(key: string, status: GtdClaim['status'], orderId: string | null, details: Record<string, unknown>) {
    this.db.prepare(`UPDATE weather_entry_gtd SET status = ?, order_id = ?, details = ? WHERE key = ?
      AND status NOT IN ('closed', 'rejected') AND (? != 'unknown' OR order_id IS NULL)`)
      .run(status, orderId, JSON.stringify(details), key, status)
  }

  pendingGtd() {
    return this.db.prepare(`SELECT key, token, price, shares, expires_at AS expiresAt, status, order_id AS orderId
      FROM weather_entry_gtd WHERE status NOT IN ('closed', 'rejected')`).all() as GtdClaim[]
  }

  update(key: string, status: Claim['status'], orderId: string | null, details: Record<string, unknown>) {
    this.db.prepare('UPDATE weather_entry_claims SET status = ?, order_id = ?, updated_at = ?, details = ? WHERE key = ?')
      .run(status, orderId, new Date().toISOString(), JSON.stringify(details), key)
  }

  pending() {
    return this.db.prepare("SELECT key, signal_id, token, status, order_id FROM weather_entry_claims WHERE status != 'closed'")
      .all() as Claim[]
  }

  writeStatus(status: WorkerStatus) {
    this.db.prepare(`INSERT INTO weather_entry_worker_status VALUES (1, ?, ?)
      ON CONFLICT(singleton) DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload`)
      .run(new Date().toISOString(), JSON.stringify(status))
  }

  writeBlockedStatus(status: WorkerStatus) {
    const now = new Date().toISOString()
    this.db.prepare(`INSERT INTO weather_entry_worker_status VALUES (1, ?, ?)
      ON CONFLICT(singleton) DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload
      WHERE weather_entry_worker_status.updated_at < ?
        OR json_extract(weather_entry_worker_status.payload, '$.phase') IN ('stopped', 'blocked')`)
      .run(now, JSON.stringify(status), new Date(Date.now() - 20_000).toISOString())
  }

  recordEvent(at: string, runId: string, event: string, fields: Record<string, unknown>) {
    const cityKey = typeof fields.cityDay === 'string' ? fields.cityDay
      : typeof fields.cityId === 'number' && typeof fields.day === 'string' ? `${fields.cityId}:${fields.day}`
      : null
    if (cityKey && event === 'pre_submit' && fields.reason === 'ask_above_cap' &&
        typeof fields.token === 'string' && typeof fields.conditionId === 'string') {
      this.db.prepare(`INSERT INTO weather_entry_price_wait VALUES (?, ?, ?, ?)
        ON CONFLICT(city_key, token) DO UPDATE SET at=excluded.at, condition_id=excluded.condition_id`)
        .run(cityKey, fields.token, fields.conditionId, at)
    }
    this.db.prepare('INSERT INTO weather_entry_events (at, run_id, event, city_key, fields) VALUES (?, ?, ?, ?, ?)')
      .run(at, runId, event, cityKey, JSON.stringify(fields))
  }

  pruneEvents() {
    this.db.prepare(`DELETE FROM weather_entry_events WHERE id <=
      (SELECT max(id) - 20000 FROM weather_entry_events)`).run()
  }

}
