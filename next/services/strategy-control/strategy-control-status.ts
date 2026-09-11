import type { StrategyWorkerHeartbeatRow } from '@/database/repositories/strategy-runtime-control-repository'
import type { StrategyRuntimeState } from './strategy-catalog'

export type StrategyRuntimeConfirmationStatus =
  | 'confirmed'
  | 'syncing'
  | 'starting'
  | 'degraded'
  | 'failed'
  | 'stopping'
  | 'offline'
  | 'unknown'
  | 'duplicate'
  | 'misconfigured'

export function deriveStrategyRuntimeStatus(input: {
  desiredState: StrategyRuntimeState
  desiredVersion: number
  expectedWorkerId: string
  heartbeats: StrategyWorkerHeartbeatRow[]
  nowMs: number
  staleMs: number
}) {
  const ageFor = (heartbeat: StrategyWorkerHeartbeatRow) => input.nowMs - Date.parse(heartbeat.heartbeat_at)
  const ordered = [...input.heartbeats].sort((left, right) => Date.parse(right.heartbeat_at) - Date.parse(left.heartbeat_at))
  const active = ordered.filter((heartbeat) => {
    const age = ageFor(heartbeat)
    return Number.isFinite(age) && age >= 0 && age <= input.staleMs
      && heartbeat.lifecycle !== 'stopping' && heartbeat.lifecycle !== 'failed'
  })
  const latest = active[0] ?? ordered[0] ?? null
  const ageMs = latest ? ageFor(latest) : null
  const activeInstances = new Set(active.map((heartbeat) => heartbeat.instance_id)).size
  let status: StrategyRuntimeConfirmationStatus
  if (activeInstances > 1) status = 'duplicate'
  else if (!latest) status = 'unknown'
  else if (ageMs == null || !Number.isFinite(ageMs) || ageMs < 0 || ageMs > input.staleMs) status = 'offline'
  else if (latest.worker_id !== input.expectedWorkerId) status = 'misconfigured'
  else if (latest.lifecycle === 'failed') status = 'failed'
  else if (latest.lifecycle === 'stopping') status = 'stopping'
  else if (latest.lifecycle === 'degraded') status = 'degraded'
  else if (latest.lifecycle === 'starting') status = 'starting'
  else if (latest.observed_version === input.desiredVersion && latest.effective_state === input.desiredState) status = 'confirmed'
  else status = 'syncing'
  return { status, latest, ageMs, activeInstances }
}
