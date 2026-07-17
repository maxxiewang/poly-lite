import getDatabase from '../db'
import { tomorrowForecastRepository } from './tomorrow-forecast-repository'

export type TomorrowOutlookDirection = 'up' | 'flat' | 'down'
export type TomorrowOutlookStatus = 'complete' | 'no_data' | 'error'

export type TomorrowOutlookInput = {
  city_id: number
  icao: string
  local_date: string
  metar_observed_at_utc: string
  metar_observed_at_local: string
  metar_temp_c: number
  metar_raw: string
  metar_temperature_source: string
  next_report_at_utc: string
  next_report_at_local: string
  tomorrow_run_id: number | null
  requested_at_utc: string | null
  model_current_temp_c: number | null
  model_next_temp_c: number | null
  model_delta_c: number | null
  anchored_next_temp_c: number | null
  interval_max_temp_c: number | null
  interval_min_temp_c: number | null
  cloud_cover_current_pct: number | null
  cloud_cover_next_pct: number | null
  precipitation_probability_max_pct: number | null
  wind_speed_current_mps: number | null
  wind_speed_next_mps: number | null
  direction: TomorrowOutlookDirection | null
  status: TomorrowOutlookStatus
  algorithm_version: string
  error: string | null
}

export type TomorrowOutlookRow = TomorrowOutlookInput & {
  id: number
  actual_metar_observed_at_utc: string | null
  actual_metar_temp_c: number | null
  actual_delta_c: number | null
  actual_direction: TomorrowOutlookDirection | null
  direction_hit: number | null
  verified_at_utc: string | null
  created_at: string
  updated_at: string
}

let tablesInitialized = false

export class TomorrowOutlookRepository {
  ensureTables() {
    if (tablesInitialized) return
    tablesInitialized = true
    tomorrowForecastRepository.ensureTables()
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS tomorrow_metar_outlooks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_id INTEGER NOT NULL,
        icao TEXT NOT NULL,
        local_date TEXT NOT NULL,
        metar_observed_at_utc TEXT NOT NULL,
        metar_observed_at_local TEXT NOT NULL,
        metar_temp_c REAL NOT NULL,
        metar_raw TEXT NOT NULL,
        metar_temperature_source TEXT NOT NULL,
        next_report_at_utc TEXT NOT NULL,
        next_report_at_local TEXT NOT NULL,
        tomorrow_run_id INTEGER,
        requested_at_utc TEXT,
        model_current_temp_c REAL,
        model_next_temp_c REAL,
        model_delta_c REAL,
        anchored_next_temp_c REAL,
        interval_max_temp_c REAL,
        interval_min_temp_c REAL,
        cloud_cover_current_pct REAL,
        cloud_cover_next_pct REAL,
        precipitation_probability_max_pct REAL,
        wind_speed_current_mps REAL,
        wind_speed_next_mps REAL,
        direction TEXT,
        status TEXT NOT NULL,
        algorithm_version TEXT NOT NULL,
        error TEXT,
        actual_metar_observed_at_utc TEXT,
        actual_metar_temp_c REAL,
        actual_delta_c REAL,
        actual_direction TEXT,
        direction_hit INTEGER,
        verified_at_utc TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(icao, metar_observed_at_utc),
        FOREIGN KEY (tomorrow_run_id) REFERENCES tomorrow_forecast_runs(id)
      );

