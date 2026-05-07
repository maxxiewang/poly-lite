import getDatabase from '../db'

export type WeatherCityRow = {
  id: number
  legacy_id: number | null
  name_en: string
  name_cn: string
  country: string
  country_en: string
  timezone: string
  utc_offset: string | null
  airport_name: string | null
  airport_code: string | null
  latitude: number | null
  longitude: number | null
  grade: string | null
  trading_notes_log: string
  is_active: number
  sort_order: number
  created_at: string
  updated_at: string
}

let tablesInitialized = false

export class WeatherCityRepository {
  ensureTables() {
    if (tablesInitialized) return
    tablesInitialized = true

    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS weather_cities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        legacy_id INTEGER UNIQUE,
        name_en TEXT NOT NULL,
        name_cn TEXT NOT NULL,
        country TEXT NOT NULL,
        country_en TEXT NOT NULL,
        timezone TEXT NOT NULL,
        utc_offset TEXT,
        airport_name TEXT,
        airport_code TEXT,
        latitude REAL,
        longitude REAL,
        grade TEXT,
        trading_notes_log TEXT NOT NULL DEFAULT '',
        is_active INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_weather_cities_active_sort
        ON weather_cities(is_active, sort_order, id);

      CREATE INDEX IF NOT EXISTS idx_weather_cities_airport_code
        ON weather_cities(airport_code);
    `)
  }

  listActive() {
    this.ensureTables()
    return getDatabase()
      .prepare(
        `SELECT *
         FROM weather_cities
         WHERE is_active = 1
         ORDER BY sort_order ASC, id ASC`,
      )
      .all() as WeatherCityRow[]
  }

  appendTradingNote(legacyId: number, noteEntry: string) {
    this.ensureTables()
    const db = getDatabase()
    db.prepare(`
      UPDATE weather_cities
      SET trading_notes_log =
            CASE
              WHEN trading_notes_log IS NULL OR trading_notes_log = '' THEN ?
              ELSE trading_notes_log || char(10) || char(10) || ?
            END,
          updated_at = datetime('now')
      WHERE legacy_id = ?
        AND is_active = 1
    `).run(noteEntry, noteEntry, legacyId)

    return db
      .prepare(`
        SELECT *
        FROM weather_cities
        WHERE legacy_id = ?
          AND is_active = 1
        LIMIT 1
      `)
      .get(legacyId) as WeatherCityRow | undefined
  }
}

export const weatherCityRepository = new WeatherCityRepository()
