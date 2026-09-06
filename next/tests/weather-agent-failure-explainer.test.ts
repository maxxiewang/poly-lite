import assert from 'node:assert/strict'
import test from 'node:test'

import { explainWeatherAgentFailure } from '@/services/weather-agent/failure-explainer'
import type { WeatherAgentFailureAudit } from '@/services/weather-agent/weather-agent-client'

const base: WeatherAgentFailureAudit = {
  investigation_id: 'offline', station: 'ZHHH', as_of: '2026-09-06T06:06:53Z',
  started_at: '2026-09-06T06:06:53Z', completed_at: '2026-09-06T06:06:54Z',
  status: 'FAILED', error_type: 'HTTPStatusError', failed_stage: 'initial_evidence',
  failure_code: null, failure_details: [], max_tool_calls: 6,
  initial_evidence_ids: [], final_evidence_ids: [], unresolved_questions: [], tool_calls: [],
}

test('explains AWC initial-evidence 429 as supplier failure before model work', () => {
  const explanation = explainWeatherAgentFailure({
    ...base,
    failure_details: ['HTTPStatusError: retryable AWC HTTP 429', 'HTTP status=429'],
  })

  assert.equal(explanation.category, 'supplier')
  assert.match(explanation.headline, /模型和后续工具均未开始/)
  assert.match(explanation.explanation, /冻结证据为 0 条/)
})

test('explains model contract mismatch without treating it as a weather conclusion', () => {
  const explanation = explainWeatherAgentFailure({
    ...base,
    error_type: 'ModelBehaviorError', failed_stage: 'scientific_investigation',
    failure_details: ['ModelBehaviorError: output_contract_mismatch; raw model output omitted'],
  })

  assert.equal(explanation.category, 'model_protocol')
  assert.match(explanation.explanation, /未被采纳为天气结论/)
})

test('explains immutable evidence conflict separately from supplier and model errors', () => {
  const explanation = explainWeatherAgentFailure({
    ...base,
    error_type: 'ValueError', failed_stage: 'configured_evidence_prefetch',
    failure_details: ['ValueError: conflicting ledger evidence: surface-radiation:test'],
  })

  assert.equal(explanation.category, 'evidence_integrity')
  assert.match(explanation.headline, /账本拒绝覆盖/)
})
