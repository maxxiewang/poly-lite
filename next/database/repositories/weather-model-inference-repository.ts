import getDatabase, { checkpoint } from '../db'

export type WeatherModelTriggerType =
  | 'METAR_NEW'
  | 'SPECI_NEW'
  | 'METAR_COR'
  | 'SPECI_COR'
  | 'METAR_HISTORY_REPAIRED'
  | 'TAF_NEW'
  | 'TAF_AMD'
  | 'TAF_COR'
  | 'TAF_CNL'
  | 'MANUAL'

export type WeatherModelInferenceStatus = 'pending' | 'succeeded' | 'failed' | 'skipped'

export type WeatherModelMetarInput = {
  stationIcao: string
  reportType: 'METAR' | 'SPECI' | 'UNKNOWN'
  isCorrection: boolean
  observedAtUtc: string
  receivedAtUtc: string | null
  identityKey: string
  contentHash: string
  rawMetar: string
  temperatureC: number
}

export type WeatherModelMetarRow = {
  id: number
  station_icao: string
  report_type: 'METAR' | 'SPECI' | 'UNKNOWN'
  is_correction: number
  observed_at_utc: string
  received_at_utc: string | null
  identity_key: string
  content_hash: string
  raw_metar: string
  temperature_c: number
  supersedes_id: number | null
  created_at: string
}

export type WeatherModelInferenceRow = {
  id: number
  inference_key: string
  station_icao: string
  city_id: number
  local_date: string
  local_hour: number
  trigger_type: WeatherModelTriggerType
  trigger_source_id: number | null
  trigger_content_hash: string
  trigger_observed_at_utc: string | null
  trigger_received_at_utc: string
  model_version: string
  feature_schema_version: string | null
  taf_snapshot_id: number | null
  metar_observation_id: number | null
  predicted_tmax_c: number | null
  rounded_tmax: number | null
  max_temperature_so_far_c: number | null
  status: WeatherModelInferenceStatus
  latency_ms: number | null
  error: string | null
  request_json: string
  response_json: string
  created_at: string
  updated_at: string
}

type ClaimWeatherModelInferenceInput = {
  inference_key: string
  station_icao: string
  city_id: number
  local_date: string
  local_hour: number
  trigger_type: WeatherModelTriggerType
  trigger_source_id: number | null
  trigger_content_hash: string
  trigger_observed_at_utc: string | null
  trigger_received_at_utc: string
  model_version: string
  taf_snapshot_id: number | null
  metar_observation_id: number | null
  request: unknown
}

let initialized = false

class WeatherModelInferenceRepository {
  ensureTables() {
    if (initialized) return
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS weather_model_metar_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        station_icao TEXT NOT NULL,
        report_type TEXT NOT NULL,
        is_correction INTEGER NOT NULL DEFAULT 0,
        observed_at_utc TEXT NOT NULL,
        received_at_utc TEXT,
        identity_key TEXT NOT NULL,
        content_hash TEXT NOT NULL UNIQUE,
        raw_metar TEXT NOT NULL,
        temperature_c REAL NOT NULL,
        supersedes_id INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY(supersedes_id) REFERENCES weather_model_metar_observations(id)
      );
      CREATE INDEX IF NOT EXISTS idx_weather_model_metar_station_time
        ON weather_model_metar_observations(station_icao, observed_at_utc DESC);
      CREATE INDEX IF NOT EXISTS idx_weather_model_metar_identity
        ON weather_model_metar_observations(identity_key, id DESC);

