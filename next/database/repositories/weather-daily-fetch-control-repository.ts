import getDatabase from '../db'

export type WeatherDailyFetchControlRow = {
  id: number
  city_id: number
  target_date: string
  should_fetch: number
  reason: string | null
  updated_at: string
}

let tablesInitialized = false

export class WeatherDailyFetchControlRepository {
  ensureTables() {
    if (tablesInitialized) return
    tablesInitialized = true

    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS weather_daily_fetch_control (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_id INTEGER NOT NULL,
        target_date TEXT NOT NULL,
        should_fetch INTEGER NOT NULL DEFAULT 1,
        reason TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(city_id, target_date)
      );
    `)
  }

  getByCityAndDate(cityId: number, targetDate: string) {
    this.ensureTables()
    return getDatabase()
      .prepare(`
        SELECT *
        FROM weather_daily_fetch_control
        WHERE city_id = ?
          AND target_date = ?
        LIMIT 1
      `)
      .get(cityId, targetDate) as WeatherDailyFetchControlRow | undefined
  }

  listByDate(targetDate: string) {
    this.ensureTables()
    return getDatabase()
      .prepare(`
        SELECT *
        FROM weather_daily_fetch_control
        WHERE target_date = ?
      `)
      .all(targetDate) as WeatherDailyFetchControlRow[]
  }

  upsert(input: { city_id: number; target_date: string; should_fetch: boolean; reason?: string | null }) {
    this.ensureTables()
    getDatabase()
      .prepare(`
        INSERT INTO weather_daily_fetch_control (
          city_id,
          target_date,
          should_fetch,
          reason,
          updated_at
        )
        VALUES (?, ?, ?, ?, datetime('now'))
        ON CONFLICT(city_id, target_date) DO UPDATE SET
          should_fetch = excluded.should_fetch,
          reason = excluded.reason,
          updated_at = excluded.updated_at
      `)
      .run(input.city_id, input.target_date, input.should_fetch ? 1 : 0, input.reason ?? null)
  }
}

export const weatherDailyFetchControlRepository = new WeatherDailyFetchControlRepository()
