import getDatabase from '../db'

import { CRYPTO_STRATEGY_CATALOG, strategyControlWriteAllowed, type StrategyRuntimeState } from '@/services/strategy-control/strategy-catalog'

export type StrategyRuntimeControlRow = {
  strategy_key: string
  state: StrategyRuntimeState
  version: number
  changed_by: string
  reason: string
  created_at: string
  updated_at: string
}

export type StrategyWorkerLifecycle = 'starting' | 'running' | 'degraded' | 'stopping' | 'failed'

export type StrategyWorkerHeartbeatRow = {
  strategy_key: string
  worker_id: string
  instance_id: string
  pid: number
  lifecycle: StrategyWorkerLifecycle
  effective_state: StrategyRuntimeState
  observed_version: number
  started_at: string
  heartbeat_at: string
  last_error: string | null
}

let initialized = false

class StrategyRuntimeControlRepository {
  private requireTable() {
    const row = getDatabase().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='strategy_runtime_controls'").get()
    if (!row) throw new Error('strategy runtime controls are not initialized; start a live worker or run the control migration first')
  }

  ensureTable() {
    if (initialized) return
    const database = getDatabase()
    database.exec(`
      CREATE TABLE IF NOT EXISTS strategy_runtime_controls (
        strategy_key TEXT PRIMARY KEY,
        state TEXT NOT NULL CHECK (state IN ('running','paused')),
        version INTEGER NOT NULL DEFAULT 1,
        changed_by TEXT NOT NULL DEFAULT 'migration',
        reason TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS strategy_control_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        batch_id TEXT,
        strategy_key TEXT NOT NULL,
        previous_state TEXT NOT NULL CHECK (previous_state IN ('running','paused')),
        next_state TEXT NOT NULL CHECK (next_state IN ('running','paused')),
        changed_by TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_strategy_control_events_key_time
        ON strategy_control_events(strategy_key, created_at DESC);
      CREATE TABLE IF NOT EXISTS strategy_control_suppressions (
        event_key TEXT PRIMARY KEY,
        strategy_key TEXT NOT NULL,
        condition_id TEXT NOT NULL,
        outcome TEXT NOT NULL,
        signal_at TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_strategy_control_suppressions_key_time
        ON strategy_control_suppressions(strategy_key, created_at DESC);
      CREATE TABLE IF NOT EXISTS strategy_worker_heartbeats (
        strategy_key TEXT NOT NULL,
        worker_id TEXT NOT NULL,
        instance_id TEXT NOT NULL,
        pid INTEGER NOT NULL,
        lifecycle TEXT NOT NULL CHECK (lifecycle IN ('starting','running','degraded','stopping','failed')),
        effective_state TEXT NOT NULL CHECK (effective_state IN ('running','paused')),
        observed_version INTEGER NOT NULL,
        started_at TEXT NOT NULL,
        heartbeat_at TEXT NOT NULL,
        last_error TEXT,
        PRIMARY KEY (strategy_key, instance_id)
      );
      CREATE INDEX IF NOT EXISTS idx_strategy_worker_heartbeats_key_time
        ON strategy_worker_heartbeats(strategy_key, heartbeat_at DESC);
    `)
    const insert = database.prepare(`INSERT OR IGNORE INTO strategy_runtime_controls (
      strategy_key, state, version, changed_by, reason, created_at, updated_at
    ) VALUES (?, ?, 1, 'migration', 'seed existing production behavior', ?, ?)`)
    const now = new Date().toISOString()
    const seed = database.transaction(() => {
      for (const strategy of CRYPTO_STRATEGY_CATALOG) insert.run(strategy.key, strategy.initialState, now, now)
    })
    seed()
    database.prepare('DELETE FROM strategy_worker_heartbeats WHERE heartbeat_at < ?')
      .run(new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString())
    initialized = true
  }

