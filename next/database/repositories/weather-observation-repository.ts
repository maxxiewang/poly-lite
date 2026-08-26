import getDatabase from '../db'

export interface WeatherCityConfigInput {
  city_key: string
  city_name: string
  country_code?: string | null
  timezone: string
  anchor_station_id?: string | null
  anchor_station_name?: string | null
  geovis_area_code?: string | null
  geovis_label?: string | null
  geovis_lon?: number | null
  geovis_lat?: number | null
}

export interface WeatherObservationInput {
  city_key: string
  station_group: string
  source: string
  source_station_id?: string | null
  source_station_name?: string | null
  geovis_area_code?: string | null
  geovis_location_key?: string | null
  geovis_location_type?: string | null
  timezone: string
  source_time_raw?: string | null
  observed_at_utc: string
  observed_at_local: string
  temp_c?: number | null
  dewpoint_c?: number | null
  spread_c?: number | null
  real_temp_c?: number | null
  rh_pct?: number | null
  wind_dir_deg?: number | null
  wind_speed_mps?: number | null
  wind_gust_mps?: number | null
  cloud_cover_pct?: number | null
  cloud_code?: number | null
  radiation_wm2?: number | null
  precip_1h_mm?: number | null
  precip_3h_mm?: number | null
  precip_6h_mm?: number | null
  precip_12h_mm?: number | null
  precip_24h_mm?: number | null
  visibility_m?: number | null
  pressure_hpa?: number | null
  pressure_3h_change_hpa?: number | null
  pressure_24h_change_hpa?: number | null
  temp_1h_max_c?: number | null
  temp_1h_max_time_local?: string | null
  temp_24h_change_c?: number | null
  uv_level?: number | null
  weather_code?: string | null
  weather_text?: string | null
  payload_json?: string | null
}

let tablesInitialized = false

function getLocalDateKey(observedAtLocal: string) {
  return observedAtLocal.slice(0, 10).replace(/-/g, '')
}

function getLocalHour(observedAtLocal: string) {
  const hour = Number(observedAtLocal.slice(11, 13))
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null
}

export class WeatherObservationRepository {
  ensureTables() {
    if (tablesInitialized) return
    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS weather_city_configs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_key TEXT NOT NULL,
        city_name TEXT NOT NULL,
        country_code TEXT,
        timezone TEXT NOT NULL,
        anchor_station_id TEXT,
        anchor_station_name TEXT,
        geovis_area_code TEXT,
        geovis_label TEXT,
        geovis_lon REAL,
        geovis_lat REAL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(city_key, anchor_station_id, geovis_area_code)
      );

      CREATE INDEX IF NOT EXISTS idx_weather_city_configs_city_key
        ON weather_city_configs(city_key);

      CREATE INDEX IF NOT EXISTS idx_weather_city_configs_active
        ON weather_city_configs(is_active, city_key);

      CREATE TABLE IF NOT EXISTS weather_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_key TEXT NOT NULL,
        station_group TEXT NOT NULL,
        source TEXT NOT NULL,
        source_station_id TEXT,
        source_station_name TEXT,
        geovis_area_code TEXT,
        geovis_location_key TEXT,
        geovis_location_type TEXT,
        timezone TEXT NOT NULL,
        source_time_raw TEXT,
        observed_at_utc TEXT NOT NULL,
        observed_at_local TEXT NOT NULL,
        observed_local_date_key TEXT,
        observed_local_hour INTEGER,
        temp_c REAL,
        dewpoint_c REAL,
        spread_c REAL,
        real_temp_c REAL,
        rh_pct REAL,
        wind_dir_deg REAL,
        wind_speed_mps REAL,
        wind_gust_mps REAL,
        cloud_cover_pct REAL,
        cloud_code INTEGER,
        radiation_wm2 REAL,
        precip_1h_mm REAL,
        precip_3h_mm REAL,
        precip_6h_mm REAL,
        precip_12h_mm REAL,
        precip_24h_mm REAL,
        visibility_m REAL,
        pressure_hpa REAL,
        pressure_3h_change_hpa REAL,
        pressure_24h_change_hpa REAL,
        temp_1h_max_c REAL,
        temp_1h_max_time_local TEXT,
        temp_24h_change_c REAL,
        uv_level REAL,
        weather_code TEXT,
        weather_text TEXT,
        payload_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_weather_observations_city_time
        ON weather_observations(city_key, observed_at_utc DESC);

      CREATE INDEX IF NOT EXISTS idx_weather_observations_city_group_time
        ON weather_observations(city_key, station_group, observed_at_utc DESC);

