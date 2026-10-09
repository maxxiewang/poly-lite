import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('candidate periods merge repeated quotes and preserve changes, gaps, and legacy history', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'sports-middle-archive-'))
  const previousPath = process.env.DB_PATH
  process.env.DB_PATH = path.join(directory, 'archive.sqlite')
  const { closeDatabase, getDatabase } = await import('../database/db')
  const candidate = { pairId: 'pair-1', eventSlug: 'game-1', kind: 'total', middle: 3,
    legs: ['Over 2.5', 'Under 3.5'] as [string, string], marketIds: ['a', 'b'] as [string, string],
    prices: [0.5, 0.51] as [number, number], cappedAllInCost: 1.03 }
  try {
    const db = getDatabase()
    db.exec(`CREATE TABLE sports_middle_scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT, checked_at TEXT NOT NULL, events INTEGER NOT NULL,
      logical_pairs INTEGER NOT NULL, priced_pairs INTEGER NOT NULL, eligible_count INTEGER NOT NULL);
      CREATE TABLE sports_middle_candidate_sightings (
      scan_id INTEGER NOT NULL, position INTEGER NOT NULL, pair_id TEXT NOT NULL,
      event_slug TEXT NOT NULL, candidate_json TEXT NOT NULL, PRIMARY KEY (scan_id, position));`)
    const insertLegacy = db.prepare(`INSERT INTO sports_middle_scans
      (checked_at, events, logical_pairs, priced_pairs, eligible_count) VALUES (?, 1, 1, 1, 1)`)
    const insertSighting = db.prepare(`INSERT INTO sports_middle_candidate_sightings
      (scan_id, position, pair_id, event_slug, candidate_json) VALUES (?, 0, ?, ?, ?)`)
    for (const checkedAt of ['2026-10-09T00:00:00.000Z', '2026-10-09T00:00:20.000Z']) {
      const id = Number(insertLegacy.run(checkedAt).lastInsertRowid)
      insertSighting.run(id, candidate.pairId, candidate.eventSlug, JSON.stringify(candidate))
    }
    const { archiveSportsMiddleScan, readSportsMiddleArchive } = await import('../sports-middle/archive')
    assert.equal(readSportsMiddleArchive(1).total, 1)
    assert.equal(readSportsMiddleArchive(1).periods[0].seenCount, 2)
    const scan = (checkedAt: string, displayedCandidates: typeof candidate[]) =>
      archiveSportsMiddleScan({ checkedAt, events: 1, logicalPairs: 1, pricedPairs: 1,
        eligibleCount: displayedCandidates.length, displayedCandidates })
    scan('2026-10-09T00:00:40.000Z', [candidate])
    scan('2026-10-09T00:01:00.000Z', [])
    scan('2026-10-09T00:01:20.000Z', [candidate])
    scan('2026-10-09T00:01:40.000Z', [{ ...candidate, prices: [0.52, 0.53] }])
    scan('2026-10-09T00:02:00.000Z', [{ ...candidate, prices: [0.52, 0.53] }])
    closeDatabase()
    const result = readSportsMiddleArchive(1, 2)
    assert.equal(result.total, 3)
    assert.deepEqual(result.periods.map(period => period.seenCount), [2, 1])
    assert.deepEqual(result.periods[0].candidate.prices, [0.52, 0.53])
    assert.equal(result.periods[0].firstSeen, '2026-10-09T00:01:40.000Z')
    assert.equal(result.periods[0].lastSeen, '2026-10-09T00:02:00.000Z')
    assert.equal(readSportsMiddleArchive(2, 2).periods[0].seenCount, 3)
    assert.equal(readSportsMiddleArchive(1, 20, { eventSlug: 'unknown' }).total, 0)
    assert.equal(readSportsMiddleArchive(1, 20, { eventSlug: 'game-1' }).total, 3)
    assert.equal(readSportsMiddleArchive(1).total, 3) // Backfill is idempotent.
    assert.equal((getDatabase().prepare('SELECT COUNT(*) AS count FROM sports_middle_candidate_sightings')
      .get() as { count: number }).count, 2) // Old raw audit remains; new duplicates are not inserted.
  } finally {
    closeDatabase()
    if (previousPath === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = previousPath
    rmSync(directory, { recursive: true, force: true })
  }
})
