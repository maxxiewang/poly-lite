import getDatabase from '../db'

export type TomorrowTrackedCity = {
  city_id: number
  city_name: string
  airport_code: string | null
  timezone: string
  enabled: number
  interval_minutes: number
  last_requested_at_utc: string | null
  next_requested_at_utc: string | null
  last_error: string | null
  updated_at: string
}

export type TomorrowForecastPointInput = {
  city_id: number
  forecast_time_utc: string
  forecast_time_local: string
  forecast_local_date: string
  temp_c: number | null
  apparent_c: number | null
}

export type TomorrowForecastRunInput = {
  city_id: number
  requested_at_utc: string
  requested_at_local: string
  target_local_date: string
  today_high_temp_c: number | null
  peak_temp_c: number | null
  peak_time_local: string | null
  api_key_slot: string | null
  source: 'manual' | 'scheduled' | 'metar-triggered'
  raw_json: string | null
  points: TomorrowForecastPointInput[]
}

export type TomorrowForecastRunRow = {
  id: number
  city_id: number
  requested_at_utc: string
  requested_at_local: string
  target_local_date: string
  today_high_temp_c: number | null
  peak_temp_c: number | null
  peak_time_local: string | null
  api_key_slot: string | null
  source: string
  created_at: string
}

export type TomorrowForecastPointRow = {
  id: number
  run_id: number
  city_id: number
  forecast_time_utc: string
  forecast_time_local: string
  forecast_local_date: string
  temp_c: number | null
  apparent_c: number | null
  created_at: string
}

export type TomorrowTrackInput = {
  city_id: number
  city_name: string
  airport_code?: string | null
  timezone: string
  interval_minutes?: number
  next_requested_at_utc?: string | null
}

let tablesInitialized = false