      CREATE TABLE IF NOT EXISTS weather_model_inferences (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        inference_key TEXT NOT NULL UNIQUE,
        station_icao TEXT NOT NULL,
        city_id INTEGER NOT NULL,
        local_date TEXT NOT NULL,
        local_hour INTEGER NOT NULL,
        trigger_type TEXT NOT NULL,
        trigger_source_id INTEGER,
        trigger_content_hash TEXT NOT NULL,
        trigger_observed_at_utc TEXT,
        trigger_received_at_utc TEXT NOT NULL,
        model_version TEXT NOT NULL,
        feature_schema_version TEXT,
        taf_snapshot_id INTEGER,
        metar_observation_id INTEGER,
        predicted_tmax_c REAL,
        rounded_tmax INTEGER,
        max_temperature_so_far_c REAL,
        status TEXT NOT NULL,
        latency_ms INTEGER,
        error TEXT,
        request_json TEXT NOT NULL DEFAULT '{}',
        response_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_weather_model_inference_station_date
        ON weather_model_inferences(station_icao, local_date, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_weather_model_inference_trigger
        ON weather_model_inferences(trigger_type, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS weather_model_worker_state (
        station_icao TEXT NOT NULL,
        source_type TEXT NOT NULL,
        last_source_id INTEGER,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(station_icao, source_type)
      );
    `)
    initialized = true
  }

  insertMetar(input: WeatherModelMetarInput) {
    this.ensureTables()
    const db = getDatabase()
    const existing = db.prepare(`SELECT id FROM weather_model_metar_observations WHERE content_hash=?`).get(input.contentHash) as { id: number } | undefined
    if (existing) return { id: existing.id, inserted: false, supersedesId: null as number | null }
    const previous = db.prepare(`SELECT id FROM weather_model_metar_observations WHERE identity_key=? ORDER BY id DESC LIMIT 1`).get(input.identityKey) as { id: number } | undefined
    const result = db.prepare(`INSERT INTO weather_model_metar_observations (
      station_icao, report_type, is_correction, observed_at_utc, received_at_utc,
      identity_key, content_hash, raw_metar, temperature_c, supersedes_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(input.stationIcao, input.reportType, input.isCorrection ? 1 : 0, input.observedAtUtc, input.receivedAtUtc,
        input.identityKey, input.contentHash, input.rawMetar, input.temperatureC, previous?.id ?? null)
    checkpoint()
    return { id: Number(result.lastInsertRowid), inserted: true, supersedesId: previous?.id ?? null }
  }

  listRecentMetar(stationIcao: string, sinceUtc: string) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_model_metar_observations
      WHERE station_icao=? AND observed_at_utc>=?
      ORDER BY observed_at_utc ASC, id ASC`).all(stationIcao, sinceUtc) as WeatherModelMetarRow[]
  }

  getMetar(id: number) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_model_metar_observations WHERE id=?`).get(id) as WeatherModelMetarRow | undefined
  }

  getInference(id: number) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_model_inferences WHERE id=?`).get(id) as WeatherModelInferenceRow | undefined
  }

  claimInference(input: ClaimWeatherModelInferenceInput) {
    this.ensureTables()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`INSERT OR IGNORE INTO weather_model_inferences (
      inference_key, station_icao, city_id, local_date, local_hour, trigger_type,
      trigger_source_id, trigger_content_hash, trigger_observed_at_utc, trigger_received_at_utc,
      model_version, taf_snapshot_id, metar_observation_id, status, request_json, response_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, '{}', ?, ?)`)
      .run(input.inference_key, input.station_icao, input.city_id, input.local_date, input.local_hour,
        input.trigger_type, input.trigger_source_id, input.trigger_content_hash, input.trigger_observed_at_utc,
        input.trigger_received_at_utc, input.model_version, input.taf_snapshot_id, input.metar_observation_id,
        JSON.stringify(input.request), now, now)
    checkpoint()
    const row = getDatabase().prepare(`SELECT * FROM weather_model_inferences WHERE inference_key=?`).get(input.inference_key) as WeatherModelInferenceRow
    return { claimed: result.changes > 0, row }
  }

  completeInference(id: number, input: {
    status: Exclude<WeatherModelInferenceStatus, 'pending'>
    featureSchemaVersion?: string | null
    predictedTmaxC?: number | null
    roundedTmax?: number | null
    maxTemperatureSoFarC?: number | null
    latencyMs: number
    error?: string | null
    response?: unknown
  }) {
    this.ensureTables()
    getDatabase().prepare(`UPDATE weather_model_inferences SET
      status=?, feature_schema_version=?, predicted_tmax_c=?, rounded_tmax=?,
      max_temperature_so_far_c=?, latency_ms=?, error=?, response_json=?, updated_at=?
      WHERE id=?`).run(input.status, input.featureSchemaVersion ?? null, input.predictedTmaxC ?? null,
        input.roundedTmax ?? null, input.maxTemperatureSoFarC ?? null, input.latencyMs,
        input.error ?? null, JSON.stringify(input.response ?? null), new Date().toISOString(), id)
    checkpoint()
  }

  getWorkerState(stationIcao: string, sourceType: 'TAF') {
    this.ensureTables()
    return getDatabase().prepare(`SELECT last_source_id FROM weather_model_worker_state WHERE station_icao=? AND source_type=?`)
      .get(stationIcao, sourceType) as { last_source_id: number | null } | undefined
  }

  setWorkerState(stationIcao: string, sourceType: 'TAF', lastSourceId: number) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO weather_model_worker_state (station_icao, source_type, last_source_id, updated_at)
      VALUES (?, ?, ?, ?) ON CONFLICT(station_icao, source_type) DO UPDATE SET
      last_source_id=excluded.last_source_id, updated_at=excluded.updated_at`)
      .run(stationIcao, sourceType, lastSourceId, new Date().toISOString())
    checkpoint()
  }

  listInferences(stationIcao: string, limit = 100) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_model_inferences WHERE station_icao=? ORDER BY id DESC LIMIT ?`)
      .all(stationIcao, Math.max(1, Math.min(1000, limit))) as WeatherModelInferenceRow[]
  }

  listInferencesForDate(stationIcao: string, localDate: string, limit = 200) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_model_inferences
      WHERE station_icao=? AND local_date=?
      ORDER BY id DESC LIMIT ?`)
      .all(stationIcao, localDate, Math.max(1, Math.min(1000, limit))) as WeatherModelInferenceRow[]
  }

  getLatestSuccessfulForDate(stationIcao: string, localDate: string) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_model_inferences
      WHERE station_icao=? AND local_date=? AND status='succeeded' AND predicted_tmax_c IS NOT NULL
      ORDER BY id DESC LIMIT 1`)
       .get(stationIcao, localDate) as WeatherModelInferenceRow | undefined
  }

  getLatestForDate(stationIcao: string, localDate: string) {
    this.ensureTables()
    return getDatabase().prepare(`SELECT * FROM weather_model_inferences
      WHERE station_icao=? AND local_date=?
      ORDER BY id DESC LIMIT 1`)
      .get(stationIcao, localDate) as WeatherModelInferenceRow | undefined
  }
}

export const weatherModelInferenceRepository = new WeatherModelInferenceRepository()
