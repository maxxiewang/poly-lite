import { randomUUID } from 'node:crypto'
import getDatabase from '../db'
import { modelAgreementTraderRepository, type ModelAgreementSignalRow } from './model-agreement-trader-repository'

export type EntryReviewStatus = 'QUEUED' | 'SUBMITTING' | 'RUNNING' | 'APPROVED' | 'REJECTED' | 'WAIT' | 'FAILED' | 'UNSUPPORTED'
export type EntryReview = {
  id: number; signal_id: number; review_key: string; round: number; attempt: number
  request_id: string; task_id: string | null; status: EntryReviewStatus; reason: string | null
  input_json: string; task_json: string | null; audit_json: string | null
  created_at_ms: number; submitted_at_ms: number | null; next_poll_at_ms: number
  expires_at_ms: number | null; updated_at_ms: number; revoked_at_ms: number | null; revoke_reason: string | null
}

class WeatherEntryReviewRepository {
  private initialized = false
  ensureTables() {
    if (this.initialized) return
    modelAgreementTraderRepository.ensureTables()
    getDatabase().exec(`CREATE TABLE IF NOT EXISTS weather_entry_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT, signal_id INTEGER NOT NULL,
      review_key TEXT NOT NULL, round INTEGER NOT NULL, attempt INTEGER NOT NULL,
      request_id TEXT NOT NULL UNIQUE, task_id TEXT, status TEXT NOT NULL, reason TEXT,
      input_json TEXT NOT NULL, task_json TEXT, audit_json TEXT,
      created_at_ms INTEGER NOT NULL, submitted_at_ms INTEGER, next_poll_at_ms INTEGER NOT NULL,
      expires_at_ms INTEGER, updated_at_ms INTEGER NOT NULL, revoked_at_ms INTEGER, revoke_reason TEXT,
      UNIQUE(signal_id, round), FOREIGN KEY(signal_id) REFERENCES model_agreement_trade_signals(id)
    );
    CREATE INDEX IF NOT EXISTS idx_weather_entry_signal ON weather_entry_reviews(signal_id, id DESC);
    CREATE TABLE IF NOT EXISTS weather_entry_review_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, review_id INTEGER NOT NULL,
      at_ms INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT,
      FOREIGN KEY(review_id) REFERENCES weather_entry_reviews(id)
    );`)
    this.initialized = true
  }

  latest(signalId: number) {
    this.ensureTables()
    return getDatabase().prepare('SELECT * FROM weather_entry_reviews WHERE signal_id=? ORDER BY id DESC LIMIT 1').get(signalId) as EntryReview | undefined
  }

  list(signalId: number) {
    this.ensureTables()
    return (getDatabase().prepare('SELECT * FROM weather_entry_reviews WHERE signal_id=? ORDER BY id DESC').all(signalId) as EntryReview[])
      .map(row => ({ ...row, events: getDatabase().prepare('SELECT * FROM weather_entry_review_events WHERE review_id=? ORDER BY id').all(row.id) }))
  }

  create(signal: ModelAgreementSignalRow, key: string, attempt: number, now: number, unsupported: string | null) {
    this.ensureTables()
    return getDatabase().transaction(() => {
      const previous = this.latest(signal.id)
      // Another worker may already have created the same active round.
      if (previous && !previous.revoked_at_ms && previous.review_key === key) return previous
      const round = (previous?.round ?? 0) + 1
      getDatabase().prepare(`INSERT INTO weather_entry_reviews
        (signal_id,review_key,round,attempt,request_id,status,reason,input_json,created_at_ms,next_poll_at_ms,updated_at_ms)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(signal.id, key, round, attempt,
        `model-entry:${signal.id}:${round}:${randomUUID()}`, unsupported ? 'UNSUPPORTED' : 'QUEUED', unsupported,
        JSON.stringify(signal), now, now, now)
      const row = this.latest(signal.id)!
      this.event(row.id, now, row.status, row.reason)
      return row
    })()
  }

  revoke(signalId: number, reason: string, now = Date.now()) {
    this.ensureTables()
    getDatabase().transaction(() => {
      const rows = getDatabase().prepare('SELECT id FROM weather_entry_reviews WHERE signal_id=? AND revoked_at_ms IS NULL').all(signalId) as {id: number}[]
      getDatabase().prepare('UPDATE weather_entry_reviews SET revoked_at_ms=?,revoke_reason=? WHERE signal_id=? AND revoked_at_ms IS NULL').run(now, reason, signalId)
      for (const row of rows) this.event(row.id, now, 'REVOKED', reason)
    })()
  }

  event(id: number, now: number, status: string, reason: string | null) {
    getDatabase().prepare('INSERT INTO weather_entry_review_events(review_id,at_ms,status,reason) VALUES(?,?,?,?)').run(id, now, status, reason)
  }

  save(row: EntryReview) {
    getDatabase().transaction(() => {
      const previous = getDatabase().prepare('SELECT * FROM weather_entry_reviews WHERE id=?').get(row.id) as EntryReview
      // A late response is retained for audit, but can never un-revoke a round.
      getDatabase().prepare(`UPDATE weather_entry_reviews SET task_id=?,status=?,reason=?,task_json=?,audit_json=?,
        next_poll_at_ms=?,expires_at_ms=?,updated_at_ms=? WHERE id=?`).run(row.task_id, row.status, row.reason,
        row.task_json, row.audit_json, row.next_poll_at_ms, row.expires_at_ms, row.updated_at_ms, row.id)
      if (previous.status !== row.status || previous.reason !== row.reason) this.event(row.id, row.updated_at_ms, row.status, row.reason)
    })()
  }

  claimPoll(id: number, now: number) {
    this.ensureTables()
    return getDatabase().transaction(() => {
      const row = getDatabase().prepare('SELECT * FROM weather_entry_reviews WHERE id=?').get(id) as EntryReview
      if (!row || (row.revoked_at_ms && row.status === 'QUEUED') || row.next_poll_at_ms > now || !['QUEUED', 'SUBMITTING', 'RUNNING'].includes(row.status)) return undefined
      if (row.status === 'QUEUED') {
        // Count revoked in-flight tasks too: superseding a signal doesn't cancel
        // the Python investigation. Its slot is released on completion/deadline.
        const active = getDatabase().prepare("SELECT COUNT(*) AS n FROM weather_entry_reviews WHERE status IN ('SUBMITTING','RUNNING')").get() as {n: number}
        if (active.n >= 2) return undefined
        row.status = 'SUBMITTING'
        row.submitted_at_ms = now
        this.event(id, now, row.status, null)
      }
      // Crash-safe HTTP lease, longer than the client's 15 second request limit.
      getDatabase().prepare('UPDATE weather_entry_reviews SET status=?,submitted_at_ms=?,next_poll_at_ms=? WHERE id=?').run(row.status, row.submitted_at_ms, now + 45_000, id)
      return row
    })()
  }

  pending() {
    this.ensureTables()
    return getDatabase().prepare("SELECT * FROM weather_entry_reviews WHERE status IN ('SUBMITTING','RUNNING') ORDER BY id").all() as EntryReview[]
  }
}

export const weatherEntryReviewRepository = new WeatherEntryReviewRepository()
