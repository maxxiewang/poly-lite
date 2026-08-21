import getDatabase from '../db'

export type AmscRunwayPointInput = {
  runwayNo: string | null
  position: string | null
  runwayEnd: string | null
  observedAtUtc: string | null
  runwayObservedAtUtc: string | null
  wind2Minute: string | null
  wind10Minute: string | null
  temperatureC: number | null
  humidityPercent: number | null
  qnhHpa: number | null
  pointJson: string
}

export type AmscRunwayEventInput = {
  connectionId: number
  eventType: string | null
  topic: string | null
  cursor: string | null
  dataJson: string | null
  rawJson: string
  receivedAt: string
  apiVersion?: string | null
  eventId?: string | null
  producedAt?: string | null
  contentHash?: string | null
  cityCode?: string | null
  airportCode?: string | null
  stationObservedAtUtc?: string | null
  stationObservedAtLocal?: string | null
  stationTemperatureF?: number | null
  stationTemperatureC?: number | null
  metarReport?: string | null
  observationId?: string | null
  observationObservedAtUtc?: string | null
  runwayCount?: number | null
  points?: AmscRunwayPointInput[]
}

export type AmscRunwayRuntimeStatus = {
  enabled: boolean
  connected: boolean
  startedAt: string | null
  lastConnectedAt: string | null
  lastMessageAt: string | null
  lastError: string | null
  reconnectCount: number
  bufferedEventCount: number
  resumeCursor: string | null
  updatedAt: string
}

export type AmscRunwayConnection = {
  id: number
  cityCodesJson: string
  resumeCursor: string | null
  ticketRequestedAt: string
  status: string
  receivedCount: number
  savedCount: number
  invalidJsonCount: number
  error: string | null
}

export type AmscRunwayObservation = {
  id: number
  cityCode: string | null
  airportCode: string | null
  observationId: string | null
  observedAtUtc: string | null
  stationTemperatureC: number | null
  stationTemperatureF: number | null
  runwayCount: number | null
  eventType: string | null
  topic: string | null
  cursor: string | null
  receivedAt: string
  pointsJson: string
  rawJson: string
}

let initialized = false

