import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'

import { strategyRuntimeControlRepository } from '@/database/repositories/strategy-runtime-control-repository'
import { CRYPTO_STRATEGY_CATALOG, type StrategyRuntimeState } from '@/services/strategy-control/strategy-catalog'
import { assertSafeToEnable } from '@/services/strategy-control/strategy-control-authorization'
import { deriveStrategyRuntimeStatus } from '@/services/strategy-control/strategy-control-status'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const HEARTBEAT_STALE_MS = 15_000

function controls() {
  const rows = new Map(strategyRuntimeControlRepository.list().map((row) => [row.strategy_key, row]))
  const heartbeatsByKey = new Map<string, ReturnType<typeof strategyRuntimeControlRepository.listHeartbeats>>()
  for (const heartbeat of strategyRuntimeControlRepository.listHeartbeats()) {
    const current = heartbeatsByKey.get(heartbeat.strategy_key) ?? []
    current.push(heartbeat)
    heartbeatsByKey.set(heartbeat.strategy_key, current)
  }
  const now = Date.now()
  return CRYPTO_STRATEGY_CATALOG.map((strategy) => {
    const row = rows.get(strategy.key)
    const desiredState = row?.state ?? 'paused'
    const heartbeats = heartbeatsByKey.get(strategy.key) ?? []
    const runtime = deriveStrategyRuntimeStatus({
      desiredState, desiredVersion: row?.version ?? 0, expectedWorkerId: strategy.worker,
      heartbeats, nowMs: now, staleMs: HEARTBEAT_STALE_MS,
    })
    const { latest, ageMs, activeInstances } = runtime
    return {
      ...strategy,
      desiredState,
      version: row?.version ?? 0,
      changedBy: row?.changed_by ?? null,
      reason: row?.reason ?? null,
      updatedAt: row?.updated_at ?? null,
      runtime: {
        status: runtime.status,
        acknowledged: runtime.status === 'confirmed',
        workerId: latest?.worker_id ?? strategy.worker,
        instanceId: latest?.instance_id ?? null,
        pid: latest?.pid ?? null,
        lifecycle: latest?.lifecycle ?? null,
        effectiveState: latest?.effective_state ?? null,
        observedVersion: latest?.observed_version ?? null,
        heartbeatAt: latest?.heartbeat_at ?? null,
        heartbeatAgeSeconds: ageMs == null || !Number.isFinite(ageMs) ? null : Math.max(0, Math.floor(ageMs / 1_000)),
        lastError: latest?.last_error ?? null,
        activeInstances,
      },
    }
  })
}

export async function GET() {
  try {
    return NextResponse.json({
      success: true,
      controls: controls(),
      writeEnabled: process.env.CRYPTO_STRATEGY_CONTROL_API_ENABLED?.trim().toLowerCase() === 'true',
    })
  } catch (error) {
    return NextResponse.json({ success: false, error: error instanceof Error ? error.message : '无法读取策略控制状态' }, { status: 503 })
  }
}

export async function PATCH(request: Request) {
  try {
    if (process.env.CRYPTO_STRATEGY_CONTROL_API_ENABLED?.trim().toLowerCase() !== 'true') {
      return NextResponse.json({ success: false, error: '策略控制 API 未启用' }, { status: 403 })
    }
    const origin = request.headers.get('origin')
    const host = request.headers.get('host')
    if (!origin || !host || new URL(origin).host !== host) {
      return NextResponse.json({ success: false, error: '策略控制请求来源无效' }, { status: 403 })
    }
    const body = await request.json() as {
      strategyKeys?: unknown
      state?: unknown
      changedBy?: unknown
      reason?: unknown
      expectedVersions?: unknown
    }
    const strategyKeys = Array.isArray(body.strategyKeys)
      ? body.strategyKeys.filter((key): key is string => typeof key === 'string' && Boolean(key.trim()))
      : []
    const state = body.state as StrategyRuntimeState
    const changedBy = typeof body.changedBy === 'string' ? body.changedBy.trim() : ''
    const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
    const expectedVersions = body.expectedVersions != null && typeof body.expectedVersions === 'object' && !Array.isArray(body.expectedVersions)
      ? body.expectedVersions as Record<string, unknown>
      : null
    const versions = expectedVersions && Object.fromEntries(strategyKeys.map((key) => [key, expectedVersions[key]]))
    const validVersions = versions != null && Object.values(versions).every((version) => Number.isInteger(version) && (version as number) >= 1)
    // A stale UI must never block the safer operation. Enabling, on the other
    // hand, requires the exact version that was observed with the safe-pause
    // acknowledgement so it cannot race a newer control change.
    if (!strategyKeys.length || (state !== 'running' && state !== 'paused') || !changedBy || !reason || (state === 'running' && !validVersions)) {
      return NextResponse.json({ success: false, error: 'strategyKeys、state、changedBy、reason 和 expectedVersions 参数无效' }, { status: 400 })
    }
    if (state === 'running') assertSafeToEnable(controls(), strategyKeys)
    const updated = strategyRuntimeControlRepository.setStates({
      strategyKeys, state, changedBy, reason, batchId: randomUUID(),
      expectedVersions: state === 'running' ? versions as Record<string, number> : undefined,
    })
    return NextResponse.json({ success: true, updated, controls: controls() })
  } catch (error) {
    const message = error instanceof Error ? error.message : '策略控制更新失败'
    const status = /version conflict|cannot be enabled/i.test(message) ? 409 : /invalid|unknown|无效/i.test(message) ? 400 : 500
    console.error('[CRYPTO-STRATEGIES][CONTROL] update failed', error)
    return NextResponse.json({ success: false, error: message }, { status })
  }
}
