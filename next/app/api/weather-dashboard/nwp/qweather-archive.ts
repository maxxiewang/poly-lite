import { createHash } from 'node:crypto'

import { getDatabase } from '@/database/db'
import { localForecastTime } from './forecast-time'

export type QWeatherPoint = { time: string; temperature: number; forecastAtUtc: string }
export type ArchivedQWeatherPoint = QWeatherPoint & { capturedAtUtc: string; capturedAtLocal: string; basis: 'archived' }

type RevisionRow = { id: number; content_hash: string }
export type QWeatherArchivedPoll = { checked_at_utc: string; points_json: string }
export type QWeatherSnapshot = { capturedAtUtc: string; capturedAtLocal: string; points: QWeatherPoint[] }
let schemaReady = false

function database() {
  const db = getDatabase()
  if (!schemaReady) db.exec(`
    CREATE TABLE IF NOT EXISTS qweather_forecast_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      city_id INTEGER NOT NULL,
      local_date TEXT NOT NULL,
      first_seen_utc TEXT NOT NULL,
      last_seen_utc TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      points_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_qweather_revisions_city_day
      ON qweather_forecast_revisions (city_id, local_date, id);
    CREATE TABLE IF NOT EXISTS qweather_forecast_polls (
      city_id INTEGER NOT NULL,
      slot_utc TEXT NOT NULL,
      local_date TEXT NOT NULL,
      checked_at_utc TEXT NOT NULL,
      status TEXT NOT NULL,
      revision_id INTEGER,
      error TEXT,
      PRIMARY KEY (city_id, slot_utc)
    );
    CREATE INDEX IF NOT EXISTS idx_qweather_polls_city_day
      ON qweather_forecast_polls (city_id, local_date, checked_at_utc);
  `)
  schemaReady = true
  return db
}

export function claimQWeatherPoll(cityId: number, date: string, slotUtc: string) {
  return database().prepare(`INSERT OR IGNORE INTO qweather_forecast_polls
    (city_id, slot_utc, local_date, checked_at_utc, status)
    VALUES (?, ?, ?, ?, 'started')`).run(cityId, slotUtc, date, new Date().toISOString()).changes === 1
}

export function failQWeatherPoll(cityId: number, slotUtc: string, error: string) {
  database().prepare(`UPDATE qweather_forecast_polls SET status = 'failed', error = ?
    WHERE city_id = ? AND slot_utc = ?`).run(error.slice(0, 160), cityId, slotUtc)
}

export function saveQWeatherPoll(cityId: number, date: string, slotUtc: string, points: QWeatherPoint[]) {
  const db = database()
  const normalized = points.filter((point) => point.time.startsWith(`${date}T`) && Number(point.time.slice(11, 13)) >= 6 && Number(point.time.slice(11, 13)) <= 21)
    .sort((a, b) => a.forecastAtUtc.localeCompare(b.forecastAtUtc))
  if (!normalized.length) {
    db.prepare(`UPDATE qweather_forecast_polls SET status = 'empty' WHERE city_id = ? AND slot_utc = ?`).run(cityId, slotUtc)
    return 'empty' as const
  }
  const content = JSON.stringify(normalized)
  const hash = createHash('sha256').update(content).digest('hex')
  return db.transaction(() => {
    const last = db.prepare(`SELECT id, content_hash FROM qweather_forecast_revisions
      WHERE city_id = ? AND local_date = ? ORDER BY id DESC LIMIT 1`).get(cityId, date) as RevisionRow | undefined
    const checkedAt = new Date().toISOString()
    let revisionId: number
    let status: 'saved' | 'unchanged'
    if (last?.content_hash === hash) {
      revisionId = last.id
      status = 'unchanged'
      db.prepare('UPDATE qweather_forecast_revisions SET last_seen_utc = ? WHERE id = ?').run(checkedAt, revisionId)
    } else {
      revisionId = Number(db.prepare(`INSERT INTO qweather_forecast_revisions
        (city_id, local_date, first_seen_utc, last_seen_utc, content_hash, points_json)
        VALUES (?, ?, ?, ?, ?, ?)`).run(cityId, date, checkedAt, checkedAt, hash, content).lastInsertRowid)
      status = 'saved'
    }
    db.prepare(`UPDATE qweather_forecast_polls SET checked_at_utc = ?, status = ?, revision_id = ?
      WHERE city_id = ? AND slot_utc = ?`).run(checkedAt, status, revisionId, cityId, slotUtc)
    return status
  })()
}

