import type { City } from '@/app/weatherlist/types'
import { weatherPositionFuseRepository } from '@/database/repositories/weather-position-fuse-repository'
import { weatherModelInferenceRepository } from '@/database/repositories/weather-model-inference-repository'
import { fetchAviationMetarHistory, type ParsedMetarObservation } from '@/services/metar-trader/aviation-metar-client'
import { metarCityLocalDate } from '@/services/metar-trader/metar-temperature-state'
import { detectAbnormalWeather } from './abnormal-weather'
import { weatherPositionFuseExecutor, type WeatherFuseTrigger } from './weather-position-fuse-executor'
import type { FuseMarketLadderSnapshot } from './market-window'
import { assessSpeciImpact, speciImpactConfigFromEnv } from './speci-impact'
import { decideCityRisk, type CityRiskDecisionInput } from './city-fuse-decision'

const LOOKBACK_MS = 4 * 60 * 60_000
const CACHE_MS = 60_000

export type WeatherRiskGuardResult = {
  status: 'clear' | 'fused' | 'unavailable'
  reason: string | null
  checkedAt: string
}

type WeatherRiskEvidence = Pick<WeatherFuseTrigger, 'sourceType' | 'triggerType' | 'reason' | 'evidence'>

type ScanResult = {
  status: 'clear' | 'risk' | 'unavailable'
  reason: string | null
  evidence?: WeatherRiskEvidence
  cityFuse?: CityRiskDecisionInput
}

async function scanCity(city: City, localDate: string): Promise<ScanResult> {
  const stationIcao = city.airportCode?.trim().toUpperCase()
  if (!stationIcao) return { status: 'unavailable', reason: '城市缺少机场 ICAO' }
  const now = new Date()
  const [metarResult] = await Promise.allSettled([
    fetchAviationMetarHistory([stationIcao], { hours: 4 }),
  ])

  let metarAvailable = false
  let relevantObservations: ParsedMetarObservation[] = []
  if (metarResult.status === 'fulfilled') {
    relevantObservations = metarResult.value.filter((observation) => {
      const observedAtMs = Date.parse(observation.observedAt)
      return Number.isFinite(observedAtMs)
        && now.getTime() - observedAtMs <= LOOKBACK_MS
        && now.getTime() - observedAtMs >= -5 * 60_000
        && metarCityLocalDate(city, new Date(observedAtMs)) === localDate
    })
    metarAvailable = relevantObservations.length > 0
    const abnormalObservation = relevantObservations
      .filter((observation) => detectAbnormalWeather(observation.raw).length > 0)
      .sort((left, right) => Date.parse(right.observedAt) - Date.parse(left.observedAt))[0]
    if (abnormalObservation) {
      return {
        status: 'risk',
        reason: '机场实况出现异常天气',
        evidence: {
          sourceType: abnormalObservation.metarType === 'SPECI' ? 'SPECI' : 'METAR',
          evidence: {
            dedupeKey: abnormalObservation.dedupeKey,
            observedAt: abnormalObservation.observedAt,
            raw: abnormalObservation.raw,
            abnormal: detectAbnormalWeather(abnormalObservation.raw),
            details: { observation: abnormalObservation },
          },
        },
        cityFuse: {
          stationIcao,
          cityName: city.nameEn,
          localDate,
          risk: {
            type: 'abnormal_weather',
            reason: '机场实况出现异常天气',
            latestReport: abnormalObservation.raw,
            triggerType: abnormalObservation.metarType === 'SPECI' ? 'SPECI' : 'METAR',
            frozenFacts: {
              observation: abnormalObservation,
              abnormal: detectAbnormalWeather(abnormalObservation.raw),
            },
          },
        },
      }
    }

  }

  // Successful inference history is sufficient for this guard even when the
  // live METAR endpoint is temporarily unavailable; it prevents a known SPECI
  // shock from being bypassed by an upstream fetch failure.
  const persistedObservations = weatherModelInferenceRepository.listRecentMetar(
    stationIcao, new Date(now.getTime() - 30 * 60 * 60_000).toISOString(),
  ).filter((observation) => observation.report_type === 'SPECI'
    && metarCityLocalDate(city, new Date(observation.observed_at_utc)) === localDate)
    .map((observation) => ({
      identityKey: observation.identity_key,
      contentHash: observation.content_hash,
      observedAt: observation.observed_at_utc,
      raw: observation.raw_metar,
      metarType: observation.report_type,
      isCorrection: Boolean(observation.is_correction),
    }))
  const inferences = weatherModelInferenceRepository.listInferencesForDate(stationIcao, localDate, 200)
  const speciConfig = speciImpactConfigFromEnv()
  const speciImpact = assessSpeciImpact({ observations: [...relevantObservations, ...persistedObservations], inferences, config: speciConfig })
  if (speciImpact.status === 'risk' && speciImpact.code && speciImpact.reason) {
    const storedObservation = speciImpact.currentInference?.metar_observation_id
      ? weatherModelInferenceRepository.getMetar(speciImpact.currentInference.metar_observation_id)
      : null
    const observedAt = speciImpact.observation?.observedAt
      ?? storedObservation?.observed_at_utc
      ?? speciImpact.currentInference?.trigger_observed_at_utc
      ?? now.toISOString()
    const raw = speciImpact.observation?.raw
      ?? storedObservation?.raw_metar
      ?? `SPECI impact inferred from model inference #${speciImpact.currentInference?.id ?? 'unknown'}`
    return {
      status: 'risk',
      reason: `SPECI冲击：${speciImpact.reason}`,
      evidence: {
        sourceType: 'SPECI',
        triggerType: 'speci_impact',
        reason: speciImpact.reason,
        evidence: {
          dedupeKey: `speci-impact:${stationIcao}:${localDate}:${speciImpact.cause}:${speciImpact.currentInference?.id ?? speciImpact.speciCount}`,
          observedAt,
          raw,
          abnormal: [{ token: speciImpact.code, kind: 'speci-impact' }],
          details: { assessment: speciImpact },
        },
      },
      cityFuse: {
        stationIcao,
        cityName: city.nameEn,
        localDate,
        risk: {
          type: 'speci_impact',
          reason: speciImpact.reason,
          latestReport: raw,
          speciCount: speciImpact.speciCount,
          countThreshold: speciConfig.countThreshold,
          isBucketShift: speciImpact.cause === 'model_bucket_shift',
          previousPredictionC: speciImpact.previousInference?.predicted_tmax_c ?? null,
          currentPredictionC: speciImpact.currentInference?.predicted_tmax_c ?? null,
          triggerType: speciImpact.currentInference?.trigger_type ?? 'SPECI_NEW',
          frozenFacts: { assessment: speciImpact },
        },
      },
    }
  }

  if (metarAvailable) return { status: 'clear', reason: null }

  const failures = [
    metarResult.status === 'rejected' ? `METAR/SPECI：${String(metarResult.reason)}` : null,
    metarResult.status === 'fulfilled' && !metarAvailable ? 'METAR/SPECI：最近 4 小时没有当日有效报文' : null,
  ].filter(Boolean)
  return { status: 'unavailable', reason: failures.join('；') || '天气数据缺失或不在有效期内' }
}

