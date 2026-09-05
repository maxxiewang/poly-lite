import { modelAgreementTraderRepository, type ModelAgreementSignalRow } from '@/database/repositories/model-agreement-trader-repository'
import { weatherEntryReviewRepository as reviews, type EntryReview } from '@/database/repositories/weather-entry-review-repository'
import { getWeatherAgentAudit, getWeatherAgentFailureAudit, getWeatherAgentTask, submitWeatherAgentTask, WeatherAgentHttpError } from '@/services/weather-agent/weather-agent-client'
import { entryAuditFailure, entryEvidenceKey, entryReviewKey, entryReviewUnsupportedReason, REVIEW_DEADLINE_MS, REVIEW_EVIDENCE_RECHECK_COOLDOWN_MS, REVIEW_MAX_ATTEMPTS, REVIEW_POLL_MS, REVIEW_TTL_MS, REVIEW_TRANSPORT_RECOVERY_MS, REVIEW_WAIT_MIN_RETRY_MS, validateEntryTask } from './weather-entry-policy'

const api = { submit: submitWeatherAgentTask, task: getWeatherAgentTask, audit: getWeatherAgentAudit, failureAudit: getWeatherAgentFailureAudit }

export class WeatherEntryReviewService {
  private inFlight = new Map<number, Promise<void>>()
  constructor(private client = api, private clock = Date.now) {}

  ensure(signal: ModelAgreementSignalRow) {
    const now = this.clock()
    const key = entryReviewKey(signal)
    let row = reviews.latest(signal.id)
    let attempt = 1
    if (row && !row.revoked_at_ms && row.review_key === key) {
      if (row.status === 'APPROVED' && (row.expires_at_ms ?? 0) <= now) {
        reviews.revoke(signal.id, 'approval_expired', now)
      } else if (row.status === 'APPROVED' && entryEvidenceKey(JSON.parse(row.input_json) as ModelAgreementSignalRow) !== entryEvidenceKey(signal)) {
        // Source movement blocks use of this approval immediately. Rate-limit
        // a replacement investigation rather than restarting on every tick.
        if (now - row.updated_at_ms < REVIEW_EVIDENCE_RECHECK_COOLDOWN_MS) return row
        reviews.revoke(signal.id, 'post_approval_evidence_changed', now)
      } else if (row.status === 'WAIT' && row.attempt < REVIEW_MAX_ATTEMPTS && row.next_poll_at_ms <= now) {
        attempt = row.attempt + 1
        reviews.revoke(signal.id, 'wait_retry_after_elapsed', now)
      } else {
        // FAILED is terminal for this threshold candidate. A provider outage,
        // invalid credential or workflow bug must be repaired, not amplified
        // into a new task every worker tick.
        this.dispatch(row)
        return row
      }
    } else if (row && !row.revoked_at_ms) {
      reviews.revoke(signal.id, 'material_input_changed', now)
    }
    row = reviews.create(signal, key, attempt, now, entryReviewUnsupportedReason(signal))
    this.dispatch(row)
    return row
  }

  approval(signal: ModelAgreementSignalRow): EntryReview | undefined {
    const row = reviews.latest(signal.id)
    if (entryReviewUnsupportedReason(signal) || !row || row.revoked_at_ms || row.review_key !== entryReviewKey(signal)
      || row.status !== 'APPROVED' || (row.expires_at_ms ?? 0) <= this.clock()) return undefined
    return row
  }

  // Called without awaiting model completion. Also drains superseded tasks so
  // they don't occupy the two global investigation slots indefinitely.
  pump() {
    for (const row of reviews.pending()) this.dispatch(row)
  }

  private dispatch(row: EntryReview) {
    if (this.inFlight.has(row.id) || this.inFlight.size >= 2) return
    const claimed = reviews.claimPoll(row.id, this.clock())
    if (!claimed) return
    const work = this.advance(claimed).catch(error => {
      console.error(`[WEATHER-ENTRY] review=${row.id} persistence failure`, error)
    }).finally(() => this.inFlight.delete(row.id))
    this.inFlight.set(row.id, work)
  }

  // Allows deterministic offline tests / orderly shutdown to drain HTTP calls,
  // not the minutes-long remote analysis.
  async drain() { await Promise.all(this.inFlight.values()) }

