import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('sports candidate archive preserves every displayed sighting and paginates scans', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'sports-middle-archive-'))
  const previousPath = process.env.DB_PATH
  process.env.DB_PATH = path.join(directory, 'archive.sqlite')
  const { archiveSportsMiddleScan, readSportsMiddleArchive } = await import('../sports-middle/archive')
  const { closeDatabase } = await import('../database/db')
  const candidate = { pairId: 'pair-1', eventSlug: 'game-1', kind: 'total', middle: 2.5,
    legs: ['Over 2.5', 'Under 3.5'] as [string, string], marketIds: ['a', 'b'] as [string, string],
    prices: [0.5, 0.51] as [number, number], cappedAllInCost: 1.03 }
  try {
    const firstId = archiveSportsMiddleScan({ checkedAt: '2026-10-09T00:00:00.000Z', events: 1,
      logicalPairs: 1, pricedPairs: 1, eligibleCount: 1, displayedCandidates: [candidate] })
    const secondId = archiveSportsMiddleScan({ checkedAt: '2026-10-09T00:00:20.000Z', events: 1,
      logicalPairs: 1, pricedPairs: 1, eligibleCount: 1,
      displayedCandidates: [{ ...candidate, prices: [0.52, 0.53] }] })
    const thirdId = archiveSportsMiddleScan({ checkedAt: '2026-10-09T00:00:40.000Z', events: 0,
      logicalPairs: 0, pricedPairs: 0, eligibleCount: 0, displayedCandidates: [] })
    closeDatabase()
    const firstPage = readSportsMiddleArchive(1, 2)
    assert.equal(firstPage.total, 3)
    assert.deepEqual(firstPage.scans.map(scan => scan.id), [thirdId, secondId])
    assert.deepEqual(firstPage.scans[0].displayedCandidates, [])
    assert.deepEqual(firstPage.scans[1].displayedCandidates[0].prices, [0.52, 0.53])
    const secondPage = readSportsMiddleArchive(2, 2)
    assert.equal(secondPage.scans[0].id, firstId)
    assert.deepEqual(secondPage.scans[0].displayedCandidates, [candidate])
    assert.deepEqual(readSportsMiddleArchive(1, 20, { onlyCandidates: true }).scans.map(scan => scan.id),
      [secondId, firstId])
    assert.deepEqual(readSportsMiddleArchive(1, 20, { eventSlug: 'game-1' }).scans.map(scan => scan.id),
      [secondId, firstId])
    assert.equal(readSportsMiddleArchive(1, 20, { eventSlug: 'unknown' }).total, 0)
  } finally {
    closeDatabase()
    if (previousPath === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = previousPath
    rmSync(directory, { recursive: true, force: true })
  }
})
