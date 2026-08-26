import getDatabase from '../db'

export type AviationTafSnapshotInput = {
  cityId: number
  cityName: string
  airportCode: string
  reportType: 'normal' | 'amd' | 'cor' | 'cnl'
  issueTimeUtc: string | null
  validFromUtc: string | null
  validToUtc: string | null
  forecastHighC: number | null
  forecastHighAtUtc: string | null
  contentHash: string
  rawTaf: string
  collectedAtUtc: string
}

export type AviationTafSnapshotRow = {
  id: number
  city_id: number
  city_name: string
  airport_code: string
  report_type: 'normal' | 'amd' | 'cor' | 'cnl'
  issue_time_utc: string | null
  valid_from_utc: string | null
  valid_to_utc: string | null
  forecast_high_c: number | null
  forecast_high_at_utc: string | null
  content_hash: string
  raw_taf: string
  collected_at_utc: string
  created_at: string
}

let tablesInitialized = false

export class AviationTafForecastRepository {
  ensureTables() {
    if (tablesInitialized) return
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS aviation_taf_forecast_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_id INTEGER NOT NULL,
        city_name TEXT NOT NULL,
        airport_code TEXT NOT NULL,
        report_type TEXT NOT NULL,
        issue_time_utc TEXT,
        valid_from_utc TEXT,
        valid_to_utc TEXT,
        forecast_high_c REAL,
        forecast_high_at_utc TEXT,
        content_hash TEXT NOT NULL,
        raw_taf TEXT NOT NULL,
        collected_at_utc TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_aviation_taf_forecast_city_time
        ON aviation_taf_forecast_snapshots(city_id, collected_at_utc DESC);
      CREATE INDEX IF NOT EXISTS idx_aviation_taf_forecast_airport_issue
        ON aviation_taf_forecast_snapshots(airport_code, issue_time_utc DESC);
    `)
    tablesInitialized = true
  }

  getLatestForCity(cityId: number) {
    this.ensureTables()
    return getDatabase().prepare(`
      SELECT * FROM aviation_taf_forecast_snapshots
      WHERE city_id = ?
      ORDER BY collected_at_utc DESC, id DESC
      LIMIT 1
    `).get(cityId) as AviationTafSnapshotRow | undefined
  }

  getLatestForCities(cityIds: number[]) {
    this.ensureTables()
    const uniqueCityIds = Array.from(new Set(cityIds.filter(Number.isInteger)))
    if (!uniqueCityIds.length) return [] as AviationTafSnapshotRow[]
    const placeholders = uniqueCityIds.map(() => '?').join(', ')
    return getDatabase().prepare(`
      SELECT snapshot.*
      FROM aviation_taf_forecast_snapshots snapshot
      INNER JOIN (
        SELECT city_id, MAX(id) AS latest_id
        FROM aviation_taf_forecast_snapshots
        WHERE city_id IN (${placeholders})
        GROUP BY city_id
      ) latest ON latest.latest_id = snapshot.id
    `).all(...uniqueCityIds) as AviationTafSnapshotRow[]
  }

  getRecentForCity(cityId: number, limit = 200) {
    this.ensureTables()
    return getDatabase().prepare(`
      SELECT * FROM aviation_taf_forecast_snapshots
      WHERE city_id = ?
      ORDER BY issue_time_utc DESC, collected_at_utc DESC, id DESC
      LIMIT ?
    `).all(cityId, limit) as AviationTafSnapshotRow[]
  }

  getRecentForCities(cityIds: number[], limitPerCity = 24) {
    this.ensureTables()
    const uniqueCityIds = Array.from(new Set(cityIds.filter(Number.isInteger)))
    if (!uniqueCityIds.length) return [] as AviationTafSnapshotRow[]
    const placeholders = uniqueCityIds.map(() => '?').join(', ')
    return getDatabase().prepare(`
      SELECT *
      FROM (
        SELECT
          snapshot.*,
          ROW_NUMBER() OVER (
            PARTITION BY snapshot.city_id
            ORDER BY snapshot.issue_time_utc DESC, snapshot.collected_at_utc DESC, snapshot.id DESC
          ) AS row_rank
        FROM aviation_taf_forecast_snapshots snapshot
        WHERE snapshot.city_id IN (${placeholders})
      ) ranked
      WHERE row_rank <= ?
      ORDER BY city_id ASC, row_rank ASC
    `).all(...uniqueCityIds, limitPerCity) as AviationTafSnapshotRow[]
  }

  insertSnapshot(input: AviationTafSnapshotInput) {
    this.ensureTables()
    const previous = this.getLatestForCity(input.cityId)
    if (previous && previous.content_hash === input.contentHash) {
      return { id: previous.id, inserted: false }
    }

    const result = getDatabase().prepare(`
      INSERT INTO aviation_taf_forecast_snapshots (
        city_id, city_name, airport_code, report_type, issue_time_utc,
        valid_from_utc, valid_to_utc, forecast_high_c, forecast_high_at_utc,
        content_hash, raw_taf, collected_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.cityId, input.cityName, input.airportCode, input.reportType, input.issueTimeUtc,
      input.validFromUtc, input.validToUtc, input.forecastHighC, input.forecastHighAtUtc,
      input.contentHash, input.rawTaf, input.collectedAtUtc,
    )
    return { id: Number(result.lastInsertRowid), inserted: true }
  }
}

export const aviationTafForecastRepository = new AviationTafForecastRepository()
