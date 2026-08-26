import getDatabase from '../db'

export type WeatherComForecastSnapshotInput = {
  cityId: number
  cityName: string
  airportCode: string
  geocode: string
  targetLocalDate: string
  forecastHighF: number | null
  forecastLowF: number | null
  calendarDayHighF: number | null
  calendarDayLowF: number | null
  forecastValidTimeLocal: string | null
  forecastValidTimeUtc: number | null
  forecastExpirationTimeUtc: number | null
  forecastContentHash: string
  rawForecastJson: string
  observationTemperatureF: number | null
  observationValidTimeLocal: string | null
  observationValidTimeUtc: number | null
  observationExpirationTimeUtc: number | null
  rawObservationJson: string | null
  collectedAtUtc: string
}

export type WeatherComForecastSnapshotRow = {
  id: number
  city_id: number
  city_name: string
  airport_code: string
  geocode: string
  target_local_date: string
  forecast_high_f: number | null
  forecast_low_f: number | null
  calendar_day_high_f: number | null
  calendar_day_low_f: number | null
  forecast_valid_time_local: string | null
  forecast_valid_time_utc: number | null
  forecast_expiration_time_utc: number | null
  forecast_content_hash: string
  forecast_changed: number
  changed_fields_json: string
  observation_temperature_f: number | null
  observation_valid_time_local: string | null
  observation_valid_time_utc: number | null
  observation_expiration_time_utc: number | null
  raw_forecast_json: string | null
  raw_observation_json: string | null
  collected_at_utc: string
  created_at: string
}

let tablesInitialized = false

