import Database from 'better-sqlite3'
import type { WorkerStatus } from './status-types'

export type Claim = {
  key: string
  signal_id: string
  token: string
  status: 'claimed' | 'unknown' | 'acknowledged' | 'closed'
  order_id: string | null
}

export class OrderJournal {
  private db: Database.Database

  constructor(filename: string) {
    this.db = new Database(filename)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('synchronous = FULL')
    this.db.exec(`CREATE TABLE IF NOT EXISTS weather_entry_claims (
      key TEXT PRIMARY KEY, signal_id TEXT NOT NULL, token TEXT NOT NULL,
      reserved REAL NOT NULL, status TEXT NOT NULL, order_id TEXT,
      updated_at TEXT NOT NULL, details TEXT
    );
    CREATE TABLE IF NOT EXISTS weather_entry_worker_status (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1), updated_at TEXT NOT NULL, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS weather_entry_events (
      id INTEGER PRIMARY KEY, at TEXT NOT NULL, run_id TEXT NOT NULL, event TEXT NOT NULL, city_key TEXT, fields TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS weather_entry_event_city ON weather_entry_events(city_key, id);
    CREATE INDEX IF NOT EXISTS weather_entry_event_name ON weather_entry_events(event, id);`)
  }

  claim(key: string, signalId: string, token: string, amount: number, budget: number) {
    return this.db.transaction(() => {
      if (this.db.prepare('SELECT 1 FROM weather_entry_claims WHERE key = ?').get(key)) return 'duplicate_city_day'
      const { reserved } = this.db.prepare('SELECT coalesce(sum(reserved), 0) AS reserved FROM weather_entry_claims').get() as { reserved: number }
      if (reserved + amount > budget) return 'pilot_budget_exhausted'
      this.db.prepare(`INSERT INTO weather_entry_claims (key, signal_id, token, reserved, status, updated_at)
        VALUES (?, ?, ?, ?, 'claimed', ?)`).run(key, signalId, token, amount, new Date().toISOString())
      return 'claimed'
    }).immediate()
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
    this.db.prepare('INSERT INTO weather_entry_events (at, run_id, event, city_key, fields) VALUES (?, ?, ?, ?, ?)')
      .run(at, runId, event, cityKey, JSON.stringify(fields))
  }

  pruneEvents() {
    this.db.prepare(`DELETE FROM weather_entry_events WHERE id <=
      (SELECT max(id) - 20000 FROM weather_entry_events)`).run()
  }

  close() { this.db.close() }
}
