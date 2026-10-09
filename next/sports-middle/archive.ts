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

let schemaReady = false

function database() {
  const db = getDatabase()
  if (!schemaReady) db.exec(`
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
    CREATE INDEX IF NOT EXISTS idx_sports_middle_sightings_pair
      ON sports_middle_candidate_sightings (pair_id, scan_id);
  `)
  schemaReady = true
  return db
}

/** Commit the entire displayed snapshot before it can be published to status.json. */
export function archiveSportsMiddleScan(scan: Omit<ArchivedScan, 'id'>): number {
  const db = database()
  return db.transaction(() => {
    const id = Number(db.prepare(`INSERT INTO sports_middle_scans
      (checked_at, events, logical_pairs, priced_pairs, eligible_count)
      VALUES (?, ?, ?, ?, ?)`).run(scan.checkedAt, scan.events, scan.logicalPairs,
      scan.pricedPairs, scan.eligibleCount).lastInsertRowid)
    const insert = db.prepare(`INSERT INTO sports_middle_candidate_sightings
      (scan_id, position, pair_id, event_slug, candidate_json) VALUES (?, ?, ?, ?, ?)`)
    scan.displayedCandidates.forEach((candidate, position) => {
      insert.run(id, position, candidate.pairId, candidate.eventSlug, JSON.stringify(candidate))
    })
    return id
  })()
}

export function readSportsMiddleArchive(page: number, pageSize = 20,
  filters: { onlyCandidates?: boolean; eventSlug?: string } = {}): {
  scans: ArchivedScan[]; total: number; page: number; pageSize: number
} {
  const db = database()
  const eventSlug = filters.eventSlug?.trim()
  const where = eventSlug
    ? `WHERE EXISTS (SELECT 1 FROM sports_middle_candidate_sightings c
        WHERE c.scan_id = sports_middle_scans.id AND instr(c.event_slug, ?) > 0)`
    : filters.onlyCandidates
      ? `WHERE EXISTS (SELECT 1 FROM sports_middle_candidate_sightings c
          WHERE c.scan_id = sports_middle_scans.id)`
      : ''
  const bindings = eventSlug ? [eventSlug] : []
  const total = (db.prepare(`SELECT COUNT(*) AS count FROM sports_middle_scans ${where}`)
    .get(...bindings) as { count: number }).count
  const rows = db.prepare(`SELECT id, checked_at, events, logical_pairs, priced_pairs, eligible_count
    FROM sports_middle_scans ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...bindings, pageSize, (page - 1) * pageSize) as Array<{
      id: number; checked_at: string; events: number; logical_pairs: number;
      priced_pairs: number; eligible_count: number
    }>
  const sightings = db.prepare(`SELECT candidate_json FROM sports_middle_candidate_sightings
    WHERE scan_id = ? ORDER BY position ASC`)
  return {
    scans: rows.map(row => ({
      id: row.id, checkedAt: row.checked_at, events: row.events,
      logicalPairs: row.logical_pairs, pricedPairs: row.priced_pairs,
      eligibleCount: row.eligible_count,
      displayedCandidates: (sightings.all(row.id) as Array<{ candidate_json: string }>)
        .map(item => JSON.parse(item.candidate_json) as ArchivedCandidate),
    })),
    total, page, pageSize,
  }
}
