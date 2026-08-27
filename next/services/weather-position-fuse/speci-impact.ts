import type { WeatherModelInferenceRow } from '@/database/repositories/weather-model-inference-repository'
import type { ParsedMetarObservation } from '@/services/metar-trader/aviation-metar-client'

type SpeciObservation = Pick<ParsedMetarObservation,
  'identityKey' | 'contentHash' | 'observedAt' | 'raw' | 'metarType' | 'isCorrection'>

type SpeciInference = Pick<WeatherModelInferenceRow,
  'id' | 'trigger_type' | 'trigger_source_id' | 'trigger_content_hash' | 'trigger_observed_at_utc'
  | 'metar_observation_id' | 'predicted_tmax_c' | 'rounded_tmax' | 'status'>

export type SpeciImpactConfig = {
  enabled: boolean
  countThreshold: number
}

export type SpeciImpactAssessment = {
  status: 'clear' | 'risk'
  cause: 'model_bucket_shift' | 'frequency' | null
  code: 'SPECI_MODEL_BUCKET_SHIFT' | 'SPECI_FREQUENCY' | null
  reason: string | null
  speciCount: number
  observation: SpeciObservation | null
  currentInference: SpeciInference | null
  previousInference: SpeciInference | null
}

function boolEnv(name: string, fallback = false) {
  const value = process.env[name]?.trim().toLowerCase()
  return value ? ['1', 'true', 'yes', 'on'].includes(value) : fallback
}

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isFinite(value) ? value : fallback
}

export function speciImpactConfigFromEnv(): SpeciImpactConfig {
  return {
    enabled: boolEnv('WEATHER_SPECI_IMPACT_ENABLED', true),
    countThreshold: Math.max(2, Math.floor(numberEnv('WEATHER_SPECI_IMPACT_COUNT_THRESHOLD', 3))),
  }
}

function isSpeciTrigger(value: SpeciInference['trigger_type']) {
  return value === 'SPECI_NEW' || value === 'SPECI_COR'
}

function successfulInference(row: SpeciInference) {
  return row.status === 'succeeded'
    && row.predicted_tmax_c != null && Number.isFinite(row.predicted_tmax_c)
    && row.rounded_tmax != null && Number.isFinite(row.rounded_tmax)
}

/**
 * SPECI impact deliberately has only two deterministic rules:
 * 1. A successful SPECI-triggered model run crosses an integer trading bucket.
 * 2. The local market day accumulates the configured number of deduplicated SPECI reports.
 *
 * Corrections may trigger rule 1, but do not increase rule 2 beyond their original
 * observation identity. SPECI_NEW inference source ids provide the persisted count;
 * the live report identities cover the short interval before inference persistence.
 */
export function assessSpeciImpact(input: {
  observations: ReadonlyArray<SpeciObservation>
  inferences: ReadonlyArray<SpeciInference>
  config?: SpeciImpactConfig
}): SpeciImpactAssessment {
  const config = input.config ?? speciImpactConfigFromEnv()
  const clear = (speciCount = 0): SpeciImpactAssessment => ({
    status: 'clear', cause: null, code: null, reason: null, speciCount,
    observation: null, currentInference: null, previousInference: null,
  })
  if (!config.enabled) return clear()

  const liveSpeciByIdentity = new Map<string, SpeciObservation>()
  for (const observation of input.observations) {
    if (observation.metarType !== 'SPECI') continue
    const current = liveSpeciByIdentity.get(observation.identityKey)
    if (!current || observation.isCorrection || Date.parse(observation.observedAt) >= Date.parse(current.observedAt)) {
      liveSpeciByIdentity.set(observation.identityKey, observation)
    }
  }

  const ordered = input.inferences.filter(successfulInference).sort((left, right) => left.id - right.id)
  const persistedNewSpeci = new Set(ordered
    .filter((row) => row.trigger_type === 'SPECI_NEW')
    .map((row) => row.trigger_source_id)
    .filter((value): value is number => value != null))
  // Callers provide both live and persisted observations. Prefer their
  // identity-based count so multiple corrected contents for one issue time are
  // still one SPECI; inference source ids are only a legacy/failure fallback.
  const speciCount = liveSpeciByIdentity.size || persistedNewSpeci.size

  let bucketShift: { current: SpeciInference; previous: SpeciInference } | null = null
  for (let index = 0; index < ordered.length; index += 1) {
    const current = ordered[index]
    if (!isSpeciTrigger(current.trigger_type)) continue
    const previous = ordered[index - 1]
    if (!previous || previous.rounded_tmax === current.rounded_tmax) continue
    bucketShift = { current, previous }
  }

  const latestLive = Array.from(liveSpeciByIdentity.values())
    .sort((left, right) => Date.parse(right.observedAt) - Date.parse(left.observedAt))[0] ?? null
  if (bucketShift) {
    const exactObservation = Array.from(liveSpeciByIdentity.values())
      .find((row) => row.contentHash === bucketShift!.current.trigger_content_hash) ?? latestLive
    return {
      status: 'risk', cause: 'model_bucket_shift', code: 'SPECI_MODEL_BUCKET_SHIFT', speciCount,
      reason: `SPECI 触发后模型主路 ${bucketShift.previous.predicted_tmax_c!.toFixed(1)}°C（${bucketShift.previous.rounded_tmax}°C档）变为 ${bucketShift.current.predicted_tmax_c!.toFixed(1)}°C（${bucketShift.current.rounded_tmax}°C档）`,
      observation: exactObservation,
      currentInference: bucketShift.current,
      previousInference: bucketShift.previous,
    }
  }

  if (speciCount >= config.countThreshold) {
    const currentInference = [...ordered].reverse().find((row) => isSpeciTrigger(row.trigger_type)) ?? null
    return {
      status: 'risk', cause: 'frequency', code: 'SPECI_FREQUENCY', speciCount,
      reason: `当日有效去重 SPECI 已达到 ${speciCount} 份（阈值 ${config.countThreshold}）`,
      observation: latestLive,
      currentInference,
      previousInference: null,
    }
  }
  return clear(speciCount)
}
