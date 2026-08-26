import type { City } from '@/app/weatherlist/types'
import { aviationTafForecastRepository } from '@/database/repositories/aviation-taf-forecast-repository'
import { weatherPositionFuseRepository } from '@/database/repositories/weather-position-fuse-repository'
import { collectAviationTafForecasts } from '@/services/aviation-taf-forecast-service'
import { fetchAviationMetarHistory } from '@/services/metar-trader/aviation-metar-client'
import { metarCityLocalDate } from '@/services/metar-trader/metar-temperature-state'
import { detectAbnormalWeather, type AbnormalWeatherMatch } from './abnormal-weather'
import { assessTafWeatherRisk } from './taf-weather-risk'
import { weatherPositionFuseExecutor, type WeatherFuseTrigger } from './weather-position-fuse-executor'
import type { FuseMarketLadderSnapshot } from './market-window'

const LOOKBACK_MS = 4 * 60 * 60_000
const CACHE_MS = 60_000

export type WeatherRiskGuardResult = {
  status: 'clear' | 'fused' | 'unavailable'
  reason: string | null
  checkedAt: string
}

type WeatherRiskEvidence = Pick<WeatherFuseTrigger, 'sourceType' | 'evidence'>

type ScanResult = {
  status: 'clear' | 'risk' | 'unavailable'
  reason: string | null
  evidence?: WeatherRiskEvidence
}

function uniqueAbnormal(items: AbnormalWeatherMatch[]) {
  return Array.from(new Map(items.map((item) => [`${item.token}:${item.kind}`, item])).values())
}

async function scanCity(city: City, localDate: string): Promise<ScanResult> {
  const stationIcao = city.airportCode?.trim().toUpperCase()
  if (!stationIcao) return { status: 'unavailable', reason: '城市缺少机场 ICAO' }
  const now = new Date()
  const [metarResult, tafCollectionResult] = await Promise.allSettled([
    fetchAviationMetarHistory([stationIcao], { hours: 4 }),
    collectAviationTafForecasts({ cityIds: [city.id], concurrency: 1 }),
  ])

  let metarAvailable = false
  if (metarResult.status === 'fulfilled') {
    const relevantObservations = metarResult.value.filter((observation) => {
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
      }
    }
  }

  const tafCollection = tafCollectionResult.status === 'fulfilled' ? tafCollectionResult.value : null
  const cityCollection = tafCollection?.results.find((item) => item.cityId === city.id)
  const taf = aviationTafForecastRepository.getLatestForCity(city.id)
  if (taf) {
    const assessment = assessTafWeatherRisk(taf.raw_taf, taf.issue_time_utc, localDate, city.timezone)
    const validFromMs = assessment.validFromUtc ? Date.parse(assessment.validFromUtc) : Number.NaN
    const validToMs = assessment.validToUtc ? Date.parse(assessment.validToUtc) : Number.NaN
    const current = Number.isFinite(validFromMs) && Number.isFinite(validToMs)
      && validFromMs <= now.getTime() && now.getTime() < validToMs
    // A still-valid cached risk remains sufficient to fail closed even if the
    // refresh request itself failed. A cached clear report is only trusted when
    // this guard invocation successfully refreshed both upstream sources.
    if (assessment.status === 'risk' && current) {
      return {
        status: 'risk',
        reason: '机场 TAF 预报出现异常天气',
        evidence: {
          sourceType: 'TAF',
          evidence: {
            dedupeKey: assessment.dedupeKey,
            observedAt: assessment.issueTimeUtc!,
            raw: taf.raw_taf,
            abnormal: uniqueAbnormal(assessment.riskWindows.flatMap((window) => window.abnormal)),
            details: { tafSnapshotId: taf.id, assessment },
          },
        },
      }
    }
    if (assessment.status === 'clear' && current && metarAvailable && cityCollection?.success) {
      return { status: 'clear', reason: null }
    }
  }

  const failures = [
    metarResult.status === 'rejected' ? `METAR/SPECI：${String(metarResult.reason)}` : null,
    metarResult.status === 'fulfilled' && !metarAvailable ? 'METAR/SPECI：最近 4 小时没有当日有效报文' : null,
    !cityCollection?.success ? `TAF：${cityCollection?.error ?? (tafCollectionResult.status === 'rejected' ? String(tafCollectionResult.reason) : '没有有效报文')}` : null,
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
    await weatherPositionFuseExecutor.execute({
      cityName: input.city.nameEn,
      stationIcao,
      eventId: input.eventId,
      eventSlug: input.eventSlug,
      localDate: input.localDate,
      sourceType: result.evidence.sourceType,
      marketLadder: input.getMarketLadder?.() ?? null,
      evidence: result.evidence.evidence,
    })
    return { status: 'fused', reason: result.reason, checkedAt }
  }
}

export const weatherRiskGuard = new WeatherRiskGuard()
