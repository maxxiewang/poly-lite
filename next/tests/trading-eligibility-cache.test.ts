import assert from 'node:assert/strict'
import test from 'node:test'

import { TradingEligibilityCache } from '../services/polymarket/trading-eligibility-cache'

test('preflight caches eligibility and signal reads never wait for network I/O', async () => {
  let now = 1_000
  let calls = 0
  const gate = new TradingEligibilityCache(async () => { calls += 1; return true }, () => now, 5_000)

  await gate.preflight()
  assert.equal(gate.canSubmit(), true)
  assert.equal(calls, 1)

  // This represents the signal path: it only reads the already verified state.
  assert.equal(gate.canSubmit(), true)
  assert.equal(calls, 1)

  now += 5_001
  gate.refreshInBackground()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 2)
})