/** Past hours use the last successful forecast poll strictly before that hour began. */
export function readArchivedQWeatherPoints(cityId: number, date: string, timezone: string, now = new Date()): ArchivedQWeatherPoint[] {
  const polls = database().prepare(`SELECT p.checked_at_utc, r.points_json
    FROM qweather_forecast_polls p JOIN qweather_forecast_revisions r ON r.id = p.revision_id
    WHERE p.city_id = ? AND p.local_date = ? AND p.checked_at_utc < ?
    ORDER BY p.checked_at_utc DESC`).all(cityId, date, now.toISOString()) as QWeatherArchivedPoll[]
  return selectArchivedQWeatherPoints(polls, timezone, now)
}

/** Every successful capture remains selectable, including unchanged forecasts. */
export function readQWeatherSnapshots(cityId: number, date: string, timezone: string, now = new Date()): QWeatherSnapshot[] {
  const polls = database().prepare(`SELECT p.checked_at_utc, r.points_json
    FROM qweather_forecast_polls p JOIN qweather_forecast_revisions r ON r.id = p.revision_id
    WHERE p.city_id = ? AND p.local_date = ? AND p.checked_at_utc <= ?
    ORDER BY p.checked_at_utc DESC`).all(cityId, date, now.toISOString()) as QWeatherArchivedPoll[]
  return selectQWeatherSnapshots(polls, date, timezone)
}

export function selectQWeatherSnapshots(polls: QWeatherArchivedPoll[], date: string, timezone: string): QWeatherSnapshot[] {
  return polls.flatMap((poll) => {
    let points: QWeatherPoint[]
    try { points = JSON.parse(poll.points_json) as QWeatherPoint[] } catch { return [] }
    if (!Array.isArray(points)) return []
    const valid = points.filter((point) => point && typeof point.time === 'string' && point.time.startsWith(`${date}T`)
      && typeof point.temperature === 'number' && Number.isFinite(point.temperature)
      && typeof point.forecastAtUtc === 'string' && Number.isFinite(Date.parse(point.forecastAtUtc)))
    if (!valid.length) return []
    return [{ capturedAtUtc: poll.checked_at_utc, capturedAtLocal: localForecastTime(poll.checked_at_utc, timezone) ?? poll.checked_at_utc, points: valid }]
  })
}

export function selectArchivedQWeatherPoints(polls: QWeatherArchivedPoll[], timezone: string, now: Date): ArchivedQWeatherPoint[] {
  const selected = new Map<string, ArchivedQWeatherPoint>()
  for (const poll of polls) {
    let points: QWeatherPoint[]
    try { points = JSON.parse(poll.points_json) as QWeatherPoint[] } catch { continue }
    for (const point of points) {
      const targetTime = Date.parse(point.forecastAtUtc)
      if (!Number.isFinite(targetTime) || targetTime > now.getTime() || poll.checked_at_utc >= point.forecastAtUtc || selected.has(point.forecastAtUtc)) continue
      selected.set(point.forecastAtUtc, {
        ...point, basis: 'archived', capturedAtUtc: poll.checked_at_utc,
        capturedAtLocal: localForecastTime(poll.checked_at_utc, timezone) ?? poll.checked_at_utc,
      })
    }
  }
  return Array.from(selected.values()).sort((a, b) => a.forecastAtUtc.localeCompare(b.forecastAtUtc))
}
