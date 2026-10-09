import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import { getDatabase } from '../database/db'
import type { SportsMiddleStatus } from './status'

export type ArchivedCandidate = NonNullable<SportsMiddleStatus['candidates']>[number]
export type ArchivedScan = {
  id: number
  checkedAt: string
  events: number
  logicalPairs: number
  pricedPairs: number
  eligibleCount: number
  displayedCandidates: ArchivedCandidate[]
}
export type CandidatePeriod = {
  id: number
  firstSeen: string
  lastSeen: string
  seenCount: number
  candidate: ArchivedCandidate
}

let schemaReady = false

function addCandidateObservation(db: Database.Database, scanId: number, checkedAt: string,
  candidate: ArchivedCandidate) {
  const content = JSON.stringify(candidate)
  const hash = createHash('sha256').update(content).digest('hex')
  const previous = db.prepare(`SELECT id, content_hash, last_scan_id
    FROM sports_middle_candidate_periods WHERE pair_id = ? ORDER BY id DESC LIMIT 1`)
    .get(candidate.pairId) as { id: number; content_hash: string; last_scan_id: number } | undefined
  if (previous?.content_hash === hash && previous.last_scan_id === scanId - 1) {
    db.prepare(`UPDATE sports_middle_candidate_periods
      SET last_seen = ?, last_scan_id = ?, seen_count = seen_count + 1 WHERE id = ?`)
      .run(checkedAt, scanId, previous.id)
  } else {
    db.prepare(`INSERT INTO sports_middle_candidate_periods
      (pair_id, event_slug, content_hash, candidate_json, first_seen, last_seen,
       first_scan_id, last_scan_id, seen_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`)
      .run(candidate.pairId, candidate.eventSlug, hash, content, checkedAt, checkedAt, scanId, scanId)
  }
}

/** Migrate old per-scan candidate rows without deleting the original audit. */
function backfillLegacySightings(db: Database.Database) {
  const marker = Number((db.prepare(`SELECT value FROM sports_middle_archive_meta
    WHERE key = 'legacy_scan_backfilled'`).get() as { value: string } | undefined)?.value ?? 0)
  const latest = (db.prepare('SELECT MAX(scan_id) AS id FROM sports_middle_candidate_sightings')
    .get() as { id: number | null }).id ?? 0
  if (latest <= marker) return
  db.transaction(() => {
    // Acquire the write lock before reading the marker so two processes cannot
    // backfill the same legacy sightings at startup.
    const currentMarker = Number((db.prepare(`SELECT value FROM sports_middle_archive_meta
      WHERE key = 'legacy_scan_backfilled'`).get() as { value: string } | undefined)?.value ?? 0)
    const rows = db.prepare(`SELECT c.scan_id, c.candidate_json, s.checked_at
      FROM sports_middle_candidate_sightings c
      JOIN sports_middle_scans s ON s.id = c.scan_id
      WHERE c.scan_id > ? ORDER BY c.scan_id ASC, c.position ASC`)
      .all(currentMarker) as Array<{ scan_id: number; candidate_json: string; checked_at: string }>
    if (!rows.length) return
    for (const row of rows) {
      addCandidateObservation(db, row.scan_id, row.checked_at,
        JSON.parse(row.candidate_json) as ArchivedCandidate)
    }
    db.prepare(`INSERT INTO sports_middle_archive_meta (key, value)
      VALUES ('legacy_scan_backfilled', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(String(rows[rows.length - 1].scan_id))
  }).immediate()
}

function database() {
  const db = getDatabase()
  if (!schemaReady) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sports_middle_scans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        checked_at TEXT NOT NULL,
        events INTEGER NOT NULL,
        logical_pairs INTEGER NOT NULL,
        priced_pairs INTEGER NOT NULL,
        eligible_count INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sports_middle_candidate_sightings (
        scan_id INTEGER NOT NULL REFERENCES sports_middle_scans(id),
        position INTEGER NOT NULL,
        pair_id TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        candidate_json TEXT NOT NULL,
        PRIMARY KEY (scan_id, position)
      );
      CREATE TABLE IF NOT EXISTS sports_middle_candidate_periods (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pair_id TEXT NOT NULL,
        event_slug TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        candidate_json TEXT NOT NULL,
        first_seen TEXT NOT NULL,
        last_seen TEXT NOT NULL,
        first_scan_id INTEGER NOT NULL,
        last_scan_id INTEGER NOT NULL,
        seen_count INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sports_middle_periods_pair
        ON sports_middle_candidate_periods (pair_id, id);
      CREATE INDEX IF NOT EXISTS idx_sports_middle_periods_recent
        ON sports_middle_candidate_periods (last_seen DESC, id DESC);
      CREATE TABLE IF NOT EXISTS sports_middle_archive_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)
    schemaReady = true
  }
  backfillLegacySightings(db)
  return db
}

/** Commit deduplicated candidates before publishing the scan to status.json. */
export function archiveSportsMiddleScan(scan: Omit<ArchivedScan, 'id'>): number {
  const db = database()
  return db.transaction(() => {
    const id = Number(db.prepare(`INSERT INTO sports_middle_scans
      (checked_at, events, logical_pairs, priced_pairs, eligible_count)
      VALUES (?, ?, ?, ?, ?)`).run(scan.checkedAt, scan.events, scan.logicalPairs,
      scan.pricedPairs, scan.eligibleCount).lastInsertRowid)
    for (const candidate of scan.displayedCandidates) {
      addCandidateObservation(db, id, scan.checkedAt, candidate)
    }
    return id
  })()
}

export function readSportsMiddleArchive(page: number, pageSize = 20,
  filters: { eventSlug?: string } = {}): {
  periods: CandidatePeriod[]; total: number; page: number; pageSize: number
} {
  const db = database()
  const eventSlug = filters.eventSlug?.trim()
  const where = eventSlug ? 'WHERE instr(event_slug, ?) > 0' : ''
  const bindings = eventSlug ? [eventSlug] : []
  const total = (db.prepare(`SELECT COUNT(*) AS count FROM sports_middle_candidate_periods ${where}`)
    .get(...bindings) as { count: number }).count
  const rows = db.prepare(`SELECT id, first_seen, last_seen, seen_count, candidate_json
    FROM sports_middle_candidate_periods ${where}
    ORDER BY last_seen DESC, id DESC LIMIT ? OFFSET ?`)
    .all(...bindings, pageSize, (page - 1) * pageSize) as Array<{
      id: number; first_seen: string; last_seen: string; seen_count: number; candidate_json: string
    }>
  return {
    periods: rows.map(row => ({ id: row.id, firstSeen: row.first_seen,
      lastSeen: row.last_seen, seenCount: row.seen_count,
      candidate: JSON.parse(row.candidate_json) as ArchivedCandidate })),
    total, page, pageSize,
  }
}
