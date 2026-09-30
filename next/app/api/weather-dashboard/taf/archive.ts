import type Database from 'better-sqlite3'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { summarizeTaf, type TafReport, type TafSummary } from '@/app/weather/taf'

export type TafSnapshot = { reports: TafReport[]; summary: TafSummary }
type SnapshotRow = { airport_code: string; reports_json: string; checked_at_utc: string | null; last_attempt_at_utc: string; refresh_error: string | null }
const EMPTY_TIMES = { issueTimeUtc: null, validFromUtc: null, validToUtc: null }

function writer(): Database.Database {
  // Lazy import lets offline tests select their disposable DB before opening it.
  return (require('@/database/db') as typeof import('@/database/db')).getDatabase()
}

export function initializeTafArchive() {
  writer().exec(`
    CREATE TABLE IF NOT EXISTS weather_taf_snapshots (
      airport_code TEXT PRIMARY KEY,
      reports_json TEXT NOT NULL DEFAULT '[]',
      checked_at_utc TEXT,
      last_attempt_at_utc TEXT NOT NULL,
      refresh_error TEXT
    );
    CREATE TABLE IF NOT EXISTS weather_taf_refresh_claims (
      airport_code TEXT PRIMARY KEY,
      slot_utc TEXT NOT NULL,
      claimed_at_utc TEXT NOT NULL,
      status TEXT NOT NULL
    );
  `)
}

/** One attempt per airport/hour across processes; reclaim only an abandoned 10-minute lease. */
export function claimTafRefresh(airport: string, slotUtc: string, now: Date) {
  return writer().prepare(`INSERT INTO weather_taf_refresh_claims (airport_code, slot_utc, claimed_at_utc, status)
    VALUES (?, ?, ?, 'started') ON CONFLICT(airport_code) DO UPDATE SET
    slot_utc = excluded.slot_utc, claimed_at_utc = excluded.claimed_at_utc, status = 'started'
    WHERE weather_taf_refresh_claims.slot_utc < excluded.slot_utc
      OR (weather_taf_refresh_claims.slot_utc = excluded.slot_utc AND weather_taf_refresh_claims.status = 'started'
        AND weather_taf_refresh_claims.claimed_at_utc < ?)`).run(airport, slotUtc, now.toISOString(), new Date(now.getTime() - 10 * 60_000).toISOString()).changes === 1
}

export function finishTafRefresh(airport: string, slotUtc: string, reports: TafReport[] | null, error: string | null, now: Date) {
  const db = writer()
  db.transaction(() => {
    const updated = db.prepare(`UPDATE weather_taf_refresh_claims SET status = ?
      WHERE airport_code = ? AND slot_utc = ? AND status = 'started'`).run(error ? 'failed' : 'saved', airport, slotUtc)
    if (!updated.changes) return
    if (reports !== null) {
      db.prepare(`INSERT INTO weather_taf_snapshots (airport_code, reports_json, checked_at_utc, last_attempt_at_utc, refresh_error)
        VALUES (?, ?, ?, ?, NULL) ON CONFLICT(airport_code) DO UPDATE SET
        reports_json = excluded.reports_json, checked_at_utc = excluded.checked_at_utc,
        last_attempt_at_utc = excluded.last_attempt_at_utc, refresh_error = NULL`).run(airport, JSON.stringify(reports), now.toISOString(), now.toISOString())
    } else {
      db.prepare(`INSERT INTO weather_taf_snapshots (airport_code, last_attempt_at_utc, refresh_error)
        VALUES (?, ?, ?) ON CONFLICT(airport_code) DO UPDATE SET
        last_attempt_at_utc = excluded.last_attempt_at_utc, refresh_error = excluded.refresh_error`).run(airport, now.toISOString(), error?.slice(0, 200) || 'TAF refresh failed')
    }
  })()
}

/** Request path is genuinely read-only: no upstream fetch, schema creation or DB creation. */
export function readTafSnapshots(airports: string[], now = new Date()): Map<string, TafSnapshot> {
  const result = new Map(airports.map((airport) => [airport, { reports: [], summary: { ...EMPTY_TIMES, status: 'pending' as const, maxima: [], checkedAtUtc: null, staleFallback: false } } as TafSnapshot]))
  const filename = process.env.DB_PATH || path.join(process.cwd(), '..', 'poly_data.db')
  if (!existsSync(filename)) return result
  let db: Database.Database | undefined
  try {
    const Constructor = require('better-sqlite3') as typeof import('better-sqlite3')
    db = new Constructor(filename, { readonly: true, fileMustExist: true, timeout: 500 })
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'weather_taf_snapshots'").get()) return result
    const rows = db.prepare('SELECT * FROM weather_taf_snapshots').all() as SnapshotRow[]
    for (const row of rows) {
      if (!result.has(row.airport_code)) continue
      const reports = JSON.parse(row.reports_json) as TafReport[]
      if (!Array.isArray(reports)) throw new Error('Invalid stored TAF snapshot')
      const summary: TafSummary = row.checked_at_utc ? summarizeTaf(reports, now) : { ...EMPTY_TIMES, status: 'failed', maxima: [] }
      result.set(row.airport_code, { reports, summary: {
        ...summary, checkedAtUtc: row.checked_at_utc, refreshError: row.refresh_error,
        staleFallback: Boolean(row.checked_at_utc && (row.refresh_error || now.getTime() - Date.parse(row.checked_at_utc) > 2 * 3_600_000)),
      } })
    }
  } catch {
    for (const airport of airports) result.set(airport, { reports: [], summary: { ...EMPTY_TIMES, status: 'failed', maxima: [], checkedAtUtc: null, refreshError: 'TAF 数据库暂不可读', staleFallback: false } })
  } finally { db?.close() }
  return result
}