      CREATE INDEX IF NOT EXISTS idx_tomorrow_outlooks_city_date
        ON tomorrow_metar_outlooks(city_id, local_date, metar_observed_at_utc DESC);
      CREATE INDEX IF NOT EXISTS idx_tomorrow_outlooks_pending
        ON tomorrow_metar_outlooks(icao, verified_at_utc, next_report_at_utc);
    `)
  }

  findByObservation(icao: string, observedAtUtc: string) {
    this.ensureTables()
    return getDatabase()
      .prepare(`SELECT * FROM tomorrow_metar_outlooks WHERE icao = ? AND metar_observed_at_utc = ?`)
      .get(icao, observedAtUtc) as TomorrowOutlookRow | undefined
  }

  upsert(input: TomorrowOutlookInput) {
    this.ensureTables()
    const db = getDatabase()
    db.prepare(`
      INSERT INTO tomorrow_metar_outlooks (
        city_id, icao, local_date, metar_observed_at_utc, metar_observed_at_local,
        metar_temp_c, metar_raw, metar_temperature_source, next_report_at_utc,
        next_report_at_local, tomorrow_run_id, requested_at_utc, model_current_temp_c,
        model_next_temp_c, model_delta_c, anchored_next_temp_c, interval_max_temp_c,
        interval_min_temp_c, cloud_cover_current_pct, cloud_cover_next_pct,
        precipitation_probability_max_pct, wind_speed_current_mps, wind_speed_next_mps,
        direction, status, algorithm_version, error, updated_at
      ) VALUES (
        @city_id, @icao, @local_date, @metar_observed_at_utc, @metar_observed_at_local,
        @metar_temp_c, @metar_raw, @metar_temperature_source, @next_report_at_utc,
        @next_report_at_local, @tomorrow_run_id, @requested_at_utc, @model_current_temp_c,
        @model_next_temp_c, @model_delta_c, @anchored_next_temp_c, @interval_max_temp_c,
        @interval_min_temp_c, @cloud_cover_current_pct, @cloud_cover_next_pct,
        @precipitation_probability_max_pct, @wind_speed_current_mps, @wind_speed_next_mps,
        @direction, @status, @algorithm_version, @error, datetime('now')
      )
      ON CONFLICT(icao, metar_observed_at_utc) DO UPDATE SET
        tomorrow_run_id = excluded.tomorrow_run_id,
        requested_at_utc = excluded.requested_at_utc,
        model_current_temp_c = excluded.model_current_temp_c,
        model_next_temp_c = excluded.model_next_temp_c,
        model_delta_c = excluded.model_delta_c,
        anchored_next_temp_c = excluded.anchored_next_temp_c,
        interval_max_temp_c = excluded.interval_max_temp_c,
        interval_min_temp_c = excluded.interval_min_temp_c,
        cloud_cover_current_pct = excluded.cloud_cover_current_pct,
        cloud_cover_next_pct = excluded.cloud_cover_next_pct,
        precipitation_probability_max_pct = excluded.precipitation_probability_max_pct,
        wind_speed_current_mps = excluded.wind_speed_current_mps,
        wind_speed_next_mps = excluded.wind_speed_next_mps,
        direction = excluded.direction,
        status = excluded.status,
        algorithm_version = excluded.algorithm_version,
        error = excluded.error,
        updated_at = datetime('now')
    `).run(input)
    return this.findByObservation(input.icao, input.metar_observed_at_utc)!
  }

  verifyPending(input: {
    icao: string
    observedAtUtc: string
    temperatureC: number
    classify: (delta: number) => TomorrowOutlookDirection
  }) {
    this.ensureTables()
    const observedMs = Date.parse(input.observedAtUtc)
    if (!Number.isFinite(observedMs)) return [] as TomorrowOutlookRow[]
    const earliestTarget = new Date(observedMs - 20 * 60_000).toISOString()
    const rows = getDatabase()
      .prepare(`
        SELECT * FROM tomorrow_metar_outlooks
        WHERE icao = ?
          AND status = 'complete'
          AND verified_at_utc IS NULL
          AND next_report_at_utc <= ?
          AND next_report_at_utc >= ?
          AND metar_observed_at_utc < ?
        ORDER BY next_report_at_utc ASC
      `)
      .all(input.icao, input.observedAtUtc, earliestTarget, input.observedAtUtc) as TomorrowOutlookRow[]

    const stmt = getDatabase().prepare(`
      UPDATE tomorrow_metar_outlooks SET
        actual_metar_observed_at_utc = ?,
        actual_metar_temp_c = ?,
        actual_delta_c = ?,
        actual_direction = ?,
        direction_hit = ?,
        verified_at_utc = datetime('now'),
        updated_at = datetime('now')
      WHERE id = ?
    `)
    for (const row of rows) {
      const delta = Number((input.temperatureC - row.metar_temp_c).toFixed(2))
      const actualDirection = input.classify(delta)
      stmt.run(input.observedAtUtc, input.temperatureC, delta, actualDirection, row.direction === actualDirection ? 1 : 0, row.id)
    }
    return rows
  }

  getByCityDate(cityId: number, localDate: string, limit = 100) {
    this.ensureTables()
    return getDatabase()
      .prepare(`
        SELECT * FROM tomorrow_metar_outlooks
        WHERE city_id = ? AND local_date = ?
        ORDER BY metar_observed_at_utc DESC
        LIMIT ?
      `)
      .all(cityId, localDate, limit) as TomorrowOutlookRow[]
  }

  getLatestByCity(cityId: number) {
    this.ensureTables()
    return getDatabase()
      .prepare(`SELECT * FROM tomorrow_metar_outlooks WHERE city_id = ? ORDER BY metar_observed_at_utc DESC LIMIT 1`)
      .get(cityId) as TomorrowOutlookRow | undefined
  }
}

export const tomorrowOutlookRepository = new TomorrowOutlookRepository()