export class WeatherComForecastRepository {
  ensureTables() {
    if (tablesInitialized) return

    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS weather_com_forecast_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_id INTEGER NOT NULL,
        city_name TEXT NOT NULL,
        airport_code TEXT NOT NULL,
        geocode TEXT NOT NULL,
        target_local_date TEXT NOT NULL,
        forecast_high_f REAL,
        forecast_low_f REAL,
        calendar_day_high_f REAL,
        calendar_day_low_f REAL,
        forecast_valid_time_local TEXT,
        forecast_valid_time_utc INTEGER,
        forecast_expiration_time_utc INTEGER,
        forecast_content_hash TEXT NOT NULL,
        forecast_changed INTEGER NOT NULL DEFAULT 0,
        changed_fields_json TEXT NOT NULL DEFAULT '[]',
        raw_forecast_json TEXT,
        observation_temperature_f REAL,
        observation_valid_time_local TEXT,
        observation_valid_time_utc INTEGER,
        observation_expiration_time_utc INTEGER,
        raw_observation_json TEXT,
        collected_at_utc TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_weather_com_forecast_city_date_time
        ON weather_com_forecast_snapshots(city_id, target_local_date, collected_at_utc DESC);

      CREATE INDEX IF NOT EXISTS idx_weather_com_forecast_collected
        ON weather_com_forecast_snapshots(collected_at_utc DESC);
    `)
    tablesInitialized = true
  }

  getLatest(cityId: number, targetLocalDate: string) {
    this.ensureTables()
    return getDatabase()
      .prepare(`
        SELECT *
        FROM weather_com_forecast_snapshots
        WHERE city_id = ? AND target_local_date = ?
        ORDER BY collected_at_utc DESC, id DESC
        LIMIT 1
      `)
      .get(cityId, targetLocalDate) as WeatherComForecastSnapshotRow | undefined
  }

  getLatestForCity(cityId: number) {
    this.ensureTables()
    return getDatabase()
      .prepare(`
        SELECT *
        FROM weather_com_forecast_snapshots
        WHERE city_id = ?
        ORDER BY collected_at_utc DESC, id DESC
        LIMIT 1
      `)
      .get(cityId) as WeatherComForecastSnapshotRow | undefined
  }

  getLatestForCities(cityIds: number[]) {
    this.ensureTables()
    const uniqueCityIds = Array.from(new Set(cityIds.filter(Number.isInteger)))
    if (!uniqueCityIds.length) return [] as WeatherComForecastSnapshotRow[]
    const placeholders = uniqueCityIds.map(() => '?').join(', ')
    return getDatabase().prepare(`
      SELECT snapshot.*
      FROM weather_com_forecast_snapshots snapshot
      INNER JOIN (
        SELECT city_id, MAX(id) AS latest_id
        FROM weather_com_forecast_snapshots
        WHERE city_id IN (${placeholders})
        GROUP BY city_id
      ) latest ON latest.latest_id = snapshot.id
    `).all(...uniqueCityIds) as WeatherComForecastSnapshotRow[]
  }

  getHistoryForCityDate(cityId: number, targetLocalDate: string) {
    this.ensureTables()
    return getDatabase()
      .prepare(`
        SELECT *
        FROM weather_com_forecast_snapshots
        WHERE city_id = ? AND target_local_date = ?
        ORDER BY collected_at_utc ASC, id ASC
      `)
      .all(cityId, targetLocalDate) as WeatherComForecastSnapshotRow[]
  }

  insertSnapshot(input: WeatherComForecastSnapshotInput) {
    this.ensureTables()
    const previous = this.getLatest(input.cityId, input.targetLocalDate)
    // The worker still fetches every five minutes, but only a change to the
    // forecast payload creates a new historical snapshot.  Observation time
    // advancing alone is expected and must not create a duplicate forecast row.
    if (previous && previous.forecast_content_hash === input.forecastContentHash) {
      return {
        id: previous.id,
        inserted: false,
        forecastChanged: false,
        changedFields: [],
      }
    }

    const changedFields = previous ? getChangedFields(previous, input) : []
    const forecastChanged = previous ? 1 : 0

    const result = getDatabase()
      .prepare(`
        INSERT INTO weather_com_forecast_snapshots (
          city_id, city_name, airport_code, geocode, target_local_date,
          forecast_high_f, forecast_low_f, calendar_day_high_f, calendar_day_low_f,
          forecast_valid_time_local, forecast_valid_time_utc, forecast_expiration_time_utc,
          forecast_content_hash, forecast_changed, changed_fields_json, raw_forecast_json,
          observation_temperature_f, observation_valid_time_local, observation_valid_time_utc,
          observation_expiration_time_utc, raw_observation_json, collected_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.cityId,
        input.cityName,
        input.airportCode,
        input.geocode,
        input.targetLocalDate,
        input.forecastHighF,
        input.forecastLowF,
        input.calendarDayHighF,
        input.calendarDayLowF,
        input.forecastValidTimeLocal,
        input.forecastValidTimeUtc,
        input.forecastExpirationTimeUtc,
        input.forecastContentHash,
        forecastChanged,
        JSON.stringify(changedFields),
        input.rawForecastJson,
        input.observationTemperatureF,
        input.observationValidTimeLocal,
        input.observationValidTimeUtc,
        input.observationExpirationTimeUtc,
        input.rawObservationJson,
        input.collectedAtUtc,
      )

    return {
      id: Number(result.lastInsertRowid),
      inserted: true,
      forecastChanged: Boolean(forecastChanged),
      changedFields,
    }
  }
}

function getChangedFields(previous: WeatherComForecastSnapshotRow, input: WeatherComForecastSnapshotInput) {
  const fields: Array<keyof Pick<
    WeatherComForecastSnapshotInput,
    'forecastHighF' | 'forecastLowF' | 'calendarDayHighF' | 'calendarDayLowF' | 'forecastContentHash'
  >> = [
    'forecastHighF',
    'forecastLowF',
    'calendarDayHighF',
    'calendarDayLowF',
    'forecastContentHash',
  ]

  const previousValues: Record<(typeof fields)[number], number | string | null> = {
    forecastHighF: previous.forecast_high_f,
    forecastLowF: previous.forecast_low_f,
    calendarDayHighF: previous.calendar_day_high_f,
    calendarDayLowF: previous.calendar_day_low_f,
    forecastContentHash: previous.forecast_content_hash,
  }

  return fields.filter((field) => previousValues[field] !== input[field])
}

export const weatherComForecastRepository = new WeatherComForecastRepository()