  list(): StrategyRuntimeControlRow[] {
    this.requireTable()
    return getDatabase().prepare('SELECT * FROM strategy_runtime_controls ORDER BY strategy_key').all() as StrategyRuntimeControlRow[]
  }

  listForKeys(keys: readonly string[]): StrategyRuntimeControlRow[] {
    this.requireTable()
    const unique = Array.from(new Set(keys))
    if (!unique.length) return []
    const placeholders = unique.map(() => '?').join(',')
    return getDatabase().prepare(`SELECT * FROM strategy_runtime_controls WHERE strategy_key IN (${placeholders})`).all(...unique) as StrategyRuntimeControlRow[]
  }

  listHeartbeats(): StrategyWorkerHeartbeatRow[] {
    this.requireTable()
    return getDatabase().prepare(`SELECT * FROM strategy_worker_heartbeats
      ORDER BY strategy_key, heartbeat_at DESC`).all() as StrategyWorkerHeartbeatRow[]
  }

  upsertHeartbeats(input: {
    workerId: string
    instanceId: string
    pid: number
    lifecycle: StrategyWorkerLifecycle
    startedAt: string
    heartbeatAt: string
    lastError: string | null
    strategies: Array<{ strategyKey: string; state: StrategyRuntimeState; version: number }>
  }) {
    this.requireTable()
    const database = getDatabase()
    const statement = database.prepare(`INSERT INTO strategy_worker_heartbeats (
      strategy_key, worker_id, instance_id, pid, lifecycle, effective_state,
      observed_version, started_at, heartbeat_at, last_error
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(strategy_key, instance_id) DO UPDATE SET
      worker_id=excluded.worker_id,
      pid=excluded.pid,
      lifecycle=excluded.lifecycle,
      effective_state=excluded.effective_state,
      observed_version=excluded.observed_version,
      heartbeat_at=excluded.heartbeat_at,
      last_error=excluded.last_error`)
    database.transaction(() => {
      for (const strategy of input.strategies) {
        statement.run(
          strategy.strategyKey, input.workerId, input.instanceId, input.pid, input.lifecycle,
          strategy.state, strategy.version, input.startedAt, input.heartbeatAt, input.lastError,
        )
      }
    })()
  }

  countFreshActiveInstances(keys: readonly string[], cutoffIso: string) {
    this.requireTable()
    const unique = Array.from(new Set(keys))
    if (!unique.length) return new Map<string, number>()
    const placeholders = unique.map(() => '?').join(',')
    const rows = getDatabase().prepare(`SELECT strategy_key, COUNT(DISTINCT instance_id) AS instance_count
      FROM strategy_worker_heartbeats
      WHERE strategy_key IN (${placeholders}) AND heartbeat_at >= ?
        AND lifecycle IN ('starting','running','degraded')
      GROUP BY strategy_key`).all(...unique, cutoffIso) as Array<{ strategy_key: string; instance_count: number }>
    return new Map(rows.map((row) => [row.strategy_key, row.instance_count]))
  }

