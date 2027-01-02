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
      event_slug TEXT NOT NULL, candidate_json TEXT NOT NULL, PRIMARY KEY (scan_id, position));
      CREATE TABLE sports_middle_candidate_periods (
      id INTEGER PRIMARY KEY AUTOINCREMENT, pair_id TEXT NOT NULL, event_slug TEXT NOT NULL,
      content_hash TEXT NOT NULL, candidate_json TEXT NOT NULL, first_seen TEXT NOT NULL,
      last_seen TEXT NOT NULL, first_scan_id INTEGER NOT NULL,
      last_scan_id INTEGER NOT NULL, seen_count INTEGER NOT NULL);`)
    const insertLegacy = db.prepare(`INSERT INTO sports_middle_scans
      (checked_at, events, logical_pairs, priced_pairs, eligible_count) VALUES (?, 1, 1, 1, 1)`)
    const insertSighting = db.prepare(`INSERT INTO sports_middle_candidate_sightings
      (scan_id, position, pair_id, event_slug, candidate_json) VALUES (?, 0, ?, ?, ?)`)
    for (const checkedAt of ['2026-10-09T00:00:00.000Z', '2026-10-09T00:00:20.000Z']) {
      const id = Number(insertLegacy.run(checkedAt).lastInsertRowid)
      insertSighting.run(id, candidate.pairId, candidate.eventSlug, JSON.stringify(candidate))
    }
    const { archiveSportsMiddleScan, readSportsMiddleArchive,
      readUnsettledSportsMiddlePairs, saveSportsMiddlePairSettlement } = await import('../sports-middle/archive')
    assert.equal(readSportsMiddleArchive(1).total, 1)
    assert.equal(readSportsMiddleArchive(1).periods[0].seenCount, 2)
    const scan = (checkedAt: string, displayedCandidates: typeof candidate[]) =>
      archiveSportsMiddleScan({ checkedAt, events: 1, logicalPairs: 1, pricedPairs: 1,
        eligibleCount: displayedCandidates.length, displayedCandidates })
    scan('2026-10-09T00:00:40.000Z', [candidate])
    scan('2026-10-09T00:01:00.000Z', [])
    scan('2026-10-09T00:01:20.000Z', [candidate])
    scan('2026-10-09T00:01:40.000Z', [{ ...candidate, prices: [0.52, 0.53], cappedAllInCost: 1.04 }])
    scan('2026-10-09T00:02:00.000Z', [{ ...candidate, prices: [0.52, 0.53], cappedAllInCost: 1.04 }])
    assert.equal(readUnsettledSportsMiddlePairs(10, '2026-10-09T00:03:00.000Z').length, 1)
    saveSportsMiddlePairSettlement(candidate.pairId, candidate.marketIds, '2026-10-09T00:03:00.000Z',
      { status: 'resolved', legPayouts: [0, 1] })
    closeDatabase()
    const result = readSportsMiddleArchive(1, 2)
    assert.equal(result.total, 3)
    assert.deepEqual(result.periods.map(period => period.seenCount), [2, 1])
    assert.deepEqual(result.periods[0].candidate.prices, [0.52, 0.53])
    assert.equal(result.periods[0].firstSeen, '2026-10-09T00:01:40.000Z')
    assert.equal(result.periods[0].lastSeen, '2026-10-09T00:02:00.000Z')
    assert.ok(Math.abs((result.periods[0].settlement?.capCostProxyPnlPerShare ?? 0) + 0.04) < 1e-9)
    assert.equal(result.periods[0].settlement?.capCostProxyResult, 'loss')
    assert.deepEqual(result.periods[0].settlement?.legPayouts, [0, 1])
    assert.equal(readUnsettledSportsMiddlePairs(10, '2026-10-09T00:10:00.000Z').length, 0)
    assert.equal(readSportsMiddleArchive(2, 2).periods[0].seenCount, 3)
    assert.equal(readSportsMiddleArchive(1, 20, { eventSlug: 'unknown' }).total, 0)
    assert.equal(readSportsMiddleArchive(1, 20, { eventSlug: 'game-1' }).total, 3)
    assert.equal(readSportsMiddleArchive(1).total, 3) // Backfill is idempotent.
    const unique = readSportsMiddleArchive(1, 1, { uniquePairs: true, eventSlug: 'game-1' })
    assert.equal(unique.total, 1)
    assert.equal(unique.periods[0].cost.legacy, true)
    assert.equal(unique.periods[0].cost.feeUsd, .12498)
    assert.equal(unique.periods[0].proxyPnlUsd, -.17498)
    assert.equal(unique.periods[0].seenCount, 6)
    assert.equal(unique.periods[0].firstSeen, '2026-10-09T00:00:00.000Z')
    assert.equal(unique.periods[0].lastSeen, '2026-10-09T00:02:00.000Z')
    assert.deepEqual(unique.periods[0].candidate.prices, [0.5, 0.51])
    assert.equal(unique.periods[0].candidate.cappedAllInCost, 1.03)
    assert.ok(Math.abs((unique.periods[0].settlement?.capCostProxyPnlPerShare ?? 0) + 0.03) < 1e-9)
    assert.equal(readSportsMiddleArchive(2, 1, { uniquePairs: true }).periods.length, 0)
    assert.equal(readSportsMiddleArchive(1, 1, { uniquePairs: true, eventSlug: 'unknown' }).total, 0)
    assert.equal((getDatabase().prepare('SELECT COUNT(*) AS count FROM sports_middle_candidate_sightings')
      .get() as { count: number }).count, 2) // Old raw audit remains; new duplicates are not inserted.
    const secondCandidate = { ...candidate, pairId: 'pair-2', eventSlug: 'game-2',
      marketIds: ['m1', 'm2'] as [string, string] }
    scan('2026-10-09T00:04:00.000Z', [secondCandidate])
    const { refreshSportsMiddleSettlements } = await import('../sports-middle/settlement')
    const refreshed = await refreshSportsMiddleSettlements(10, new Date('2026-10-09T00:05:00.000Z'),
      async id => ({ id, slug: `game-2-total-${id}`, sportsMarketType: 'totals',
        line: id === 'm1' ? 2.5 : 3.5, outcomes: '["Over","Under"]',
        outcomePrices: id === 'm1' ? '["1","0"]' : '["0","1"]',
        closed: true, umaResolutionStatus: 'resolved' }))
    assert.deepEqual(refreshed, { checked: 1, resolved: 1, pending: 0 })
    const graded = readSportsMiddleArchive(1, 20, { eventSlug: 'game-2' }).periods[0]
    assert.deepEqual(graded.settlement?.legPayouts, [1, 1])
    assert.equal(graded.settlement?.capCostProxyResult, 'profit')
    assert.equal(graded.settlement?.payoutPerShare, 2)
    assert.ok(Math.abs((graded.settlement?.capCostProxyPnlPerShare ?? 0) - 0.97) < 1e-9)
    // Both legs hold five shares: $10 payout minus $5.15 all-in cost = $4.85 net profit.
    assert.ok(Math.abs((graded.settlement?.capCostProxyPnlPerShare ?? 0) * 5 - 4.85) < 1e-9)
    const replacement = { ...candidate, marketIds: ['new-a', 'new-b'] as [string, string] }
    scan('2026-10-09T00:06:00.000Z', [replacement])
    assert.equal(readUnsettledSportsMiddlePairs(10, '2026-10-09T00:10:00.000Z').length, 1)
    saveSportsMiddlePairSettlement(candidate.pairId, candidate.marketIds, '2026-10-09T00:07:00.000Z',
      { status: 'resolved', legPayouts: [0, 1] })
    assert.equal(readSportsMiddleArchive(1).periods[0].settlement, null)
    // A different market pair in the same event is still a separate opportunity.
    const grouped = readSportsMiddleArchive(1, 20, { uniquePairs: true })
    assert.equal(grouped.total, 3)
    assert.equal(readSportsMiddleArchive(1, 20, { uniquePairs: true, eventSlug: 'game-1' }).total, 2)
    assert.equal(readSportsMiddleArchive(1, 1, { uniquePairs: true }).periods[0].candidate.marketIds[0], 'new-a')
    assert.equal(readSportsMiddleArchive(2, 1, { uniquePairs: true }).periods[0].candidate.pairId, 'pair-2')
    const profitable = readSportsMiddleArchive(1, 1, { uniquePairs: true, profitableOnly: true })
    assert.equal(profitable.total, 1)
    assert.equal(profitable.periods[0].candidate.pairId, 'pair-2')
    assert.equal(readSportsMiddleArchive(2, 1, { profitableOnly: true }).periods.length, 0)
    assert.equal(readSportsMiddleArchive(1, 20,
      { profitableOnly: true, eventSlug: 'game-1' }).total, 0)
    // Profit filtering must not replace a losing first quote with a later winning quote.
    const changing = { ...candidate, pairId: 'changing', eventSlug: 'game-changing' }
    scan('2026-10-09T00:08:00.000Z', [changing])
    scan('2026-10-09T00:09:00.000Z', [{ ...changing, prices: [0.47, 0.48], cappedAllInCost: 0.98 }])
    saveSportsMiddlePairSettlement(changing.pairId, changing.marketIds, '2026-10-09T00:10:00.000Z',
      { status: 'resolved', legPayouts: [0, 1] })
    assert.equal(readSportsMiddleArchive(1, 20,
      { profitableOnly: true, eventSlug: 'game-changing' }).total, 1)
    assert.equal(readSportsMiddleArchive(1, 20,
      { uniquePairs: true, profitableOnly: true, eventSlug: 'game-changing' }).total, 0)

    const nbaTotal = { ...candidate, pairId: 'nba-total', eventSlug: 'nba-sac-lal-2026-10-09' }
    const nbaSpread = { ...nbaTotal, pairId: 'nba-spread', kind: 'spread',
      marketIds: ['spread-a', 'spread-b'] as [string, string] }
    scan('2026-10-09T00:11:00.000Z', [nbaTotal, nbaSpread])
    scan('2026-10-09T00:12:00.000Z', [{ ...nbaTotal, cappedAllInCost: 1.02 }])
    const spreadOnly = readSportsMiddleArchive(1, 1, { nbaMarket: 'spread' })
    assert.equal(spreadOnly.total, 1)
    assert.equal(spreadOnly.periods[0].candidate.pairId, nbaSpread.pairId)
    const totalPageTwo = readSportsMiddleArchive(2, 1, { nbaMarket: 'total' })
    assert.equal(totalPageTwo.total, 2)
    assert.equal(totalPageTwo.periods[0].candidate.pairId, nbaTotal.pairId)
    assert.equal(totalPageTwo.periods[0].candidate.cappedAllInCost, nbaTotal.cappedAllInCost)
    assert.equal(readSportsMiddleArchive(1, 1, { nbaMarket: 'total', eventSlug: 'game-2' }).total, 0)
    saveSportsMiddlePairSettlement(nbaTotal.pairId, nbaTotal.marketIds, '2026-10-09T00:13:00.000Z',
      { status: 'estimated', legPayouts: [1, 1], reason: '终场比分' })
    const estimated = readSportsMiddleArchive(1, 1, { nbaMarket: 'total' }).periods[0].settlement
    assert.equal(estimated?.status, 'estimated')
    assert.ok((estimated?.capCostProxyPnlPerShare ?? 0) > 0)
    assert.equal(readSportsMiddleArchive(1, 1, { nbaMarket: 'total', profitableOnly: true }).total, 0)
    assert.ok(!readUnsettledSportsMiddlePairs(20, '2026-10-09T00:12:00.000Z')
      .some(row => row.pairId === nbaTotal.pairId))
    assert.equal(readUnsettledSportsMiddlePairs(3, '2026-10-09T00:30:00.000Z', '2026-10-10')[2].pairId,
      nbaTotal.pairId)
    saveSportsMiddlePairSettlement(nbaTotal.pairId, nbaTotal.marketIds, '2026-10-09T00:13:00.000Z',
      { status: 'resolved', legPayouts: [1, 1] })
    const profitableNbaTotals = readSportsMiddleArchive(1, 1,
      { nbaMarket: 'total', uniquePairs: true, profitableOnly: true, eventSlug: 'sac-lal' })
    assert.equal(profitableNbaTotals.total, 1)
    assert.equal(profitableNbaTotals.periods[0].seenCount, 2)
    // Both records lose under the cap, but earn a positive proxy at observed prices.
    const { findMiddlePairs, quoteMiddlePair } = await import('../sports-middle/core')
    const pair = findMiddlePairs({ id: 'x', slug: 'x', markets: [2.5, 3.5].map((line, i) => ({
      id: String(i), question: 'total', slug: `x-total-${i + 2}pt5`, sportsMarketType: 'totals',
      conditionId: String(i), active: true, acceptingOrders: true, line, feesEnabled: false,
      outcomes: '["Over","Under"]', clobTokenIds: JSON.stringify([`over${i}`, `under${i}`]),
    })) })[0]
    const quote = quoteMiddlePair(pair, new Map([
      ['over0', { asks: [{ price: '.48', size: '4' }, { price: '.51', size: '1' }] }],
      ['under1', { asks: [{ price: '.50', size: '5' }] }],
    ]))!
    const depth = { ...candidate, pairId: 'depth', eventSlug: 'cost-test',
      prices: quote.legs.map(leg => leg.averagePrice) as [number, number],
      quoteLegs: quote.legs, allInCost: quote.allInCost, cappedAllInCost: quote.cappedAllInCost }
    const legacy = { ...candidate, pairId: 'legacy', eventSlug: 'cost-test', prices: [.48, .49] as [number, number] }
    scan('2026-10-09T00:14:00.000Z', [depth, legacy])
    for (const row of [depth, legacy]) {
      saveSportsMiddlePairSettlement(row.pairId, row.marketIds, '2026-10-09T00:15:00.000Z',
        { status: 'resolved', legPayouts: [1, 0] })
    }
    const wins = readSportsMiddleArchive(1, 20, { eventSlug: 'cost-test', profitableOnly: true })
    assert.equal(wins.total, 2)
    const stored = wins.periods.find(row => row.candidate.pairId === 'depth')!
    assert.equal(stored.cost.legacy, false)
    assert.equal(stored.cost.feeUsd, 0)
    assert.equal(stored.proxyPnlUsd, .07)
    assert.equal(stored.settlement?.capCostProxyResult, 'loss')
    assert.deepEqual(stored.candidate.quoteLegs, quote.legs)
  } finally {
    closeDatabase()
    if (previousPath === undefined) delete process.env.DB_PATH
    else process.env.DB_PATH = previousPath
    rmSync(directory, { recursive: true, force: true })
  }
})
