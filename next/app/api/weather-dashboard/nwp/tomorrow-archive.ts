import { createHash } from 'node:crypto'

import { getDatabase } from '@/database/db'
import { localForecastTime } from './forecast-time'

export type TomorrowPoint = { time: string; temperature: number }
export type TomorrowSnapshot = { capturedAtUtc: string; capturedAtLocal: string; points: TomorrowPoint[] }
type PollRow = { checked_at_utc: string; points_json: string }
type RevisionRow = { id: number; content_hash: string }
let schemaReady = false

function database() {
  const db = getDatabase()
  if (!schemaReady) db.exec(`
    CREATE TABLE IF NOT EXISTS tomorrow_hourly_forecast_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      city_id INTEGER NOT NULL,
      local_date TEXT NOT NULL,
      first_seen_utc TEXT NOT NULL,
      last_seen_utc TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      points_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tomorrow_hourly_revisions_city_day
      ON tomorrow_hourly_forecast_revisions (city_id, local_date, id);
    CREATE TABLE IF NOT EXISTS tomorrow_hourly_forecast_polls (
      city_id INTEGER NOT NULL,
      slot_utc TEXT NOT NULL,
      local_date TEXT NOT NULL,
      checked_at_utc TEXT NOT NULL,
      status TEXT NOT NULL,
      revision_id INTEGER,
      error TEXT,
      PRIMARY KEY (city_id, slot_utc)
    );
    CREATE INDEX IF NOT EXISTS idx_tomorrow_hourly_polls_city_day
      ON tomorrow_hourly_forecast_polls (city_id, local_date, checked_at_utc);
  `)
  schemaReady = true
  return db
}

export function claimTomorrowPoll(cityId: number, date: string, slotUtc: string) {
  return database().prepare(`INSERT OR IGNORE INTO tomorrow_hourly_forecast_polls
    (city_id, slot_utc, local_date, checked_at_utc, status)
    VALUES (?, ?, ?, ?, 'started')`).run(cityId, slotUtc, date, new Date().toISOString()).changes === 1
}

export function failTomorrowPoll(cityId: number, slotUtc: string, error: string) {
  database().prepare(`UPDATE tomorrow_hourly_forecast_polls SET status = 'failed', error = ?
    WHERE city_id = ? AND slot_utc = ?`).run(error.slice(0, 160), cityId, slotUtc)
}

export function saveTomorrowPoll(cityId: number, date: string, slotUtc: string, points: TomorrowPoint[]) {
  const db = database()
  const normalized = points.filter((point) => point.time.startsWith(`${date}T`)
    && point.time.slice(11, 16) >= '06:00' && point.time.slice(11, 16) <= '21:00'
    && Number.isFinite(point.temperature)).sort((a, b) => a.time.localeCompare(b.time))
  if (!normalized.length) {
    db.prepare(`UPDATE tomorrow_hourly_forecast_polls SET status = 'empty' WHERE city_id = ? AND slot_utc = ?`).run(cityId, slotUtc)
    return 'empty' as const
  }
  const content = JSON.stringify(normalized)
  const hash = createHash('sha256').update(content).digest('hex')
  return db.transaction(() => {
    const last = db.prepare(`SELECT id, content_hash FROM tomorrow_hourly_forecast_revisions
      WHERE city_id = ? AND local_date = ? ORDER BY id DESC LIMIT 1`).get(cityId, date) as RevisionRow | undefined
    const checkedAt = new Date().toISOString()
    let revisionId: number
    let status: 'saved' | 'unchanged'
    if (last?.content_hash === hash) {
      revisionId = last.id
      status = 'unchanged'
      db.prepare('UPDATE tomorrow_hourly_forecast_revisions SET last_seen_utc = ? WHERE id = ?').run(checkedAt, revisionId)
    } else {
      revisionId = Number(db.prepare(`INSERT INTO tomorrow_hourly_forecast_revisions
        (city_id, local_date, first_seen_utc, last_seen_utc, content_hash, points_json)
        VALUES (?, ?, ?, ?, ?, ?)`).run(cityId, date, checkedAt, checkedAt, hash, content).lastInsertRowid)
      status = 'saved'
    }
    db.prepare(`UPDATE tomorrow_hourly_forecast_polls SET checked_at_utc = ?, status = ?, revision_id = ?
      WHERE city_id = ? AND slot_utc = ?`).run(checkedAt, status, revisionId, cityId, slotUtc)
    return status
  })()
}

export function readTomorrowSnapshots(cityId: number, date: string, timezone: string, now = new Date()): TomorrowSnapshot[] {
  const polls = database().prepare(`SELECT p.checked_at_utc, r.points_json
    FROM tomorrow_hourly_forecast_polls p JOIN tomorrow_hourly_forecast_revisions r ON r.id = p.revision_id
    WHERE p.city_id = ? AND p.local_date = ? AND p.checked_at_utc <= ?
    ORDER BY p.checked_at_utc DESC`).all(cityId, date, now.toISOString()) as PollRow[]
  return selectTomorrowSnapshots(polls, date, timezone)
}

export function selectTomorrowSnapshots(polls: PollRow[], date: string, timezone: string): TomorrowSnapshot[] {
  return polls.flatMap((poll) => {
    let points: TomorrowPoint[]
    try { points = JSON.parse(poll.points_json) as TomorrowPoint[] } catch { return [] }
    if (!Array.isArray(points)) return []
    const valid = points.filter((point) => point && typeof point.time === 'string' && point.time.startsWith(`${date}T`)
      && typeof point.temperature === 'number' && Number.isFinite(point.temperature))
    if (!valid.length) return []
    return [{ capturedAtUtc: poll.checked_at_utc, capturedAtLocal: localForecastTime(poll.checked_at_utc, timezone) ?? poll.checked_at_utc, points: valid }]
  })
}
