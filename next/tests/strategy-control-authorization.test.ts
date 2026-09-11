import assert from 'node:assert/strict'
import test from 'node:test'

import { assertSafeToEnable, type StrategyControlAuthorizationView } from '@/services/strategy-control/strategy-control-authorization'

function control(overrides: Partial<StrategyControlAuthorizationView> = {}): StrategyControlAuthorizationView {
  return {
    key: 'btc_50m_80c',
    desiredState: 'paused',
    runtime: { status: 'confirmed', effectiveState: 'paused' },
    ...overrides,
  }
}

test('enable authorization requires every requested strategy to have a Worker-confirmed pause', () => {
  assert.doesNotThrow(() => assertSafeToEnable([control()], ['btc_50m_80c']))
  assert.throws(() => assertSafeToEnable([control({ desiredState: 'running' })], ['btc_50m_80c']), /cannot be enabled/i)
  assert.throws(() => assertSafeToEnable([control({ runtime: { status: 'syncing', effectiveState: 'paused' } })], ['btc_50m_80c']), /cannot be enabled/i)
  assert.throws(() => assertSafeToEnable([control({ runtime: { status: 'confirmed', effectiveState: 'running' } })], ['btc_50m_80c']), /cannot be enabled/i)
  assert.throws(() => assertSafeToEnable([control()], ['not-in-catalog']), /unknown strategy/i)
})

test('a mixed group is rejected rather than partially enabled', () => {
  assert.throws(() => assertSafeToEnable([
    control(),
    control({ key: 'eth_47m_80c', runtime: { status: 'starting', effectiveState: 'paused' } }),
  ], ['btc_50m_80c', 'eth_47m_80c']), /cannot be enabled/i)
})
