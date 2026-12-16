import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { trialLimits } from '../sports-arbitrage/trial-limits'
const limits = { maxPerGame: 3, maxRolling24h: 4, gameCooldownMs: 300000, globalCooldownMs: 30000 }
test('same game accepts spaced opportunities, never duplicates an opposing side or resets at midnight', () => {
  const db = new Database(':memory:')
  try {
    const a = trialLimits(db, limits),
      b = trialLimits(db, limits)
    const entry = { at: 86399999, game: 'nba-a-b-2026-12-16', condition: '1', detail: '{}' }
    assert.ok(a.claim(entry))
    assert.ok(!b.claim({ ...entry, condition: '2' }))
    assert.ok(!b.claim({ ...entry, at: entry.at + 299999, condition: '2' }))
    assert.ok(!b.claim({ ...entry, at: entry.at + 300000 }))
    assert.ok(b.claim({ ...entry, at: entry.at + 300000, condition: '2' }))
    assert.ok(a.claim({ ...entry, at: entry.at + 600000, condition: '3' }))
    assert.ok(!a.claim({ ...entry, at: entry.at + 900000, condition: '4' }))
    assert.ok(!a.claim({ ...entry, game: 'other', at: entry.at + 610000, condition: '4' }))
    assert.ok(b.claim({ ...entry, game: 'other', at: entry.at + 630000, condition: '4' }))
    const restarted = trialLimits(db, limits)
    assert.ok(!restarted.claim({ ...entry, game: 'other', at: entry.at + 86399999, condition: '5' }))
    assert.ok(restarted.claim({ ...entry, game: 'other', at: entry.at + 86400000, condition: '5' }))
    assert.equal(restarted.read(entry.at + 86400000).recent.length, 4)
    assert.throws(() => trialLimits(db, { ...limits, gameCooldownMs: 0 }))
  } finally {
    db.close()
  }
})