  setState(input: {
    strategyKey: string
    state: StrategyRuntimeState
    expectedVersion?: number
    changedBy: string
    reason: string
    batchId?: string | null
  }) {
    this.requireTable()
    if (!strategyControlWriteAllowed(input.strategyKey, input.state)) throw new Error(`unknown or retired strategy key: ${input.strategyKey}`)
    if (input.state !== 'running' && input.state !== 'paused') throw new Error('invalid strategy state')
    const changedBy = input.changedBy.trim()
    const reason = input.reason.trim()
    if (!changedBy || !reason) throw new Error('changedBy and reason are required')
    const database = getDatabase()
    return database.transaction(() => {
      const current = database.prepare('SELECT * FROM strategy_runtime_controls WHERE strategy_key=?')
        .get(input.strategyKey) as StrategyRuntimeControlRow | undefined
      if (!current) throw new Error(`strategy control is not initialized: ${input.strategyKey}`)
      if (input.expectedVersion != null && current.version !== input.expectedVersion) {
        throw new Error(`strategy control version conflict: expected ${input.expectedVersion}, current ${current.version}`)
      }
      if (current.state === input.state) return current
      const now = new Date().toISOString()
      database.prepare(`UPDATE strategy_runtime_controls
        SET state=?, version=version+1, changed_by=?, reason=?, updated_at=? WHERE strategy_key=?`)
        .run(input.state, changedBy, reason, now, input.strategyKey)
      database.prepare(`INSERT INTO strategy_control_events (
        batch_id, strategy_key, previous_state, next_state, changed_by, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(input.batchId ?? null, input.strategyKey, current.state, input.state, changedBy, reason, now)
      return database.prepare('SELECT * FROM strategy_runtime_controls WHERE strategy_key=?')
        .get(input.strategyKey) as StrategyRuntimeControlRow
    })()
  }

  setStates(input: {
    strategyKeys: readonly string[]
    state: StrategyRuntimeState
    changedBy: string
    reason: string
    batchId: string
    /**
     * The Dashboard reads a version together with the displayed Worker state.
     * Requiring that version at write time prevents a stale page from changing
     * a strategy after somebody else has changed its desired state.
     */
    expectedVersions?: Readonly<Record<string, number>>
  }) {
    this.requireTable()
    const keys = Array.from(new Set(input.strategyKeys))
    if (!keys.length || keys.some((key) => !strategyControlWriteAllowed(key, input.state))) throw new Error('one or more strategy keys are invalid or retired')
    if (input.state !== 'running' && input.state !== 'paused') throw new Error('invalid strategy state')
    const changedBy = input.changedBy.trim()
    const reason = input.reason.trim()
    if (!changedBy || !reason || !input.batchId.trim()) throw new Error('changedBy, reason and batchId are required')
    const database = getDatabase()
    return database.transaction(() => {
      const select = database.prepare('SELECT * FROM strategy_runtime_controls WHERE strategy_key=?')
      const update = database.prepare(`UPDATE strategy_runtime_controls
        SET state=?, version=version+1, changed_by=?, reason=?, updated_at=? WHERE strategy_key=?`)
      const event = database.prepare(`INSERT INTO strategy_control_events (
        batch_id, strategy_key, previous_state, next_state, changed_by, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      const now = new Date().toISOString()
      // Validate the complete batch before its first update. The surrounding
      // transaction keeps a group operation all-or-nothing.
      for (const key of keys) {
        const current = select.get(key) as StrategyRuntimeControlRow | undefined
        if (!current) throw new Error(`strategy control is not initialized: ${key}`)
        const expectedVersion = input.expectedVersions?.[key]
        if (expectedVersion != null && current.version !== expectedVersion) {
          throw new Error(`strategy control version conflict: expected ${expectedVersion}, current ${current.version}`)
        }
      }
      for (const key of keys) {
        const current = select.get(key) as StrategyRuntimeControlRow | undefined
        if (!current) throw new Error(`strategy control is not initialized: ${key}`)
        if (current.state === input.state) continue
        update.run(input.state, changedBy, reason, now, key)
        event.run(input.batchId, key, current.state, input.state, changedBy, reason, now)
      }
      return keys.map((key) => select.get(key) as StrategyRuntimeControlRow)
    })()
  }

  recordSuppression(input: {
    eventKey: string
    strategyKey: string
    conditionId: string
    outcome: string
    signalAt: string
    reason: string
  }) {
    this.requireTable()
    return getDatabase().prepare(`INSERT OR IGNORE INTO strategy_control_suppressions (
      event_key, strategy_key, condition_id, outcome, signal_at, reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(input.eventKey, input.strategyKey, input.conditionId, input.outcome, input.signalAt, input.reason, new Date().toISOString())
      .changes === 1
  }
}

export const strategyRuntimeControlRepository = new StrategyRuntimeControlRepository()
