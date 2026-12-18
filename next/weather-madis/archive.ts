import { getDatabase } from '../database/db'
import { weatherCities, type WeatherCity } from '../app/weather/cities'
import type { MadisCurveResponse } from '../app/weather/madis-types'
import { localForecastTime } from '../app/api/weather-dashboard/nwp/forecast-time'
import { MADIS_FRESHNESS_MS, MADIS_HOUR_MS, type MadisFileVersion, type MadisObservation } from './source'

export const madisCities = weatherCities.filter((city) => city.country === '美国')
const citiesByStation = new Map(madisCities.map((city) => [city.airportCode, city]))

const initialized = new WeakSet<object>()
function database() {
  const db = getDatabase()
  if (!initialized.has(db)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS madis_observations (
        station TEXT NOT NULL, local_date TEXT NOT NULL, observed_at INTEGER NOT NULL,
        received_at INTEGER NOT NULL, first_seen_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        temp_c REAL NOT NULL, whole_degree INTEGER NOT NULL, quality TEXT NOT NULL,
        PRIMARY KEY (station, observed_at)
      );
      CREATE INDEX IF NOT EXISTS idx_madis_station_day ON madis_observations (station, local_date, observed_at);
      CREATE TABLE IF NOT EXISTS madis_hour_archive (
        hour_utc INTEGER PRIMARY KEY, checked_at INTEGER NOT NULL, last_success_at INTEGER,
        etag TEXT, last_modified TEXT, error TEXT
      );
    `)
    initialized.add(db)
  }
  return db
}

export type MadisHourState = {
  hour_utc: number; checked_at: number; last_success_at: number | null
  etag: string | null; last_modified: string | null; error: string | null
}

export function readMadisHour(hour: number) {
  return database().prepare('SELECT * FROM madis_hour_archive WHERE hour_utc = ?').get(hour) as MadisHourState | undefined
}

export function saveMadisHour(hour: number, checkedAt: number, observations: readonly MadisObservation[] | null, version: MadisFileVersion) {
  const db = database()
  const write = db.prepare(`INSERT INTO madis_observations
    (station, local_date, observed_at, received_at, first_seen_at, updated_at, temp_c, whole_degree, quality)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(station, observed_at) DO UPDATE SET
      received_at = excluded.received_at, updated_at = excluded.updated_at,
      temp_c = excluded.temp_c, whole_degree = excluded.whole_degree, quality = excluded.quality
    WHERE excluded.received_at >= madis_observations.received_at
      AND excluded.updated_at >= madis_observations.updated_at
      AND (excluded.received_at != madis_observations.received_at OR excluded.temp_c != madis_observations.temp_c
        OR excluded.whole_degree != madis_observations.whole_degree OR excluded.quality != madis_observations.quality)`)
  db.transaction(() => {
    for (const row of observations ?? []) {
      const city = citiesByStation.get(row.station)
      if (!city || !(row.observedAt >= hour && row.observedAt < hour + MADIS_HOUR_MS &&
          row.observedAt <= row.receivedAt && row.receivedAt <= checkedAt)) continue
      const date = localForecastTime(new Date(row.observedAt).toISOString(), city.timezone)!.slice(0, 10)
      write.run(row.station, date, row.observedAt, row.receivedAt, checkedAt, checkedAt, row.tempC, Number(row.wholeDegree), row.quality)
    }
    db.prepare(`INSERT INTO madis_hour_archive (hour_utc, checked_at, last_success_at, etag, last_modified, error)
      VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT(hour_utc) DO UPDATE SET
      checked_at = excluded.checked_at, last_success_at = excluded.last_success_at,
      etag = excluded.etag, last_modified = excluded.last_modified, error = NULL
      WHERE excluded.checked_at >= madis_hour_archive.checked_at`).run(hour, checkedAt, checkedAt, version.etag, version.lastModified)
  }).immediate()
}

export function failMadisHour(hour: number, checkedAt: number, error: string) {
  database().prepare(`INSERT INTO madis_hour_archive (hour_utc, checked_at, error) VALUES (?, ?, ?)
    ON CONFLICT(hour_utc) DO UPDATE SET checked_at = excluded.checked_at, error = excluded.error
    WHERE excluded.checked_at >= madis_hour_archive.checked_at`).run(hour, checkedAt, error.slice(0, 160))
}

type StoredObservation = {
  station: string; observed_at: number; received_at: number; first_seen_at: number; updated_at: number
  temp_c: number; whole_degree: number; quality: MadisObservation['quality']
}

export function readMadisDay(city: WeatherCity, date: string, now = Date.now()): MadisCurveResponse {
  const db = database()
  const toUtc = (at: number) => new Date(at).toISOString()
  const toLocal = (at: number) => localForecastTime(toUtc(at), city.timezone)!
  const stored = db.prepare(`SELECT * FROM madis_observations WHERE station = ? AND local_date = ?
    AND observed_at <= ? AND received_at <= ? AND updated_at <= ? ORDER BY observed_at`).all(city.airportCode, date, now, now, now) as StoredObservation[]
  const rows = stored.map((row) => ({
    station: row.station, observedAtUtc: toUtc(row.observed_at), observedAtLocal: toLocal(row.observed_at),
    receivedAtUtc: toUtc(row.received_at), receivedAtLocal: toLocal(row.received_at),
    firstSeenAtUtc: toUtc(row.first_seen_at), firstSeenAtLocal: toLocal(row.first_seen_at),
    updatedAtUtc: toUtc(row.updated_at), tempC: row.temp_c, wholeDegree: Boolean(row.whole_degree), quality: row.quality,
  }))
  const currentHour = now - now % MADIS_HOUR_MS
  const poll = db.prepare(`SELECT * FROM madis_hour_archive WHERE hour_utc BETWEEN ? AND ?
    ORDER BY hour_utc DESC LIMIT 1`).get(currentHour - 2 * MADIS_HOUR_MS, currentHour) as MadisHourState | undefined
  const lastSuccess = db.prepare(`SELECT MAX(last_success_at) AS at FROM madis_hour_archive
    WHERE hour_utc BETWEEN ? AND ?`).get(currentHour - 2 * MADIS_HOUR_MS, currentHour) as { at: number | null }
  const today = toLocal(now).slice(0, 10) === date
  const latest = stored.at(-1)
  return { cityId: city.id, station: city.airportCode, date, rows,
    checkedAtUtc: poll ? toUtc(poll.checked_at) : null, lastSuccessAtUtc: lastSuccess.at == null ? null : toUtc(lastSuccess.at),
    collectorError: poll?.error ?? null, stale: today && (!latest || now - latest.observed_at > MADIS_FRESHNESS_MS) }
}
