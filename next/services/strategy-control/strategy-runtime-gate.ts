import { randomUUID } from 'node:crypto'

import { strategyRuntimeControlRepository, type StrategyWorkerLifecycle } from '@/database/repositories/strategy-runtime-control-repository'
import { strategyDefinition, type StrategyRuntimeState } from '@/services/strategy-control/strategy-catalog'

export type StrategyRuntimeGateSnapshot = {
  running: boolean
  version: number
  updatedAt: string
}

type Repository = Pick<typeof strategyRuntimeControlRepository,
  'ensureTable' | 'listForKeys' | 'upsertHeartbeats' | 'countFreshActiveInstances'>

/**
 * Per-worker in-memory gate. SQLite is touched only by the background control
 * refresh/heartbeat; signal and order hot paths perform one Map lookup.
 */
export class StrategyRuntimeGate {
  private readonly keys: readonly string[]
  private readonly workerId: string
  private readonly instanceId = randomUUID()
  private readonly startedAt = new Date().toISOString()
  private readonly repository: Repository
  private readonly refreshIntervalMs: number
  private readonly heartbeatIntervalMs: number
  private snapshotByKey = new Map<string, StrategyRuntimeGateSnapshot>()
  private lifecycle: StrategyWorkerLifecycle = 'starting'
  private lastError: string | null = null
  private lastHeartbeatAtMs = 0
  private timer: NodeJS.Timeout | null = null

  constructor(keys: readonly string[], options: {
    workerId?: string
    repository?: Repository
    refreshIntervalMs?: number
    heartbeatIntervalMs?: number
  } = {}) {
    this.keys = Array.from(new Set(keys))
    this.workerId = options.workerId?.trim() || 'unknown-live-worker'
    if (!this.keys.length) throw new Error('strategy runtime gate requires at least one key')
    for (const key of this.keys) {
      const definition = strategyDefinition(key)
      if (!definition) throw new Error(`strategy runtime gate received an unknown key: ${key}`)
      if (definition.worker !== this.workerId) throw new Error(`strategy ${key} belongs to ${definition.worker}, not ${this.workerId}`)
    }
    this.repository = options.repository ?? strategyRuntimeControlRepository
    this.refreshIntervalMs = options.refreshIntervalMs ?? 1_000
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 5_000
    if (!Number.isFinite(this.refreshIntervalMs) || this.refreshIntervalMs < 100) throw new Error('refreshIntervalMs must be at least 100ms')
    if (!Number.isFinite(this.heartbeatIntervalMs) || this.heartbeatIntervalMs < this.refreshIntervalMs) throw new Error('heartbeatIntervalMs must not be shorter than refreshIntervalMs')
  }

  start() {
    if (this.timer) return
    try {
      this.repository.ensureTable()
      this.refreshOrThrow()
      this.lifecycle = 'starting'
      this.writeHeartbeatOrThrow()
      this.timer = setInterval(() => this.tick(), this.refreshIntervalMs)
      this.timer.unref?.()
    } catch (error) {
      this.failClosed(error)
      this.lifecycle = 'failed'
      this.writeHeartbeatBestEffort()
      throw error
    }
  }

  markReady() {
    this.lifecycle = 'running'
    this.lastError = null
    this.writeHeartbeatOrThrow()
  }

  stop(reason = 'worker shutdown') {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.lifecycle = 'stopping'
    this.lastError = reason
    this.writeHeartbeatBestEffort()
  }

  fail(error: unknown) {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.failClosed(error)
    this.lifecycle = 'failed'
    this.writeHeartbeatBestEffort()
  }

  isRunning(strategyKey: string) {
    return this.lifecycle === 'running' && this.snapshotByKey.get(strategyKey)?.running === true
  }

  snapshot(strategyKey: string) {
    return this.snapshotByKey.get(strategyKey) ?? null
  }

  private refreshOrThrow() {
    const rows = this.repository.listForKeys(this.keys)
    const next = new Map(rows.map((row) => [row.strategy_key, {
      running: row.state === 'running', version: row.version, updatedAt: row.updated_at,
    }]))
    const missing = this.keys.filter((key) => !next.has(key))
    if (missing.length) throw new Error(`missing strategy runtime controls: ${missing.join(', ')}`)
    const changed = this.keys.some((key) => {
      const previous = this.snapshotByKey.get(key)
      const current = next.get(key)!
      return previous?.running !== current.running || previous.version !== current.version
    })
    this.snapshotByKey = next
    return changed
  }

  private tick() {
    try {
      const recovering = this.lifecycle === 'degraded'
      const changed = this.refreshOrThrow()
      if (recovering) {
        this.lifecycle = 'running'
        this.lastError = null
      }
      if (changed || recovering || Date.now() - this.lastHeartbeatAtMs >= this.heartbeatIntervalMs) {
        this.writeHeartbeatOrThrow()
      }
    } catch (error) {
      this.failClosed(error)
      this.writeHeartbeatBestEffort()
      console.error('[STRATEGY-CONTROL] refresh/heartbeat failed; all managed strategies paused in memory', error)
    }
  }

  private failClosed(error: unknown) {
    const updatedAt = new Date().toISOString()
    this.snapshotByKey = new Map(this.keys.map((key) => [key, { running: false, version: 0, updatedAt }]))
    this.lifecycle = 'degraded'
    this.lastError = error instanceof Error ? error.message : String(error)
  }

  private writeHeartbeatOrThrow() {
    const heartbeatAt = new Date().toISOString()
    this.repository.upsertHeartbeats({
      workerId: this.workerId,
      instanceId: this.instanceId,
      pid: process.pid,
      lifecycle: this.lifecycle,
      startedAt: this.startedAt,
      heartbeatAt,
      lastError: this.lastError,
      strategies: this.keys.map((strategyKey) => {
        const snapshot = this.snapshotByKey.get(strategyKey)
        return {
          strategyKey,
          state: snapshot?.running === true ? 'running' : 'paused' as StrategyRuntimeState,
          version: snapshot?.version ?? 0,
        }
      }),
    })
    const cutoffIso = new Date(Date.now() - 15_000).toISOString()
    const counts = this.repository.countFreshActiveInstances(this.keys, cutoffIso)
    const duplicates = this.keys.filter((key) => (counts.get(key) ?? 0) > 1)
    if (duplicates.length) throw new Error(`duplicate live worker instances detected for: ${duplicates.join(', ')}`)
    this.lastHeartbeatAtMs = Date.now()
  }

  private writeHeartbeatBestEffort() {
    try {
      this.writeHeartbeatOrThrow()
    } catch (error) {
      console.error('[STRATEGY-CONTROL] could not persist worker lifecycle', error)
    }
  }
}
