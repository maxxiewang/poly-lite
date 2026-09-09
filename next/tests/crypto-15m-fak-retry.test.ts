import assert from 'node:assert/strict'
import test from 'node:test'

import { isDefinitiveCLOBRejection, isRetryAskInRange } from '../services/crypto-15m/crypto-15m-threshold-service'

test('15m retry accepts only definite CLOB rejections and a 50-80c fresh ask', () => {
  assert.equal(isDefinitiveCLOBRejection({ status: 400 }), true)
  assert.equal(isDefinitiveCLOBRejection({ status: 422 }), true)
  assert.equal(isDefinitiveCLOBRejection({ status: 500 }), false)
  assert.equal(isDefinitiveCLOBRejection(new Error('timeout')), false)
  assert.equal(isRetryAskInRange(.50, .50, .80), true)
  assert.equal(isRetryAskInRange(.80, .50, .80), true)
  assert.equal(isRetryAskInRange(.499, .50, .80), false)
  assert.equal(isRetryAskInRange(.801, .50, .80), false)
  assert.equal(isRetryAskInRange(null, .50, .80), false)
})