export class TomorrowForecastRepository {
  ensureTables() {
    if (tablesInitialized) return
    tablesInitialized = true

    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS tomorrow_tracked_cities (
        city_id INTEGER PRIMARY KEY,
        city_name TEXT NOT NULL,
        airport_code TEXT,
        timezone TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        interval_minutes INTEGER NOT NULL DEFAULT 20,
        last_requested_at_utc TEXT,
        next_requested_at_utc TEXT,
        last_error TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS tomorrow_forecast_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_id INTEGER NOT NULL,
        requested_at_utc TEXT NOT NULL,
        requested_at_local TEXT NOT NULL,
        target_local_date TEXT NOT NULL,
        today_high_temp_c REAL,
        peak_temp_c REAL,
        peak_time_local TEXT,
        api_key_slot TEXT,
        source TEXT NOT NULL DEFAULT 'scheduled',
        raw_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS tomorrow_forecast_points (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id INTEGER NOT NULL,
        city_id INTEGER NOT NULL,
        forecast_time_utc TEXT NOT NULL,
        forecast_time_local TEXT NOT NULL,
        forecast_local_date TEXT NOT NULL,
        temp_c REAL,
        apparent_c REAL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (run_id) REFERENCES tomorrow_forecast_runs(id)
      );

      CREATE INDEX IF NOT EXISTS idx_tomorrow_tracked_due
        ON tomorrow_tracked_cities(enabled, next_requested_at_utc);

      CREATE INDEX IF NOT EXISTS idx_tomorrow_runs_city_date
        ON tomorrow_forecast_runs(city_id, target_local_date, requested_at_utc DESC);

      CREATE INDEX IF NOT EXISTS idx_tomorrow_points_run
        ON tomorrow_forecast_points(run_id, forecast_time_utc);
    `)

    const runColumns = db.prepare(`PRAGMA table_info(tomorrow_forecast_runs)`).all() as Array<{ name: string }>
    if (!runColumns.some((column) => column.name === 'api_key_slot')) {
      try {
        db.exec(`ALTER TABLE tomorrow_forecast_runs ADD COLUMN api_key_slot TEXT`)
      } catch (error) {
        if (!String(error).includes('duplicate column name')) throw error
      }
    }
  }

  upsertTrackedCity(input: TomorrowTrackInput) {
    this.ensureTables()
    const db = getDatabase()
    db.prepare(`
      INSERT INTO tomorrow_tracked_cities (
        city_id, city_name, airport_code, timezone, enabled,
        interval_minutes, next_requested_at_utc, last_error, updated_at
      )
      VALUES (?, ?, ?, ?, 1, ?, ?, NULL, datetime('now'))
      ON CONFLICT(city_id) DO UPDATE SET
        city_name = excluded.city_name,
        airport_code = excluded.airport_code,
        timezone = excluded.timezone,
        enabled = 1,
        interval_minutes = excluded.interval_minutes,
        next_requested_at_utc = COALESCE(excluded.next_requested_at_utc, tomorrow_tracked_cities.next_requested_at_utc),
        last_error = NULL,
        updated_at = datetime('now')
    `).run(
      input.city_id,
      input.city_name,
      input.airport_code ?? null,
      input.timezone,
      input.interval_minutes ?? 20,
      input.next_requested_at_utc ?? null,
    )
  }

  disableTrackedCity(cityId: number) {
    this.ensureTables()
    getDatabase()
      .prepare(`
        UPDATE tomorrow_tracked_cities
        SET enabled = 0, updated_at = datetime('now')
        WHERE city_id = ?
      `)
      .run(cityId)
  }

  getDueTrackedCities(nowUtc: string) {
    this.ensureTables()
    return getDatabase()
      .prepare(`
        SELECT *
        FROM tomorrow_tracked_cities
        WHERE enabled = 1
          AND (next_requested_at_utc IS NULL OR next_requested_at_utc <= ?)
        ORDER BY next_requested_at_utc ASC
      `)
      .all(nowUtc) as TomorrowTrackedCity[]
  }

  getTrackedCities() {
    this.ensureTables()
    return getDatabase()
      .prepare(`
        SELECT *
        FROM tomorrow_tracked_cities
        ORDER BY enabled DESC, city_name ASC
      `)
      .all() as TomorrowTrackedCity[]
  }

  getRecentRuns(cityId: number, targetLocalDate: string, limit = 6) {
    this.ensureTables()
    return getDatabase()
      .prepare(`
        SELECT
          id, city_id, requested_at_utc, requested_at_local, target_local_date,
          today_high_temp_c, peak_temp_c, peak_time_local, api_key_slot, source, created_at
        FROM tomorrow_forecast_runs
        WHERE city_id = ?
          AND target_local_date = ?
        ORDER BY requested_at_utc DESC
        LIMIT ?
      `)
      .all(cityId, targetLocalDate, limit) as TomorrowForecastRunRow[]
  }

  getRunsByIds(runIds: number[]) {
    this.ensureTables()
    if (!runIds.length) return [] as TomorrowForecastRunRow[]
    const placeholders = runIds.map(() => '?').join(', ')
    return getDatabase()
      .prepare(`
        SELECT
          id, city_id, requested_at_utc, requested_at_local, target_local_date,
          today_high_temp_c, peak_temp_c, peak_time_local, api_key_slot, source, created_at
        FROM tomorrow_forecast_runs
        WHERE id IN (${placeholders})
      `)
      .all(...runIds) as TomorrowForecastRunRow[]
  }

  getPointsForRuns(runIds: number[]) {
    this.ensureTables()
    if (!runIds.length) return [] as TomorrowForecastPointRow[]

    const placeholders = runIds.map(() => '?').join(', ')
    return getDatabase()
      .prepare(`
        SELECT *
        FROM tomorrow_forecast_points
        WHERE run_id IN (${placeholders})
        ORDER BY run_id ASC, forecast_time_utc ASC
      `)
      .all(...runIds) as TomorrowForecastPointRow[]
  }

  getRawJson(runId: number) {
    this.ensureTables()
    return getDatabase()
      .prepare(`SELECT raw_json FROM tomorrow_forecast_runs WHERE id = ?`)
      .get(runId) as { raw_json: string | null } | undefined
  }

  insertRun(input: TomorrowForecastRunInput) {
    this.ensureTables()
    const db = getDatabase()
    const insert = db.transaction((run: TomorrowForecastRunInput) => {
      const result = db.prepare(`
        INSERT INTO tomorrow_forecast_runs (
          city_id, requested_at_utc, requested_at_local, target_local_date,
          today_high_temp_c, peak_temp_c, peak_time_local, api_key_slot, source, raw_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        run.city_id,
        run.requested_at_utc,
        run.requested_at_local,
        run.target_local_date,
        run.today_high_temp_c,
        run.peak_temp_c,
        run.peak_time_local,
        run.api_key_slot,
        run.source,
        run.raw_json,
      )

      const runId = Number(result.lastInsertRowid)
      const pointStmt = db.prepare(`
        INSERT INTO tomorrow_forecast_points (
          run_id, city_id, forecast_time_utc, forecast_time_local,
          forecast_local_date, temp_c, apparent_c
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)

      for (const point of run.points) {
        pointStmt.run(
          runId,
          point.city_id,
          point.forecast_time_utc,
          point.forecast_time_local,
          point.forecast_local_date,
          point.temp_c,
          point.apparent_c,
        )
      }

      return runId
    })

    return insert(input)
  }

  markTrackedSuccess(cityId: number, requestedAtUtc: string, nextRequestedAtUtc: string) {
    this.ensureTables()
    getDatabase()
      .prepare(`
        UPDATE tomorrow_tracked_cities
        SET
          last_requested_at_utc = ?,
          next_requested_at_utc = ?,
          last_error = NULL,
          updated_at = datetime('now')
        WHERE city_id = ?
      `)
      .run(requestedAtUtc, nextRequestedAtUtc, cityId)
  }

  markTrackedError(cityId: number, message: string, nextRequestedAtUtc: string) {
    this.ensureTables()
    getDatabase()
      .prepare(`
        UPDATE tomorrow_tracked_cities
        SET
          next_requested_at_utc = ?,
          last_error = ?,
          updated_at = datetime('now')
        WHERE city_id = ?
      `)
      .run(nextRequestedAtUtc, message, cityId)
  }
}

export const tomorrowForecastRepository = new TomorrowForecastRepository()
