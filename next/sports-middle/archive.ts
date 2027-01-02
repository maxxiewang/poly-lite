import { candidateCost, proxyPnlUsd } from './cost'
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
  cost: ReturnType<typeof candidateCost>
  proxyPnlUsd: number | null
  settlement: CandidateSettlement | null
}
export type CandidateSettlement = {
  status: 'pending' | 'estimated' | 'resolved'
  checkedAt: string
  legPayouts: [number, number] | null
  payoutPerShare: number | null
  capCostProxyPnlPerShare: number | null
  capCostProxyResult: 'profit' | 'loss' | 'flat' | null
  reason: string | null
}

const initialized = new WeakSet<Database.Database>()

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
      (pair_id, event_slug, market_ids_json, content_hash, candidate_json, first_seen, last_seen,
       first_scan_id, last_scan_id, seen_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
      .run(candidate.pairId, candidate.eventSlug, JSON.stringify(candidate.marketIds),
        hash, content, checkedAt, checkedAt, scanId, scanId)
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
  if (!initialized.has(db)) {
    db.transaction(() => {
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
          market_ids_json TEXT,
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
        CREATE TABLE IF NOT EXISTS sports_middle_candidate_settlements (
          period_id INTEGER PRIMARY KEY REFERENCES sports_middle_candidate_periods(id),
          status TEXT NOT NULL,
          checked_at TEXT NOT NULL,
          leg_payouts_json TEXT,
          payout_per_share REAL,
          cap_cost_proxy_pnl_per_share REAL,
          cap_cost_proxy_result TEXT,
          reason TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_sports_middle_settlements_pending
          ON sports_middle_candidate_settlements (status, checked_at);
      `)
      const columns = db.prepare('PRAGMA table_info(sports_middle_candidate_periods)')
        .all() as Array<{ name: string }>
      if (!columns.some(column => column.name === 'market_ids_json')) {
        db.exec('ALTER TABLE sports_middle_candidate_periods ADD COLUMN market_ids_json TEXT')
      }
      const oldRows = db.prepare(`SELECT id, candidate_json FROM sports_middle_candidate_periods
        WHERE market_ids_json IS NULL`).all() as Array<{ id: number; candidate_json: string }>
      if (oldRows.length) {
        const update = db.prepare(`UPDATE sports_middle_candidate_periods SET market_ids_json = ? WHERE id = ?`)
        for (const row of oldRows) {
          const candidate = JSON.parse(row.candidate_json) as ArchivedCandidate
          update.run(JSON.stringify(candidate.marketIds), row.id)
        }
      }
      db.exec(`CREATE INDEX IF NOT EXISTS idx_sports_middle_periods_market_ids
        ON sports_middle_candidate_periods (pair_id, market_ids_json, id)`)
    }).immediate()
    db.function('middle_proxy_usd', { deterministic: true }, (json, payout) =>
      proxyPnlUsd(candidateCost(JSON.parse(json as string)), payout as number | null))
    initialized.add(db)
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
  filters: { eventSlug?: string; uniquePairs?: boolean; profitableOnly?: boolean; nbaMarket?: 'spread' | 'total' } = {}): {
  periods: CandidatePeriod[]; total: number; page: number; pageSize: number
} {
  const db = database()
  const eventSlug = filters.eventSlug?.trim()
  const conditions: string[] = []
  const bindings: string[] = []
  if (eventSlug) {
    conditions.push('instr(event_slug, ?) > 0')
    bindings.push(eventSlug)
  }
  if (filters.nbaMarket) {
    conditions.push("event_slug GLOB 'nba-*' AND json_extract(candidate_json, '$.kind') = ?")
    bindings.push(filters.nbaMarket)
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  // Group before pagination and keep the first observed quote and its own settlement cost.
  const source = filters.uniquePairs ? `WITH ranked AS (
    SELECT *,
      ROW_NUMBER() OVER (
        PARTITION BY event_slug, pair_id, market_ids_json ORDER BY first_seen ASC, id ASC
      ) AS quote_rank,
      MAX(last_seen) OVER (PARTITION BY event_slug, pair_id, market_ids_json) AS latest_seen,
      SUM(seen_count) OVER (PARTITION BY event_slug, pair_id, market_ids_json) AS total_seen
    FROM sports_middle_candidate_periods ${where}
  ), periods AS (
    SELECT id, first_seen, latest_seen AS last_seen, total_seen AS seen_count, candidate_json
    FROM ranked WHERE quote_rank = 1
  )` : `WITH periods AS (SELECT * FROM sports_middle_candidate_periods ${where})`
  // Filter the representative quote after grouping, before counting and pagination.
  const matching = `FROM periods p
    LEFT JOIN sports_middle_candidate_settlements s ON s.period_id = p.id
    ${filters.profitableOnly ? "WHERE s.status = 'resolved' AND middle_proxy_usd(p.candidate_json, s.payout_per_share) > 0" : ''}`
  const total = (db.prepare(`${source} SELECT COUNT(*) AS count ${matching}`)
    .get(...bindings) as { count: number }).count
  const rows = db.prepare(`${source} SELECT p.id, p.first_seen, p.last_seen, p.seen_count, p.candidate_json,
      s.status, s.checked_at, s.leg_payouts_json, s.payout_per_share,
      s.cap_cost_proxy_pnl_per_share, s.cap_cost_proxy_result, s.reason
    ${matching}
    ORDER BY p.last_seen DESC, p.id DESC LIMIT ? OFFSET ?`)
    .all(...bindings, pageSize, (page - 1) * pageSize) as Array<{
      id: number; first_seen: string; last_seen: string; seen_count: number; candidate_json: string;
      status: 'pending' | 'estimated' | 'resolved' | null; checked_at: string | null;
      leg_payouts_json: string | null; payout_per_share: number | null;
      cap_cost_proxy_pnl_per_share: number | null;
      cap_cost_proxy_result: 'profit' | 'loss' | 'flat' | null; reason: string | null
    }>
  return {
    periods: rows.map(row => {
      const candidate = JSON.parse(row.candidate_json) as ArchivedCandidate
      const cost = candidateCost(candidate)
      return { id: row.id, firstSeen: row.first_seen,
        lastSeen: row.last_seen, seenCount: row.seen_count,
        candidate, cost, proxyPnlUsd: proxyPnlUsd(cost, row.payout_per_share),
        settlement: row.status ? { status: row.status, checkedAt: row.checked_at!,
          legPayouts: row.leg_payouts_json ? JSON.parse(row.leg_payouts_json) as [number, number] : null,
          payoutPerShare: row.payout_per_share,
          capCostProxyPnlPerShare: row.cap_cost_proxy_pnl_per_share,
          capCostProxyResult: row.cap_cost_proxy_result,
          reason: row.reason } : null }
    }),
    total, page, pageSize,
  }
}

/** A page of distinct unresolved pairs, oldest first, with a retry delay. */
export function readUnsettledSportsMiddlePairs(limit: number, retryBefore: string, today = ''): ArchivedCandidate[] {
  const db = database()
  const rows = db.prepare(`SELECT p.candidate_json FROM sports_middle_candidate_periods p
    LEFT JOIN sports_middle_candidate_settlements s ON s.period_id = p.id
    WHERE s.status IS NULL OR (s.status IN ('pending', 'estimated') AND s.checked_at < ?)
    GROUP BY p.pair_id, p.market_ids_json
    ORDER BY MIN(COALESCE(s.checked_at, p.first_seen)),
      MIN(CASE WHEN date(substr(p.event_slug, -10)) < ? THEN 0 ELSE 1 END),
      MIN(p.id) ASC LIMIT ?`)
    .all(retryBefore, today, limit) as Array<{ candidate_json: string }>
  return rows.map(row => JSON.parse(row.candidate_json) as ArchivedCandidate)
}

export function saveSportsMiddlePairSettlement(pairId: string, marketIds: [string, string], checkedAt: string,
  result: { status: 'pending'; reason: string } |
    { status: 'resolved'; legPayouts: [number, number] } |
    { status: 'estimated'; legPayouts: [number, number]; reason: string }) {
  const db = database()
  const rows = db.prepare(`SELECT p.id, p.candidate_json FROM sports_middle_candidate_periods p
    LEFT JOIN sports_middle_candidate_settlements s ON s.period_id = p.id
    WHERE p.pair_id = ? AND p.market_ids_json = ?
      AND (s.status IS NULL OR s.status IN ('pending', 'estimated'))`)
    .all(pairId, JSON.stringify(marketIds)) as Array<{ id: number; candidate_json: string }>
  const save = db.prepare(`INSERT INTO sports_middle_candidate_settlements
    (period_id, status, checked_at, leg_payouts_json, payout_per_share,
     cap_cost_proxy_pnl_per_share, cap_cost_proxy_result, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(period_id) DO UPDATE SET status = excluded.status, checked_at = excluded.checked_at,
      leg_payouts_json = excluded.leg_payouts_json, payout_per_share = excluded.payout_per_share,
      cap_cost_proxy_pnl_per_share = excluded.cap_cost_proxy_pnl_per_share,
      cap_cost_proxy_result = excluded.cap_cost_proxy_result, reason = excluded.reason
    WHERE sports_middle_candidate_settlements.status <> 'resolved'`)
  db.transaction(() => {
    for (const row of rows) {
      const candidate = JSON.parse(row.candidate_json) as ArchivedCandidate
      const payout = result.status === 'pending' ? null : result.legPayouts[0] + result.legPayouts[1]
      const pnl = payout == null ? null : payout - candidate.cappedAllInCost
      save.run(row.id, result.status, checkedAt,
        result.status === 'pending' ? null : JSON.stringify(result.legPayouts),
        payout, pnl, pnl == null ? null : pnl > 1e-9 ? 'profit' : pnl < -1e-9 ? 'loss' : 'flat',
        result.status === 'resolved' ? null : result.reason)
    }
  })()
}