      CREATE INDEX IF NOT EXISTS idx_weather_observations_source_time
        ON weather_observations(source, observed_at_utc DESC);

      CREATE INDEX IF NOT EXISTS idx_weather_observations_area_time
        ON weather_observations(geovis_area_code, observed_at_utc DESC);
    `)

    const columns = db.prepare(`PRAGMA table_info(weather_observations)`).all() as Array<{ name: string }>
    const existing = new Set(columns.map((column) => column.name))
    const requiredColumns: Array<[string, string]> = [
      ['station_group', `TEXT NOT NULL DEFAULT 'primary'`],
      ['source_station_id', 'TEXT'],
      ['source_station_name', 'TEXT'],
      ['geovis_area_code', 'TEXT'],
      ['geovis_location_key', 'TEXT'],
      ['geovis_location_type', 'TEXT'],
      ['timezone', `TEXT NOT NULL DEFAULT 'UTC'`],
      ['source_time_raw', 'TEXT'],
      ['observed_at_utc', `TEXT NOT NULL DEFAULT ''`],
      ['observed_at_local', `TEXT NOT NULL DEFAULT ''`],
      ['observed_local_date_key', 'TEXT'],
      ['observed_local_hour', 'INTEGER'],
      ['dewpoint_c', 'REAL'],
      ['spread_c', 'REAL'],
      ['real_temp_c', 'REAL'],
      ['wind_dir_deg', 'REAL'],
      ['wind_speed_mps', 'REAL'],
      ['wind_gust_mps', 'REAL'],
      ['cloud_cover_pct', 'REAL'],
      ['cloud_code', 'INTEGER'],
      ['radiation_wm2', 'REAL'],
      ['precip_1h_mm', 'REAL'],
      ['precip_3h_mm', 'REAL'],
      ['precip_6h_mm', 'REAL'],
      ['precip_12h_mm', 'REAL'],
      ['precip_24h_mm', 'REAL'],
      ['visibility_m', 'REAL'],
      ['pressure_3h_change_hpa', 'REAL'],
      ['pressure_24h_change_hpa', 'REAL'],
      ['temp_1h_max_c', 'REAL'],
      ['temp_1h_max_time_local', 'TEXT'],
      ['temp_24h_change_c', 'REAL'],
      ['uv_level', 'REAL'],
    ]

    for (const [name, definition] of requiredColumns) {
      if (!existing.has(name)) {
        db.exec(`ALTER TABLE weather_observations ADD COLUMN ${name} ${definition}`)
      }
    }

    db.exec(`
      UPDATE weather_observations
      SET
        observed_local_date_key = replace(substr(observed_at_local, 1, 10), '-', ''),
        observed_local_hour = CAST(substr(observed_at_local, 12, 2) AS INTEGER)
      WHERE (observed_local_date_key IS NULL OR observed_local_hour IS NULL)
        AND observed_at_local IS NOT NULL
        AND length(observed_at_local) >= 13;

