import { cities as configuredCities } from '@/app/weatherlist/cities'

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
  wu_path: string | null
  latitude: number | null
  longitude: number | null
  grade: string | null
  trading_notes_log: string
  is_active: number
  sort_order: number
  created_at: string
  updated_at: string
  latest_trading_note: string | null
  latest_trading_note_at: string | null
}

export type WeatherCityTradingLogRow = {
  id: number
  city_id: number
  note: string
  source: string
  created_at: string
  updated_at: string
}

export type WeatherCityDailyRemarkRow = {
  id: number
  city_id: number | null
  city_key: string
  target_local_date: string
  remark: string
  source: string
  created_at: string
  updated_at: string
}

export type WeatherCityWithTradingLogs = WeatherCityRow & {
  trading_logs: WeatherCityTradingLogRow[]
}

let tablesInitialized = false

export class WeatherCityRepository {
  ensureTables() {
    if (tablesInitialized) return

    const db = getDatabase()
    db.exec(`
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
        wu_path TEXT,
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

      CREATE TABLE IF NOT EXISTS weather_city_trading_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_id INTEGER NOT NULL,
        note TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (city_id) REFERENCES weather_cities(id)
      );

      CREATE INDEX IF NOT EXISTS idx_weather_city_trading_logs_city_time
        ON weather_city_trading_logs(city_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS weather_city_daily_remarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_id INTEGER,
        city_key TEXT,
        target_local_date TEXT NOT NULL,
        remark TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(city_key, target_local_date),
        FOREIGN KEY (city_id) REFERENCES weather_cities(id)
      );
    `)

    const remarkColumns = db
      .prepare(`PRAGMA table_info(weather_city_daily_remarks)`)
      .all() as Array<{ name: string; notnull: number }>
    const cityIdColumn = remarkColumns.find((column) => column.name === 'city_id')
    const needsCityKeyColumn = !remarkColumns.some((column) => column.name === 'city_key')
    const needsNullableCityId = cityIdColumn?.notnull === 1

    if (needsCityKeyColumn || needsNullableCityId) {
      db.exec(`
        ALTER TABLE weather_city_daily_remarks RENAME TO weather_city_daily_remarks_legacy;

        CREATE TABLE weather_city_daily_remarks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          city_id INTEGER,
          city_key TEXT,
          target_local_date TEXT NOT NULL,
          remark TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL DEFAULT 'manual',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(city_key, target_local_date),
          FOREIGN KEY (city_id) REFERENCES weather_cities(id)
        );
      `)

      const legacyHasCityKey = !needsCityKeyColumn
      db.prepare(`
        INSERT OR REPLACE INTO weather_city_daily_remarks (
          id,
          city_id,
          city_key,
          target_local_date,
          remark,
          source,
          created_at,
          updated_at
        )
        SELECT
          legacy.id,
          legacy.city_id,
          UPPER(COALESCE(${legacyHasCityKey ? 'legacy.city_key' : 'NULL'}, city.airport_code)),
          legacy.target_local_date,
          legacy.remark,
          legacy.source,
          legacy.created_at,
          legacy.updated_at
        FROM weather_city_daily_remarks_legacy legacy
        LEFT JOIN weather_cities city
          ON city.id = legacy.city_id
        WHERE COALESCE(${legacyHasCityKey ? 'legacy.city_key' : 'NULL'}, city.airport_code) IS NOT NULL
      `).run()

      db.exec(`DROP TABLE weather_city_daily_remarks_legacy;`)
    }

    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_weather_city_daily_remarks_city_key_date
        ON weather_city_daily_remarks(city_key, target_local_date);

      CREATE INDEX IF NOT EXISTS idx_weather_city_daily_remarks_date
        ON weather_city_daily_remarks(target_local_date, city_key);
    `)

    db.prepare(`
      UPDATE weather_cities
      SET airport_name = ?,
          airport_code = ?,
          latitude = ?,
          longitude = ?,
          updated_at = datetime('now')
      WHERE name_en = 'Paris'
        AND airport_code = 'LFPG'
    `).run('Paris-Le Bourget Airport', 'LFPB', 48.9694, 2.4414)

    this.syncConfiguredCities()
    tablesInitialized = true
  }

  private syncConfiguredCities() {
    const db = getDatabase()
    const findByLegacyId = db.prepare(`
      SELECT
        name_en,
        name_cn,
        country,
        country_en,
        timezone,
        utc_offset,
        airport_name,
        airport_code,
        latitude,
        longitude
      FROM weather_cities
      WHERE legacy_id = ?
      LIMIT 1
    `)
    const update = db.prepare(`
      UPDATE weather_cities
      SET name_en = ?,
          name_cn = ?,
          country = ?,
          country_en = ?,
          timezone = ?,
          utc_offset = ?,
          airport_name = ?,
          airport_code = ?,
          latitude = ?,
          longitude = ?,
          updated_at = datetime('now')
      WHERE legacy_id = ?
    `)
    const insert = db.prepare(`
      INSERT INTO weather_cities (
        legacy_id,
        name_en,
        name_cn,
        country,
        country_en,
        timezone,
        utc_offset,
        airport_name,
        airport_code,
        latitude,
        longitude,
        sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    const sync = db.transaction(() => {
      let nextSortOrder = Number(
        (db.prepare(`SELECT COALESCE(MAX(sort_order), 0) AS value FROM weather_cities`).get() as { value: number }).value,
      )

      for (const city of configuredCities) {
        const configured = {
          name_en: city.nameEn,
          name_cn: city.nameCn,
          country: city.country,
          country_en: city.countryEn,
          timezone: city.timezone,
          utc_offset: city.utcOffset,
          airport_name: city.airportName ?? null,
          airport_code: city.airportCode?.toUpperCase() ?? null,
          latitude: city.latitude ?? null,
          longitude: city.longitude ?? null,
        }
        const values = [
          configured.name_en,
          configured.name_cn,
          configured.country,
          configured.country_en,
          configured.timezone,
          configured.utc_offset,
          configured.airport_name,
          configured.airport_code,
          configured.latitude,
          configured.longitude,
        ] as const
        const existing = findByLegacyId.get(city.id) as typeof configured | undefined

        if (existing) {
          const changed = Object.entries(configured).some(
            ([key, value]) => existing[key as keyof typeof configured] !== value,
          )
          if (changed) update.run(...values, city.id)
          continue
        }

        nextSortOrder += 1
        insert.run(city.id, ...values, nextSortOrder)
      }
    })

    sync()
  }

  private findActiveCityByLegacyId(legacyId: number) {
    return getDatabase()
      .prepare(`
        SELECT *
        FROM weather_cities
        WHERE legacy_id = ?
          AND is_active = 1
        LIMIT 1
      `)
      .get(legacyId) as WeatherCityRow | undefined
  }

  listActive() {
    this.ensureTables()
    const db = getDatabase()
    const cities = db
      .prepare(
        `SELECT
           weather_cities.*,
           latest_log.note AS latest_trading_note,
           latest_log.created_at AS latest_trading_note_at
         FROM weather_cities
         LEFT JOIN weather_city_trading_logs latest_log
           ON latest_log.id = (
             SELECT id
             FROM weather_city_trading_logs
             WHERE city_id = weather_cities.id
             ORDER BY created_at DESC, id DESC
             LIMIT 1
           )
         WHERE weather_cities.is_active = 1
         ORDER BY weather_cities.sort_order ASC, weather_cities.id ASC`,
      )
      .all() as WeatherCityRow[]

    if (!cities.length) return [] as WeatherCityWithTradingLogs[]

    const placeholders = cities.map(() => '?').join(', ')
    const logs = db
      .prepare(`
        SELECT *
        FROM weather_city_trading_logs
        WHERE city_id IN (${placeholders})
        ORDER BY created_at DESC, id DESC
      `)
      .all(...cities.map((city) => city.id)) as WeatherCityTradingLogRow[]

    const logsByCity = new Map<number, WeatherCityTradingLogRow[]>()
    for (const log of logs) {
      const existing = logsByCity.get(log.city_id) ?? []
      existing.push(log)
      logsByCity.set(log.city_id, existing)
    }

    return cities.map((city) => ({
      ...city,
      trading_logs: logsByCity.get(city.id) ?? [],
    }))
  }

  appendTradingNote(legacyId: number, note: string) {
    this.ensureTables()
    const db = getDatabase()
    const city = this.findActiveCityByLegacyId(legacyId)

    if (!city) return undefined

    const result = db.prepare(`
      INSERT INTO weather_city_trading_logs (city_id, note, source)
      VALUES (?, ?, 'manual')
    `).run(city.id, note)

    return db
      .prepare(`
        SELECT *
        FROM weather_city_trading_logs
        WHERE id = ?
      `)
      .get(Number(result.lastInsertRowid)) as WeatherCityTradingLogRow
  }

  updateTradingNote(legacyId: number, logId: number, note: string) {
    this.ensureTables()
    const db = getDatabase()
    const result = db.prepare(`
      UPDATE weather_city_trading_logs
      SET note = ?,
          updated_at = datetime('now')
      WHERE id = ?
        AND city_id = (
          SELECT id
          FROM weather_cities
          WHERE legacy_id = ?
            AND is_active = 1
          LIMIT 1
        )
    `).run(note, logId, legacyId)

    if (!result.changes) return undefined

    return db
      .prepare(`
        SELECT *
        FROM weather_city_trading_logs
        WHERE id = ?
      `)
      .get(logId) as WeatherCityTradingLogRow
  }

  deleteTradingNote(legacyId: number, logId: number) {
    this.ensureTables()
    const result = getDatabase().prepare(`
      DELETE FROM weather_city_trading_logs
      WHERE id = ?
        AND city_id = (
          SELECT id
          FROM weather_cities
          WHERE legacy_id = ?
            AND is_active = 1
          LIMIT 1
        )
    `).run(logId, legacyId)

    return result.changes > 0
  }

  getDailyRemarkByCityKey(cityKey: string, targetLocalDate: string) {
    this.ensureTables()
    const normalizedCityKey = cityKey.trim().toUpperCase()
    if (!normalizedCityKey) return undefined

    return getDatabase()
      .prepare(`
        SELECT *
        FROM weather_city_daily_remarks
        WHERE city_key = ?
          AND target_local_date = ?
        LIMIT 1
      `)
      .get(normalizedCityKey, targetLocalDate) as WeatherCityDailyRemarkRow | undefined
  }

  upsertDailyRemarkByCityKey(cityKey: string, targetLocalDate: string, remark: string) {
    this.ensureTables()
    const normalizedCityKey = cityKey.trim().toUpperCase()
    if (!normalizedCityKey) return undefined

    const db = getDatabase()
    db.prepare(`
      INSERT INTO weather_city_daily_remarks (city_key, target_local_date, remark, source)
      VALUES (?, ?, ?, 'manual')
      ON CONFLICT(city_key, target_local_date) DO UPDATE SET
        remark = excluded.remark,
        source = excluded.source,
        updated_at = datetime('now')
    `).run(normalizedCityKey, targetLocalDate, remark)

    return db
      .prepare(`
        SELECT *
        FROM weather_city_daily_remarks
        WHERE city_key = ?
          AND target_local_date = ?
        LIMIT 1
      `)
      .get(normalizedCityKey, targetLocalDate) as WeatherCityDailyRemarkRow
  }
}

export const weatherCityRepository = new WeatherCityRepository()