class AmscRunwayRepository {
  ensureTables() {
    if (initialized) return
    initialized = true
    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS amsc_runway_runtime_status (
        key TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL,
        connected INTEGER NOT NULL,
        started_at TEXT,
        last_connected_at TEXT,
        last_message_at TEXT,
        last_error TEXT,
        reconnect_count INTEGER NOT NULL DEFAULT 0,
        buffered_event_count INTEGER NOT NULL DEFAULT 0,
        resume_cursor TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS amsc_runway_connections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_codes_json TEXT NOT NULL,
        resume_cursor TEXT,
        ticket_requested_at TEXT NOT NULL,
        ticket_received_at TEXT,
        connected_at TEXT,
        closed_at TEXT,
        close_code INTEGER,
        close_reason TEXT,
        status TEXT NOT NULL,
        error TEXT,
        received_count INTEGER NOT NULL DEFAULT 0,
        saved_count INTEGER NOT NULL DEFAULT 0,
        invalid_json_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_amsc_runway_connections_started
        ON amsc_runway_connections(ticket_requested_at DESC);

      CREATE TABLE IF NOT EXISTS amsc_runway_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        connection_id INTEGER NOT NULL,
        event_type TEXT,
        topic TEXT,
        cursor TEXT,
        data_json TEXT,
        raw_json TEXT NOT NULL,
        received_at TEXT NOT NULL,
        api_version TEXT,
        event_id TEXT,
        produced_at TEXT,
        content_hash TEXT,
        city_code TEXT,
        airport_code TEXT,
        observation_id TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY(connection_id) REFERENCES amsc_runway_connections(id)
      );
      CREATE INDEX IF NOT EXISTS idx_amsc_runway_events_received
        ON amsc_runway_events(received_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_amsc_runway_events_topic_cursor
        ON amsc_runway_events(topic, cursor, id DESC);

      CREATE TABLE IF NOT EXISTS amsc_runway_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        city_code TEXT NOT NULL,
        city_key TEXT,
        airport_code TEXT,
        observation_id TEXT NOT NULL,
        observed_at_utc TEXT,
        station_observed_at_utc TEXT,
        station_observed_at_local TEXT,
        station_temperature_f REAL,
        station_temperature_c REAL,
        metar_report TEXT,
        observed_at_local TEXT,
        runway_count INTEGER,
        event_type TEXT,
        event_id TEXT,
        topic TEXT,
        cursor TEXT,
        content_hash TEXT,
        data_json TEXT NOT NULL,
        raw_json TEXT NOT NULL,
        received_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(city_code, observation_id)
      );
      CREATE INDEX IF NOT EXISTS idx_amsc_runway_observations_city_time
        ON amsc_runway_observations(city_code, observed_at_utc DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_amsc_runway_observations_received
        ON amsc_runway_observations(received_at DESC, id DESC);

      CREATE TABLE IF NOT EXISTS amsc_runway_points (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        observation_row_id INTEGER NOT NULL,
        observation_id TEXT,
        city_key TEXT,
        runway_no TEXT,
        position TEXT,
        runway_end TEXT,
        observed_at_utc TEXT,
        runway_observed_at_utc TEXT,
        wind_2_minute TEXT,
        wind_10_minute TEXT,
        temperature_c REAL,
        humidity_percent REAL,
        qnh_hpa REAL,
        point_json TEXT NOT NULL,
        FOREIGN KEY(observation_row_id) REFERENCES amsc_runway_observations(id) ON DELETE CASCADE,
        UNIQUE(observation_row_id, runway_no, position)
      );
      CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_runway_time
        ON amsc_runway_points(runway_no, position, observation_row_id DESC);
    `)
    const observationColumns = new Set((db.prepare(`PRAGMA table_info(amsc_runway_observations)`).all() as Array<{ name: string }>).map((column) => column.name))
    for (const [column, definition] of [['city_key', 'TEXT'], ['metar_report', 'TEXT'], ['observed_at_local', 'TEXT']] as Array<[string, string]>) if (!observationColumns.has(column)) db.exec(`ALTER TABLE amsc_runway_observations ADD COLUMN ${column} ${definition}`)
    const pointColumns = new Set((db.prepare(`PRAGMA table_info(amsc_runway_points)`).all() as Array<{ name: string }>).map((column) => column.name))
    for (const [column, definition] of [['observation_id', 'TEXT'], ['city_key', 'TEXT'], ['runway_end', 'TEXT'], ['observed_at_utc', 'TEXT'], ['runway_observed_at_utc', 'TEXT']] as Array<[string, string]>) if (!pointColumns.has(column)) db.exec(`ALTER TABLE amsc_runway_points ADD COLUMN ${column} ${definition}`)
  }

  createConnection(cityCodes: string[], resumeCursor: string | null) {
    this.ensureTables()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`INSERT INTO amsc_runway_connections (
      city_codes_json, resume_cursor, ticket_requested_at, status
    ) VALUES (?, ?, ?, 'requesting_ticket')`).run(JSON.stringify(cityCodes), resumeCursor, now)
    return Number(result.lastInsertRowid)
  }

  updateConnection(id: number, input: { status?: string; ticketReceivedAt?: string | null; connectedAt?: string | null; closedAt?: string | null; closeCode?: number | null; closeReason?: string | null; error?: string | null }) {
    this.ensureTables()
    const updates: string[] = []
    const values: unknown[] = []
    const fields: Array<[keyof typeof input, string]> = [['status', 'status'], ['ticketReceivedAt', 'ticket_received_at'], ['connectedAt', 'connected_at'], ['closedAt', 'closed_at'], ['closeCode', 'close_code'], ['closeReason', 'close_reason'], ['error', 'error']]
    for (const [key, column] of fields) if (input[key] !== undefined) { updates.push(`${column}=?`); values.push(input[key]) }
    if (!updates.length) return
    updates.push("updated_at=datetime('now')")
    getDatabase().prepare(`UPDATE amsc_runway_connections SET ${updates.join(', ')} WHERE id=?`).run(...values, id)
  }

  insertEvents(events: AmscRunwayEventInput[]) {
    this.ensureTables()
    if (!events.length) return
    const db = getDatabase()
    const insertEvent = db.prepare(`INSERT INTO amsc_runway_events (
      connection_id, event_type, topic, cursor, data_json, raw_json, received_at,
      api_version, event_id, produced_at, content_hash, city_code, airport_code, observation_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    const insertObservation = db.prepare(`INSERT INTO amsc_runway_observations (
      city_code, city_key, airport_code, observation_id, observed_at_utc, station_observed_at_utc,
      station_observed_at_local, station_temperature_f, station_temperature_c, runway_count,
      metar_report, observed_at_local, event_type, event_id, topic, cursor, content_hash, data_json, raw_json, received_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(city_code, observation_id) DO UPDATE SET
      city_key=excluded.city_key, airport_code=excluded.airport_code, observed_at_utc=excluded.observed_at_utc,
      station_observed_at_utc=excluded.station_observed_at_utc, station_observed_at_local=excluded.station_observed_at_local,
      station_temperature_f=excluded.station_temperature_f, station_temperature_c=excluded.station_temperature_c,
      runway_count=excluded.runway_count, metar_report=excluded.metar_report, observed_at_local=excluded.observed_at_local,
      event_type=excluded.event_type, event_id=excluded.event_id,
      topic=excluded.topic, cursor=excluded.cursor, content_hash=excluded.content_hash, data_json=excluded.data_json,
      raw_json=excluded.raw_json, received_at=excluded.received_at, updated_at=datetime('now')
    RETURNING id`)
    const deletePoints = db.prepare('DELETE FROM amsc_runway_points WHERE observation_row_id=?')
    const insertPoint = db.prepare(`INSERT INTO amsc_runway_points (
      observation_row_id, observation_id, city_key, runway_no, position, runway_end, observed_at_utc, runway_observed_at_utc, wind_2_minute, wind_10_minute,
      temperature_c, humidity_percent, qnh_hpa, point_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    const increment = db.prepare(`UPDATE amsc_runway_connections SET
      received_count=received_count + ?, saved_count=saved_count + ?, invalid_json_count=invalid_json_count + ?,
      updated_at=datetime('now') WHERE id=?`)
    const counts = new Map<number, { total: number; invalid: number }>()
    db.transaction(() => {
      for (const event of events) {
        insertEvent.run(event.connectionId, event.eventType, event.topic, event.cursor, event.dataJson, event.rawJson, event.receivedAt, event.apiVersion ?? null, event.eventId ?? null, event.producedAt ?? null, event.contentHash ?? null, event.cityCode ?? null, event.airportCode ?? null, event.observationId ?? null)
        if (event.cityCode && event.observationId && event.dataJson) {
          const cityKey = event.airportCode ?? event.cityCode
          const row = insertObservation.get(event.cityCode, cityKey, event.airportCode ?? null, event.observationId, event.observationObservedAtUtc ?? null, event.stationObservedAtUtc ?? null, event.stationObservedAtLocal ?? null, event.stationTemperatureF ?? null, event.stationTemperatureC ?? null, event.runwayCount ?? null, event.metarReport ?? null, event.stationObservedAtLocal ?? null, event.eventType, event.eventId ?? null, event.topic, event.cursor, event.contentHash ?? null, event.dataJson, event.rawJson, event.receivedAt) as { id: number }
          deletePoints.run(row.id)
          for (const point of event.points ?? []) insertPoint.run(row.id, event.observationId, cityKey, point.runwayNo, point.position, point.runwayEnd, point.observedAtUtc ?? event.stationObservedAtUtc ?? event.observationObservedAtUtc ?? null, point.runwayObservedAtUtc ?? event.observationObservedAtUtc ?? null, point.wind2Minute, point.wind10Minute, point.temperatureC, point.humidityPercent, point.qnhHpa, point.pointJson)
        }
        const current = counts.get(event.connectionId) ?? { total: 0, invalid: 0 }
        current.total += 1
        if (event.eventType === null) current.invalid += 1
        counts.set(event.connectionId, current)
      }
      for (const [connectionId, count] of Array.from(counts.entries())) increment.run(count.total, count.total, count.invalid, connectionId)
    })()
  }

  updateRuntimeStatus(input: Omit<AmscRunwayRuntimeStatus, 'updatedAt'>) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO amsc_runway_runtime_status (
      key, enabled, connected, started_at, last_connected_at, last_message_at, last_error,
      reconnect_count, buffered_event_count, resume_cursor, updated_at
    ) VALUES ('worker', ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled, connected=excluded.connected,
      started_at=excluded.started_at, last_connected_at=excluded.last_connected_at,
      last_message_at=excluded.last_message_at, last_error=excluded.last_error,
      reconnect_count=excluded.reconnect_count, buffered_event_count=excluded.buffered_event_count,
      resume_cursor=excluded.resume_cursor, updated_at=excluded.updated_at`)
      .run(input.enabled ? 1 : 0, input.connected ? 1 : 0, input.startedAt, input.lastConnectedAt, input.lastMessageAt, input.lastError, input.reconnectCount, input.bufferedEventCount, input.resumeCursor)
  }

  getRuntimeStatus(): AmscRunwayRuntimeStatus | null {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT enabled, connected, started_at AS startedAt,
      last_connected_at AS lastConnectedAt, last_message_at AS lastMessageAt, last_error AS lastError,
      reconnect_count AS reconnectCount, buffered_event_count AS bufferedEventCount,
      resume_cursor AS resumeCursor, updated_at AS updatedAt
      FROM amsc_runway_runtime_status WHERE key='worker'`).get() as ({ enabled: number; connected: number } & Omit<AmscRunwayRuntimeStatus, 'enabled' | 'connected'>) | undefined
    return row ? { ...row, enabled: Boolean(row.enabled), connected: Boolean(row.connected) } : null
  }

  getResumeCursor() { return this.getRuntimeStatus()?.resumeCursor ?? null }

  listConnections(limit = 10): AmscRunwayConnection[] {
    this.ensureTables()
    const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 100)
    return getDatabase().prepare(`SELECT id, city_codes_json AS cityCodesJson, resume_cursor AS resumeCursor,
      ticket_requested_at AS ticketRequestedAt, status, received_count AS receivedCount,
      saved_count AS savedCount, invalid_json_count AS invalidJsonCount, error
      FROM amsc_runway_connections ORDER BY id DESC LIMIT ?`).all(safeLimit) as AmscRunwayConnection[]
  }

  listObservations(input: { limit?: number; cityCode?: string | null } = {}): AmscRunwayObservation[] {
    this.ensureTables()
    const safeLimit = Math.min(Math.max(Math.floor(input.limit ?? 100), 1), 500)
    const values: unknown[] = []
    const where = input.cityCode ? 'WHERE o.city_code=?' : ''
    if (input.cityCode) values.push(input.cityCode)
    values.push(safeLimit)
    return getDatabase().prepare(`SELECT o.id, o.city_code AS cityCode, o.airport_code AS airportCode,
      o.observation_id AS observationId, o.observed_at_utc AS observedAtUtc,
      o.station_temperature_c AS stationTemperatureC, o.station_temperature_f AS stationTemperatureF,
      o.runway_count AS runwayCount, o.event_type AS eventType, o.topic, o.cursor,
      o.received_at AS receivedAt, o.raw_json AS rawJson,
      COALESCE(json_group_array(json_object('runwayNo', p.runway_no, 'position', p.position,
        'wind2Minute', p.wind_2_minute, 'wind10Minute', p.wind_10_minute, 'temperatureC', p.temperature_c,
        'humidityPercent', p.humidity_percent, 'qnhHpa', p.qnh_hpa)), '[]') AS pointsJson
      FROM amsc_runway_observations o LEFT JOIN amsc_runway_points p ON p.observation_row_id=o.id
      ${where} GROUP BY o.id ORDER BY o.received_at DESC, o.id DESC LIMIT ?`).all(...values) as AmscRunwayObservation[]
  }
}

export const amscRunwayRepository = new AmscRunwayRepository()
