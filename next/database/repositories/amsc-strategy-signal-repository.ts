import getDatabase from '../db'

export type AmscStrategySignalEventInput = {
  connectionId: number
  eventType: string | null
  topic: string | null
  cursor: string | null
  strategyCode: string | null
  dataJson: string | null
  rawJson: string
  receivedAt: string
}

export type AmscStrategySignalRuntimeStatus = {
  enabled: boolean
  connected: boolean
  startedAt: string | null
  lastConnectedAt: string | null
  lastMessageAt: string | null
  lastError: string | null
  reconnectCount: number
  bufferedEventCount: number
  updatedAt: string
}

export type AmscStrategySignalConnection = {
  id: number
  strategyCodesJson: string
  ticketRequestedAt: string
  ticketReceivedAt: string | null
  connectedAt: string | null
  closedAt: string | null
  closeCode: number | null
  closeReason: string | null
  status: string
  error: string | null
  receivedCount: number
  savedCount: number
  invalidJsonCount: number
  updatedAt: string
}

export type AmscStrategySignalEvent = {
  id: number
  connectionId: number
  eventType: string | null
  topic: string | null
  cursor: string | null
  strategyCode: string | null
  dataJson: string | null
  rawJson: string
  receivedAt: string
}

let initialized = false

class AmscStrategySignalRepository {
  ensureTables() {
    if (initialized) return
    initialized = true
    getDatabase().exec(`
      CREATE TABLE IF NOT EXISTS amsc_strategy_signal_runtime_status (
        key TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL,
        connected INTEGER NOT NULL,
        started_at TEXT,
        last_connected_at TEXT,
        last_message_at TEXT,
        last_error TEXT,
        reconnect_count INTEGER NOT NULL DEFAULT 0,
        buffered_event_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS amsc_strategy_signal_connections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        strategy_codes_json TEXT NOT NULL,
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
      CREATE INDEX IF NOT EXISTS idx_amsc_strategy_signal_connections_started
        ON amsc_strategy_signal_connections(ticket_requested_at DESC);

      CREATE TABLE IF NOT EXISTS amsc_strategy_signal_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        connection_id INTEGER NOT NULL,
        event_type TEXT,
        topic TEXT,
        cursor TEXT,
        strategy_code TEXT,
        data_json TEXT,
        raw_json TEXT NOT NULL,
        received_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY(connection_id) REFERENCES amsc_strategy_signal_connections(id)
      );
      CREATE INDEX IF NOT EXISTS idx_amsc_strategy_signal_events_received
        ON amsc_strategy_signal_events(received_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_amsc_strategy_signal_events_topic_cursor
        ON amsc_strategy_signal_events(topic, cursor, id DESC);
      CREATE INDEX IF NOT EXISTS idx_amsc_strategy_signal_events_strategy_time
        ON amsc_strategy_signal_events(strategy_code, received_at DESC);
    `)
  }

  createConnection(strategyCodes: string[]) {
    this.ensureTables()
    const now = new Date().toISOString()
    const result = getDatabase().prepare(`INSERT INTO amsc_strategy_signal_connections (
      strategy_codes_json, ticket_requested_at, status
    ) VALUES (?, ?, 'requesting_ticket')`).run(JSON.stringify(strategyCodes), now)
    return Number(result.lastInsertRowid)
  }

  updateConnection(id: number, input: {
    status?: string
    ticketReceivedAt?: string | null
    connectedAt?: string | null
    closedAt?: string | null
    closeCode?: number | null
    closeReason?: string | null
    error?: string | null
  }) {
    this.ensureTables()
    const updates: string[] = []
    const values: unknown[] = []
    if (input.status !== undefined) { updates.push('status=?'); values.push(input.status) }
    if (input.ticketReceivedAt !== undefined) { updates.push('ticket_received_at=?'); values.push(input.ticketReceivedAt) }
    if (input.connectedAt !== undefined) { updates.push('connected_at=?'); values.push(input.connectedAt) }
    if (input.closedAt !== undefined) { updates.push('closed_at=?'); values.push(input.closedAt) }
    if (input.closeCode !== undefined) { updates.push('close_code=?'); values.push(input.closeCode) }
    if (input.closeReason !== undefined) { updates.push('close_reason=?'); values.push(input.closeReason) }
    if (input.error !== undefined) { updates.push('error=?'); values.push(input.error) }
    if (!updates.length) return
    updates.push("updated_at=datetime('now')")
    getDatabase().prepare(`UPDATE amsc_strategy_signal_connections SET ${updates.join(', ')} WHERE id=?`).run(...values, id)
  }