class WeatherRiskGuard {
  private readonly cache = new Map<string, { checkedAt: number; result: ScanResult }>()
  private readonly inFlight = new Map<string, Promise<ScanResult>>()

  private async scan(city: City, localDate: string, forceRefresh: boolean) {
    const key = `${city.id}:${localDate}`
    const cached = this.cache.get(key)
    if (!forceRefresh && cached && Date.now() - cached.checkedAt < CACHE_MS) return cached.result
    const running = this.inFlight.get(key)
    if (running) return running
    const task = scanCity(city, localDate).then((result) => {
      this.cache.set(key, { checkedAt: Date.now(), result })
      return result
    }).finally(() => this.inFlight.delete(key))
    this.inFlight.set(key, task)
    return task
  }

  async checkAndEnforce(input: {
    city: City
    localDate: string
    eventId: number
    eventSlug: string
    forceRefresh?: boolean
    getMarketLadder?: () => FuseMarketLadderSnapshot | null
  }): Promise<WeatherRiskGuardResult> {
    const checkedAt = new Date().toISOString()
    if (weatherPositionFuseRepository.isEventFused(input.eventSlug)) {
      return { status: 'fused', reason: '城市当日已经进入天气熔断', checkedAt }
    }
    const result = await this.scan(input.city, input.localDate, Boolean(input.forceRefresh))
    if (result.status === 'unavailable') return { status: 'unavailable', reason: result.reason, checkedAt }
    if (result.status === 'clear' || !result.evidence) return { status: 'clear', reason: null, checkedAt }

    const stationIcao = input.city.airportCode!.trim().toUpperCase()
    // Every deterministic weather-risk trigger needs a city-level Agent
    // decision before it can block new buying. The Agent receives frozen facts
    // only; it cannot alter the trigger definition.
    if (result.cityFuse) {
      const evidenceKey = result.evidence.evidence.dedupeKey
      const existing = weatherPositionFuseRepository.getCityFuseDecision(input.eventSlug)
      if (existing) {
        if (existing.action === 'fuse') {
          return { status: 'fused', reason: existing.reason ?? '城市当日已经进入天气熔断', checkedAt }
        }
        if (existing.evidence_key === evidenceKey) {
          if (existing.recheck_at == null || Date.parse(existing.recheck_at) > Date.now()) {
            return { status: 'clear', reason: existing.reason, checkedAt }
          }
        }
      }
      const decision = await decideCityRisk(result.cityFuse, `${input.eventSlug}:${evidenceKey}`)
      if (decision.action === 'pass') {
        const recheckAt = decision.recheck_in_minutes != null
          ? new Date(Date.now() + decision.recheck_in_minutes * 60_000).toISOString()
          : null
        weatherPositionFuseRepository.recordCityFuseDecision({
          eventSlug: input.eventSlug,
          action: 'pass',
          reason: decision.reason,
          recheckAt,
          evidenceKey,
        })
        return { status: 'clear', reason: decision.reason, checkedAt }
      }
      weatherPositionFuseRepository.recordCityFuseDecision({
        eventSlug: input.eventSlug,
        action: 'fuse',
        reason: decision.reason,
        recheckAt: null,
        evidenceKey,
      })
      weatherPositionFuseExecutor.blockEntry({
        cityName: input.city.nameEn,
        stationIcao,
        eventId: input.eventId,
        eventSlug: input.eventSlug,
        localDate: input.localDate,
        sourceType: result.evidence.sourceType,
        triggerType: result.evidence.triggerType,
        reason: decision.reason,
        marketLadder: input.getMarketLadder?.() ?? null,
        evidence: result.evidence.evidence,
      })
      return { status: 'fused', reason: decision.reason, checkedAt }
    }

    // A recognized risk without a structured city decision is an integration
    // fault. Required mode fails closed for new entries, without inventing a
    // position EXIT decision outside the Agent contract.
    return { status: 'fused', reason: '天气风险缺少城市 Agent 裁决，禁止继续买入', checkedAt }
  }
}

export const weatherRiskGuard = new WeatherRiskGuard()
