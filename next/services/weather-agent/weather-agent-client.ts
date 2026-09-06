export type WeatherAgentTaskStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED'
export type WeatherAgentDecision = 'YES' | 'NO' | 'WAIT'
export type WeatherAgentModelProfile = 'flash' | 'tencent_pro'
export type WeatherAgentConfidence = 'LOW' | 'MEDIUM' | 'HIGH'

export type WeatherAgentTask = {
  model_profile?: WeatherAgentModelProfile
  task_id: string
  request_id: string
  station: string
  threshold_c: number
  status: WeatherAgentTaskStatus
  created_at: string
  started_at: string | null
  completed_at: string | null
  decision: WeatherAgentDecision | null
  confidence: WeatherAgentConfidence | null
  reason: string | null
  retry_after_seconds: number | null
  error: { code: string; message: string } | null
  status_url: string
}

export type WeatherAgentEvidenceReference = {
  evidence_id: string
  source_group: string
  role: string
  summary: string
  observed_at?: string | null
  available_at?: string | null
  facts?: { label: string; value: string }[]
}

export type WeatherAgentAudit = {
  request_id: string
  task_id: string
  station: string
  local_date: string
  as_of: string
  threshold_c: number
  operator: '>'
  required_reported_temperature_c: number
  answer: 'YES' | 'NO' | null
  verdict: string
  predictability: WeatherAgentConfidence
  publication_status: 'RELEASED' | 'WITHHELD'
  decision_reason: string
  publication_reason: string
  publication_checks: string[]
  publication_failures: string[]
  supporting_evidence: WeatherAgentEvidenceReference[]
  counter_evidence: WeatherAgentEvidenceReference[]
  watch_conditions: string[]
  invalidation_conditions: string[]
  station_policy_version: string
  case_file_version: string
  decision_strategy_version: string
  model_name: string
  investigation_id: string
  duration_seconds: number
  settlement_status: 'PENDING'
  research_audit?: {
    protocol_version: string
    reliability_status: 'NOT_EVALUATED'
    diagnosis: {
      observed_evolution: string
      supporting_evidence_ids: string[]
      competing_explanations: string[]
      unresolved_questions: string[]
      stop_reason: string
    }
    answers: {
      request: { query: string; question: string; hypothesis: string; expected_support: string; expected_counter: string }
      status: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE'
      evidence_ids: string[]
      facts: Record<string, unknown>[]
      limitations: string[]
    }[]
    forecast_comparison: Record<string, unknown>
    observation_context: Record<string, unknown>
    limitations: string[]
  } | null
  scientific_assessments?: {
    name: string; status: string; finding: string
    supporting_evidence_ids: string[]; counter_evidence_ids: string[]; missing_evidence: string[]
  }[]
  threshold_reasoning?: {
    decisive_evidence_ids: string[]
    observed_process: string
    remaining_warming_argument: string
    forecast_role: string
    forecast_comparison: string
    strongest_counterargument_response: string
    unresolved_assumptions: string[]
  } | null
}

export type FuseDecisionAction = 'exit' | 'hold'

export type FuseDecision = {
  action: FuseDecisionAction
  reason: string
  recheck_in_minutes: number | null
}

export type CityFuseDecisionAction = 'fuse' | 'pass'

export type CityFuseDecision = {
  action: CityFuseDecisionAction
  reason: string
  recheck_in_minutes: number | null
}

export type FuseSpeciContext = {
  speci_count: number
  count_threshold: number
  is_bucket_shift: boolean
  previous_prediction_c: number | null
  current_prediction_c: number | null
  trigger_type: string
  latest_report: string
  /** Deterministic trigger category; Agent must not infer or rewrite it. */
  risk_type?: 'speci_impact' | 'abnormal_weather' | 'signal_condition_invalidated'
  trigger_reason?: string | null
  frozen_facts?: Record<string, unknown>
}

export type CityFuseDecisionRequest = {
  request_id: string
  station: string
  city_name: string
  local_date: string
  speci: FuseSpeciContext
}

export type FuseDecisionRequest = {
  request_id: string
  station: string
  city_name: string
  local_date: string
  position: {
    asset_id: string
    bucket_label: string
    size: number
    average_price: number
    current_price: number
    expires_at: string | null
  }
  market: {
    best_bid: number | null
    best_ask: number | null
    fused: boolean
  }
  speci: FuseSpeciContext
}