  insertEvents(events: AmscStrategySignalEventInput[]) {
    this.ensureTables()
    if (!events.length) return
    const db = getDatabase()
    const insert = db.prepare(`INSERT INTO amsc_strategy_signal_events (
      connection_id, event_type, topic, cursor, strategy_code, data_json, raw_json, received_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    const increment = db.prepare(`UPDATE amsc_strategy_signal_connections SET
      received_count=received_count + ?, saved_count=saved_count + ?, invalid_json_count=invalid_json_count + ?,
      updated_at=datetime('now') WHERE id=?`)
    const byConnection = new Map<number, { total: number; invalid: number }>()
    db.transaction(() => {
      for (const event of events) {
        insert.run(event.connectionId, event.eventType, event.topic, event.cursor, event.strategyCode, event.dataJson, event.rawJson, event.receivedAt)
        const counts = byConnection.get(event.connectionId) ?? { total: 0, invalid: 0 }
        counts.total += 1
        if (event.eventType === null) counts.invalid += 1
        byConnection.set(event.connectionId, counts)
      }
      for (const [connectionId, counts] of Array.from(byConnection.entries())) {
        increment.run(counts.total, counts.total, counts.invalid, connectionId)
      }
    })()
  }

  updateRuntimeStatus(input: {
    enabled: boolean
    connected: boolean
    startedAt?: string | null
    lastConnectedAt?: string | null
    lastMessageAt?: string | null
    lastError?: string | null
    reconnectCount: number
    bufferedEventCount: number
  }) {
    this.ensureTables()
    getDatabase().prepare(`INSERT INTO amsc_strategy_signal_runtime_status (
      key, enabled, connected, started_at, last_connected_at, last_message_at, last_error,
      reconnect_count, buffered_event_count, updated_at
    ) VALUES ('worker', ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET
      enabled=excluded.enabled, connected=excluded.connected, started_at=excluded.started_at,
      last_connected_at=excluded.last_connected_at, last_message_at=excluded.last_message_at,
      last_error=excluded.last_error, reconnect_count=excluded.reconnect_count,
      buffered_event_count=excluded.buffered_event_count, updated_at=excluded.updated_at`)
      .run(input.enabled ? 1 : 0, input.connected ? 1 : 0, input.startedAt ?? null,
        input.lastConnectedAt ?? null, input.lastMessageAt ?? null, input.lastError ?? null,
        input.reconnectCount, input.bufferedEventCount)
  }

  getRuntimeStatus(): AmscStrategySignalRuntimeStatus | null {
    this.ensureTables()
    const row = getDatabase().prepare(`SELECT
      enabled, connected, started_at AS startedAt, last_connected_at AS lastConnectedAt,
      last_message_at AS lastMessageAt, last_error AS lastError,
      reconnect_count AS reconnectCount, buffered_event_count AS bufferedEventCount,
      updated_at AS updatedAt
      FROM amsc_strategy_signal_runtime_status WHERE key = 'worker'`).get() as {
        enabled: number
        connected: number
      } & Omit<AmscStrategySignalRuntimeStatus, 'enabled' | 'connected'> | undefined
    if (!row) return null
    return { ...row, enabled: Boolean(row.enabled), connected: Boolean(row.connected) }
  }

  listConnections(limit = 10): AmscStrategySignalConnection[] {
    this.ensureTables()
    const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 100)
    return getDatabase().prepare(`SELECT
      id, strategy_codes_json AS strategyCodesJson, ticket_requested_at AS ticketRequestedAt,
      ticket_received_at AS ticketReceivedAt, connected_at AS connectedAt, closed_at AS closedAt,
      close_code AS closeCode, close_reason AS closeReason, status, error,
      received_count AS receivedCount, saved_count AS savedCount,
      invalid_json_count AS invalidJsonCount, updated_at AS updatedAt
      FROM amsc_strategy_signal_connections
      ORDER BY id DESC LIMIT ?`).all(safeLimit) as AmscStrategySignalConnection[]
  }

  listEvents(input: { limit?: number; strategyCode?: string | null; eventType?: string | null } = {}): AmscStrategySignalEvent[] {
    this.ensureTables()
    const safeLimit = Math.min(Math.max(Math.floor(input.limit ?? 100), 1), 500)
    const conditions: string[] = []
    const values: unknown[] = []
    if (input.strategyCode) {
      conditions.push('strategy_code = ?')
      values.push(input.strategyCode)
    }
    if (input.eventType) {
      conditions.push('event_type = ?')
      values.push(input.eventType)
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
    return getDatabase().prepare(`SELECT
      id, connection_id AS connectionId, event_type AS eventType, topic, cursor,
      strategy_code AS strategyCode, data_json AS dataJson, raw_json AS rawJson,
      received_at AS receivedAt
      FROM amsc_strategy_signal_events ${where}
      ORDER BY received_at DESC, id DESC LIMIT ?`).all(...values, safeLimit) as AmscStrategySignalEvent[]
  }
}

export const amscStrategySignalRepository = new AmscStrategySignalRepository()
