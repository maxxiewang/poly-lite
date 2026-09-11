import { strategyRuntimeControlRepository } from '@/database/repositories/strategy-runtime-control-repository'

export type StrategyRuntimeGateSnapshot = {
  running: boolean
  version: number
  updatedAt: string
}

type Repository = Pick<typeof strategyRuntimeControlRepository, 'ensureTable' | 'listForKeys'>

/**
 * A per-worker in-memory gate. SQLite is read only by the background refresh;
 * signal and order hot paths perform a Map lookup without I/O.
 */
export class StrategyRuntimeGate {
  private readonly keys: readonly string[]
  private readonly repository: Repository
  private readonly refreshIntervalMs: number
  private snapshotByKey = new Map<string, StrategyRuntimeGateSnapshot>()
  private timer: NodeJS.Timeout | null = null

  constructor(keys: readonly string[], options: { repository?: Repository; refreshIntervalMs?: number } = {}) {
    this.keys = Array.from(new Set(keys))
    if (!this.keys.length) throw new Error('strategy runtime gate requires at least one key')
    this.repository = options.repository ?? strategyRuntimeControlRepository
    this.refreshIntervalMs = options.refreshIntervalMs ?? 1_000
    if (!Number.isFinite(this.refreshIntervalMs) || this.refreshIntervalMs < 100) throw new Error('refreshIntervalMs must be at least 100ms')
  }

  start() {
    if (this.timer) return
    this.repository.ensureTable()
    this.refreshOrThrow()
    this.timer = setInterval(() => this.refreshFailClosed(), this.refreshIntervalMs)
    this.timer.unref?.()
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  isRunning(strategyKey: string) {
    return this.snapshotByKey.get(strategyKey)?.running === true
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
    this.snapshotByKey = next
  }

  private refreshFailClosed() {
    try {
      this.refreshOrThrow()
    } catch (error) {
      const updatedAt = new Date().toISOString()
      this.snapshotByKey = new Map(this.keys.map((key) => [key, { running: false, version: 0, updatedAt }]))
      console.error('[STRATEGY-CONTROL] refresh failed; all managed strategies paused in memory', error)
    }
  }
}
