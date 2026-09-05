import { createHash } from 'node:crypto'
import type { ModelAgreementSignalRow } from '@/database/repositories/model-agreement-trader-repository'
import type { WeatherAgentAudit, WeatherAgentTask } from '@/services/weather-agent/weather-agent-client'
import { supportsWeatherAgent } from '@/services/weather-agent/stations'
import { parseTemperatureBucket } from '@/services/metar-trader/metar-temperature-state'

// v2 deliberately separates a stable analysis task identity from live source
// updates. v1 put mutable TAF/model values into this key, turning a fast
// failing provider into an unbounded stream of paid tasks.
export const ENTRY_REVIEW_POLICY = 'weather-entry-v2'
export const REVIEW_TTL_MS = 20 * 60_000
export const REVIEW_DEADLINE_MS = 20 * 60_000
export const REVIEW_POLL_MS = 5_000
export const REVIEW_TRANSPORT_RECOVERY_MS = 60_000
// Also enforced transactionally before first POST, across all signal IDs and
// review rounds for the same station/local date/strict Celsius threshold.
// Supersession, failure and uncertain POST outcomes do not reset this slot.
export const REVIEW_MAX_AUTOMATIC_TASKS = 1
// A service restart is an infrastructure interruption, not a second weather
// opinion. One replacement request is permitted for that narrow case only.
export const REVIEW_MAX_INFRASTRUCTURE_RECOVERIES = 1

/**
 * The weather question is intentionally independent of a volatile token or
 * momentary book quote.  It is the key used when reusing a completed result
 * for another signal concerning the identical airport-day-threshold event.
 */
export function entryAssessmentKey(signal: Pick<ModelAgreementSignalRow, 'station_icao' | 'local_date' | 'target_temperature_c'>) {
  return createHash('sha256').update(JSON.stringify([
    signal.station_icao, signal.local_date, signal.target_temperature_c,
  ])).digest('hex')
}

export function entryReviewKey(signal: ModelAgreementSignalRow) {
  // A task investigates a fixed strict threshold question. It must survive
  // normal source refreshes while it is queued/running for minutes.
  return createHash('sha256').update(JSON.stringify([
    ENTRY_REVIEW_POLICY, signal.signal_key, signal.station_icao, signal.local_date,
    signal.strategy_version, signal.execution_side, signal.execution_asset_id,
    signal.yes_asset_id, signal.bucket_label, signal.target_temperature_c,
  ])).digest('hex')
}

export function entryEvidenceKey(signal: ModelAgreementSignalRow) {
  // This remains strict at order time, but never creates a second task while
  // the first is still running or has failed.
  return createHash('sha256').update(JSON.stringify([
    signal.station_icao, signal.local_date, signal.target_temperature_c,
    signal.wu_rounded_temperature_c, signal.taf_temperature_c,
    signal.taf_snapshot_id, signal.taf_issue_time_utc, signal.model_rounded_temperature_c, signal.model_prediction_route,
  ])).digest('hex')
}

export function entryReviewUnsupportedReason(signal: ModelAgreementSignalRow) {
  if (!supportsWeatherAgent(signal.station_icao)) return 'weather_agent_station_unsupported'
  const bucket = parseTemperatureBucket(signal.bucket_label)
  if (signal.execution_side !== 'NO' || !bucket || bucket.unit !== 'C' || bucket.kind !== 'exact'
    || !Number.isInteger(signal.target_temperature_c) || bucket.lowerInclusive !== signal.target_temperature_c
    || bucket.upperExclusive !== signal.target_temperature_c + 1) return 'weather_agent_bucket_contract_unsupported'
  return null
}

export function validateEntryTask(task: WeatherAgentTask, requestId: string, signal: ModelAgreementSignalRow, taskId?: string | null) {
  if (!task || !task.task_id || task.request_id !== requestId || (taskId && task.task_id !== taskId)
    || task.station !== signal.station_icao || task.threshold_c !== signal.target_temperature_c
    || !['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED'].includes(task.status)) throw new Error('weather_task_contract_mismatch')
  if (task.status === 'COMPLETED' && !['YES', 'NO', 'WAIT'].includes(task.decision ?? '')) throw new Error('weather_task_decision_invalid')
}

export function entryAuditFailure(audit: WeatherAgentAudit, task: WeatherAgentTask, signal: ModelAgreementSignalRow, now: number) {
  if (!audit || audit.task_id !== task.task_id || audit.request_id !== task.request_id
    || audit.station !== signal.station_icao || audit.local_date !== signal.local_date
    || audit.threshold_c !== signal.target_temperature_c || audit.operator !== '>'
    || audit.required_reported_temperature_c !== signal.target_temperature_c + 1) return 'weather_audit_contract_mismatch'
  const asOf = Date.parse(audit.as_of)
  if (!Number.isFinite(asOf) || asOf > now || asOf + REVIEW_TTL_MS <= now) return 'weather_audit_stale_or_future'
  if (task.decision === 'YES' && (audit.answer !== 'YES' || audit.publication_status !== 'RELEASED'
    || !['MEDIUM', 'HIGH'].includes(audit.predictability)
    || !Array.isArray(audit.publication_failures) || audit.publication_failures.length)) return 'weather_audit_not_released_yes'
  return null
}