export type WeatherAgentFailureAudit = {
  investigation_id: string
  station: string
  as_of: string
  started_at: string
  completed_at: string | null
  status: 'FAILED'
  error_type: string
  failed_stage: string | null
  failure_code: string | null
  failure_details: string[]
  max_tool_calls: number
  initial_evidence_ids: string[]
  final_evidence_ids: string[]
  unresolved_questions: string[]
  tool_calls: Array<{
    call_id: string
    tool_name: string
    started_at: string
    finished_at: string
    status: string
    consumes_budget: boolean
    arguments: Record<string, unknown>
    added_evidence_ids: string[]
    error_type: string | null
    error_details?: string[]
  }>
}

type RequestOptions = {
  method?: 'GET' | 'POST'
  body?: unknown
  timeoutMs?: number
}

export class WeatherAgentHttpError extends Error {
  constructor(message: string, public readonly status: number) { super(message) }
}

function weatherAgentUrl() {
  return (process.env.WEATHER_AGENT_URL?.trim() || 'http://127.0.0.1:8088').replace(/\/+$/, '')
}

async function requestWeatherAgent<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(new Error('Weather Agent request timed out')), options.timeoutMs ?? 15_000)
  try {
    const response = await fetch(`${weatherAgentUrl()}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(process.env.WEATHER_AGENT_API_KEY
          ? { Authorization: `Bearer ${process.env.WEATHER_AGENT_API_KEY}` }
          : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
      signal: controller.signal,
    })
    const text = await response.text()
    let payload: unknown
    try {
      payload = text ? JSON.parse(text) : null
    } catch {
      throw new Error(`Weather Agent returned non-JSON HTTP ${response.status}`)
    }
    if (!response.ok) {
      const detail = payload && typeof payload === 'object' && 'detail' in payload
        ? (payload as { detail?: unknown }).detail
        : null
      const message = detail && typeof detail === 'object' && 'message' in detail
        ? String((detail as { message: unknown }).message)
        : typeof detail === 'string'
          ? detail
          : `Weather Agent returned HTTP ${response.status}`
      throw new WeatherAgentHttpError(message, response.status)
    }
    return payload as T
  } finally {
    clearTimeout(timeout)
  }
}

export function submitWeatherAgentTask(input: { request_id: string; station: string; threshold_c: number; model_profile?: WeatherAgentModelProfile }) {
  return requestWeatherAgent<WeatherAgentTask>('/v1/weather/tasks', { method: 'POST', body: input })
}

export function listWeatherAgentTasks(options: { station?: string; status?: WeatherAgentTaskStatus; limit?: number; offset?: number } = {}) {
  const params = new URLSearchParams()
  if (options.station) params.set('station', options.station)
  if (options.status) params.set('status', options.status)
  params.set('limit', String(options.limit ?? 100))
  if (options.offset !== undefined) params.set('offset', String(options.offset))
  return requestWeatherAgent<WeatherAgentTask[]>(`/v1/weather/tasks?${params.toString()}`)
}

export function getWeatherAgentTask(taskId: string) {
  return requestWeatherAgent<WeatherAgentTask>(`/v1/weather/tasks/${encodeURIComponent(taskId)}`)
}

export function getWeatherAgentAudit(taskId: string) {
  return requestWeatherAgent<WeatherAgentAudit>(`/v1/weather/tasks/${encodeURIComponent(taskId)}/audit`)
}

export function getWeatherAgentFailureAudit(taskId: string) {
  return requestWeatherAgent<WeatherAgentFailureAudit>(`/v1/weather/tasks/${encodeURIComponent(taskId)}/failure-audit`)
}

export function submitFuseDecision(input: FuseDecisionRequest) {
  // The weather-agent already performs bounded reconnect retries before failing
  // safe to exit, so give it enough time to finish rather than aborting early.
  const fuseDecisionTimeoutMs = Number(process.env.WEATHER_AGENT_FUSE_DECISION_TIMEOUT_MS ?? 120_000)
  return requestWeatherAgent<FuseDecision>('/v1/fuse/decisions', {
    method: 'POST',
    body: input,
    timeoutMs: Number.isFinite(fuseDecisionTimeoutMs) ? fuseDecisionTimeoutMs : 120_000,
  })
}

export function submitCityFuseDecision(input: CityFuseDecisionRequest) {
  const fuseDecisionTimeoutMs = Number(process.env.WEATHER_AGENT_FUSE_DECISION_TIMEOUT_MS ?? 120_000)
  return requestWeatherAgent<CityFuseDecision>('/v1/fuse/city-decisions', {
    method: 'POST',
    body: input,
    timeoutMs: Number.isFinite(fuseDecisionTimeoutMs) ? fuseDecisionTimeoutMs : 120_000,
  })
}