      CREATE INDEX IF NOT EXISTS idx_weather_observations_city_source_local_date
        ON weather_observations(city_key, source, observed_local_date_key, observed_at_local DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_weather_observations_city_local_date
        ON weather_observations(city_key, observed_local_date_key, observed_at_local DESC, id DESC);
    `)
    tablesInitialized = true
  }

  upsertCityConfig(input: WeatherCityConfigInput) {
    this.ensureTables()
    const db = getDatabase()
    db.prepare(`
      INSERT INTO weather_city_configs (
        city_key, city_name, country_code, timezone,
        anchor_station_id, anchor_station_name,
        geovis_area_code, geovis_label, geovis_lon, geovis_lat,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(city_key, anchor_station_id, geovis_area_code) DO UPDATE SET
        city_name = excluded.city_name,
        country_code = excluded.country_code,
        timezone = excluded.timezone,
        anchor_station_name = excluded.anchor_station_name,
        geovis_label = excluded.geovis_label,
        geovis_lon = excluded.geovis_lon,
        geovis_lat = excluded.geovis_lat,
        updated_at = excluded.updated_at
    `).run(
      input.city_key,
      input.city_name,
      input.country_code ?? null,
      input.timezone,
      input.anchor_station_id ?? null,
      input.anchor_station_name ?? null,
      input.geovis_area_code ?? null,
      input.geovis_label ?? null,
      input.geovis_lon ?? null,
      input.geovis_lat ?? null
    )
  }

  insertObservation(input: WeatherObservationInput) {
    this.ensureTables()
    const db = getDatabase()
    const observedLocalDateKey = getLocalDateKey(input.observed_at_local)
    const observedLocalHour = getLocalHour(input.observed_at_local)
    db.prepare(`
      INSERT INTO weather_observations (
        city_key, station_group, source, source_station_id, source_station_name,
        geovis_area_code, geovis_location_key, geovis_location_type,
        timezone, source_time_raw, observed_at_utc, observed_at_local,
        observed_local_date_key, observed_local_hour,
        temp_c, dewpoint_c, spread_c, real_temp_c, rh_pct,
        wind_dir_deg, wind_speed_mps, wind_gust_mps,
        cloud_cover_pct, cloud_code, radiation_wm2,
        precip_1h_mm, precip_3h_mm, precip_6h_mm, precip_12h_mm, precip_24h_mm,
        visibility_m, pressure_hpa, pressure_3h_change_hpa, pressure_24h_change_hpa,
        temp_1h_max_c, temp_1h_max_time_local, temp_24h_change_c,
        uv_level, weather_code, weather_text, payload_json
      )
      SELECT
        ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1
        FROM weather_observations
        WHERE city_key = ?
          AND source = ?
          AND IFNULL(source_station_id, '') = IFNULL(?, '')
          AND IFNULL(geovis_location_key, '') = IFNULL(?, '')
          AND observed_at_utc = ?
      )
    `).run(
      input.city_key,
      input.station_group,
      input.source,
      input.source_station_id ?? null,
      input.source_station_name ?? null,
      input.geovis_area_code ?? null,
      input.geovis_location_key ?? null,
      input.geovis_location_type ?? null,
      input.timezone,
      input.source_time_raw ?? null,
      input.observed_at_utc,
      input.observed_at_local,
      observedLocalDateKey,
      observedLocalHour,
      input.temp_c ?? null,
      input.dewpoint_c ?? null,
      input.spread_c ?? null,
      input.real_temp_c ?? null,
      input.rh_pct ?? null,
      input.wind_dir_deg ?? null,
      input.wind_speed_mps ?? null,
      input.wind_gust_mps ?? null,
      input.cloud_cover_pct ?? null,
      input.cloud_code ?? null,
      input.radiation_wm2 ?? null,
      input.precip_1h_mm ?? null,
      input.precip_3h_mm ?? null,
      input.precip_6h_mm ?? null,
      input.precip_12h_mm ?? null,
      input.precip_24h_mm ?? null,
      input.visibility_m ?? null,
      input.pressure_hpa ?? null,
      input.pressure_3h_change_hpa ?? null,
      input.pressure_24h_change_hpa ?? null,
      input.temp_1h_max_c ?? null,
      input.temp_1h_max_time_local ?? null,
      input.temp_24h_change_c ?? null,
      input.uv_level ?? null,
      input.weather_code ?? null,
      input.weather_text ?? null,
      input.payload_json ?? null,
      input.city_key,
      input.source,
      input.source_station_id ?? null,
      input.geovis_location_key ?? null,
      input.observed_at_utc
    )
  }

  getLatestObservations(cityKey: string, limit = 20) {
    this.ensureTables()
    const db = getDatabase()
    return db
      .prepare(
        `SELECT * FROM weather_observations WHERE city_key = ? ORDER BY observed_at_utc DESC LIMIT ?`
      )
      .all(cityKey, limit)
  }

  getObservationsBySourceStation(cityKey: string, source: string, sourceStationId: string, limit = 20) {
    this.ensureTables()
    const db = getDatabase()
    return db
      .prepare(
        `SELECT *
         FROM weather_observations
         WHERE city_key = ?
           AND source = ?
           AND source_station_id = ?
         ORDER BY observed_at_utc DESC
         LIMIT ?`
      )
      .all(cityKey, source, sourceStationId, limit)
  }

  getObservationsByLocationKey(cityKey: string, locationKey: string, limit = 20) {
    this.ensureTables()
    const db = getDatabase()
    return db
      .prepare(
        `SELECT *
         FROM weather_observations
         WHERE city_key = ?
           AND geovis_location_key = ?
         ORDER BY observed_at_utc DESC
         LIMIT ?`
      )
      .all(cityKey, locationKey, limit)
  }

  getObservationsBySourceStationForLocalDate(
    cityKey: string,
    source: string,
    sourceStationId: string,
    localDate: string
  ) {
    this.ensureTables()
    const db = getDatabase()
    return db
      .prepare(
        `SELECT *
         FROM weather_observations
         WHERE city_key = ?
           AND source = ?
           AND source_station_id = ?
           AND observed_local_date_key = ?
         ORDER BY observed_at_utc ASC`
      )
      .all(cityKey, source, sourceStationId, localDate.replace(/-/g, ''))
  }
}

export const weatherObservationRepository = new WeatherObservationRepository()