  private async advance(row: EntryReview) {
    const now = this.clock()
    const signal = JSON.parse(row.input_json) as ModelAgreementSignalRow
    if (now >= (row.submitted_at_ms ?? now) + REVIEW_DEADLINE_MS) {
      row.status = 'FAILED'
      row.reason = 'weather_task_deadline_exceeded'
      row.next_poll_at_ms = Number.MAX_SAFE_INTEGER
      row.updated_at_ms = now
      reviews.save(row)
      return
    }
    if (row.revoked_at_ms && !row.task_id) {
      // An uncertain POST may never have reached Python. Once superseded, do
      // not accidentally create a new paid task by replaying it. Retain the
      // slot until the deadline because the original task may still be running.
      row.reason = 'superseded_with_unknown_task_identity'
      row.next_poll_at_ms = (row.submitted_at_ms ?? now) + REVIEW_DEADLINE_MS
      row.updated_at_ms = now
      reviews.save(row)
      return
    }
    try {
      const task = row.task_id ? await this.client.task(row.task_id) : await this.client.submit({
        request_id: row.request_id, station: signal.station_icao, threshold_c: signal.target_temperature_c,
      })
      row.task_json = JSON.stringify(task)
      validateEntryTask(task, row.request_id, signal, row.task_id)
      row.task_id = task.task_id
      row.reason = task.reason
      row.status = 'RUNNING'
      row.next_poll_at_ms = this.clock() + 45_000
      // Persist task identity before fetching the separate, possibly slow audit.
      row.updated_at_ms = this.clock()
      reviews.save(row)
      row.next_poll_at_ms = this.clock() + REVIEW_POLL_MS
      if (task.status === 'FAILED') {
        row.status = 'FAILED'
        row.reason = task.error ? `${task.error.code}: ${task.error.message}` : 'weather_task_failed'
        row.next_poll_at_ms = Number.MAX_SAFE_INTEGER
        try { row.audit_json = JSON.stringify(await this.client.failureAudit(task.task_id)) } catch { /* Task error remains auditable. */ }
      } else if (task.status === 'COMPLETED') {
        const audit = await this.client.audit(task.task_id)
        row.audit_json = JSON.stringify(audit)
        const failure = entryAuditFailure(audit, task, signal, this.clock())
        row.reason = failure ?? task.reason
        row.status = failure ? 'FAILED' : task.decision === 'YES' ? 'APPROVED' : task.decision === 'NO' ? 'REJECTED' : 'WAIT'
        row.expires_at_ms = row.status === 'APPROVED' ? Math.min(Date.parse(audit.as_of) + REVIEW_TTL_MS, Date.parse(signal.expires_at)) : null
        const retrySeconds = task.retry_after_seconds
        row.next_poll_at_ms = row.status === 'WAIT' && Number.isFinite(retrySeconds)
          ? this.clock() + Math.max(REVIEW_WAIT_MIN_RETRY_MS, Math.max(0, retrySeconds!) * 1_000)
          : Number.MAX_SAFE_INTEGER
      }
    } catch (error) {
      // Unknown POST outcome: recover with exactly the same request_id. Never
      // generate a new paid analysis just because the HTTP response was lost.
      row.reason = error instanceof Error ? error.message : String(error)
      if ((error instanceof WeatherAgentHttpError && [400, 401, 403, 404, 409, 422].includes(error.status))
        || row.reason.startsWith('weather_task_contract_') || row.reason === 'weather_task_decision_invalid') {
        row.status = 'FAILED'
        // Permanent errors don't auto retry; preserve the exact request for audit.
        row.next_poll_at_ms = Number.MAX_SAFE_INTEGER
      } else {
        // Only an indeterminate transport response is recovered, with the
        // same request_id. This never schedules a new analysis task.
        row.next_poll_at_ms = this.clock() + REVIEW_TRANSPORT_RECOVERY_MS
      }
    }
    row.updated_at_ms = this.clock()
    reviews.save(row)
    const current = modelAgreementTraderRepository.getSignal(row.signal_id)
    if (current && ['armed', 'gtd_live'].includes(current.status)) {
      const latest = reviews.latest(current.id)
      if (latest?.id === row.id && !latest.revoked_at_ms && latest.review_key === entryReviewKey(current)) {
        modelAgreementTraderRepository.updateSignal(current.id, {
          monitorNotificationReason: `Weather Agent #${row.id} 第${row.round}轮 ${row.status}：${row.reason ?? '等待分析完成'}`,
        })
      }
    }
  }
}

export const weatherEntryReview = new WeatherEntryReviewService()
