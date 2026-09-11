import assert from 'node:assert/strict'
import test from 'node:test'

import type { StrategyWorkerHeartbeatRow } from '@/database/repositories/strategy-runtime-control-repository'
import { deriveStrategyRuntimeStatus } from '@/services/strategy-control/strategy-control-status'

const NOW = Date.parse('2026-09-11T12:00:00.000Z')

function heartbeat(overrides: Partial<StrategyWorkerHeartbeatRow> = {}): StrategyWorkerHeartbeatRow {
  return {
    strategy_key: 'btc_50m_80c', worker_id: 'hourly', instance_id: 'one', pid: 123,
    lifecycle: 'running', effective_state: 'running', observed_version: 2,
    started_at: '2026-09-11T11:00:00.000Z', heartbeat_at: '2026-09-11T11:59:58.000Z', last_error: null,
    ...overrides,
  }
}

function status(heartbeats: StrategyWorkerHeartbeatRow[], desiredState: 'running' | 'paused' = 'running', desiredVersion = 2) {
  return deriveStrategyRuntimeStatus({ desiredState, desiredVersion, expectedWorkerId: 'hourly', heartbeats, nowMs: NOW, staleMs: 15_000 }).status
}

test('runtime confirmation requires matching state and version from a fresh running worker', () => {
  assert.equal(status([heartbeat()]), 'confirmed')
  assert.equal(status([heartbeat({ observed_version: 1 })]), 'syncing')
  assert.equal(status([heartbeat({ effective_state: 'paused' })]), 'syncing')
  assert.equal(status([heartbeat({ heartbeat_at: '2026-09-11T11:59:40.000Z' })]), 'offline')
})

test('worker lifecycle failures and duplicate live instances are never confirmed', () => {
  assert.equal(status([heartbeat({ lifecycle: 'starting' })]), 'starting')
  assert.equal(status([heartbeat({ lifecycle: 'degraded', effective_state: 'paused', observed_version: 0 })]), 'degraded')
  assert.equal(status([heartbeat({ lifecycle: 'failed' })]), 'failed')
  assert.equal(status([heartbeat(), heartbeat({ instance_id: 'two', pid: 456 })]), 'duplicate')
  assert.equal(status([heartbeat({ worker_id: 'wrong-worker' })]), 'misconfigured')
  assert.equal(status([]), 'unknown')
})
