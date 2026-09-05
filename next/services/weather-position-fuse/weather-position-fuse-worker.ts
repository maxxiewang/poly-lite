import type { City } from '@/app/weatherlist/types'
import { aviationTafForecastRepository } from '@/database/repositories/aviation-taf-forecast-repository'
import { weatherPositionFuseRepository } from '@/database/repositories/weather-position-fuse-repository'
import { manualTradingControlRepository } from '@/database/repositories/manual-trading-control-repository'
import { modelAgreementTraderRepository } from '@/database/repositories/model-agreement-trader-repository'
import { weatherComForecastRepository } from '@/database/repositories/weather-com-forecast-repository'
import { weatherModelInferenceRepository } from '@/database/repositories/weather-model-inference-repository'
import { collectAviationTafForecasts, tafHighForLocalDate } from '@/services/aviation-taf-forecast-service'
import { fetchAviationMetarHistory, type ParsedMetarObservation } from '@/services/metar-trader/aviation-metar-client'
import { metarCityLocalDate } from '@/services/metar-trader/metar-temperature-state'
import { modelPredictionDetails, roundHalfUp } from '@/services/model-agreement-trader/model-agreement-trader-worker'
import { detectAbnormalWeather } from './abnormal-weather'
import { evaluateThreeSourceNoCondition } from './three-source-condition'
import type { PolymarketCurrentPosition } from './polymarket-position-client'
import { weatherPositionFuseExecutor } from './weather-position-fuse-executor'
import { captureFuseMarketLadder } from './market-window'
import { assessSpeciImpact, speciImpactConfigFromEnv } from './speci-impact'
import { decidePositionRisk, decideSpeciFuse } from './speci-fuse-decision'
import { decideCityRisk } from './city-fuse-decision'

type FuseMarketSnapshot = {
  city: City
  eventId: number
  eventSlug: string
  eventTitle: string
  lines: Array<{
    label: string
    yesAssetId: string
    noAssetId: string
    marketEndAt?: string | null
  }>
}

type FuseMarketQuote = {
  bestBid: number | null
  bestAsk: number | null
  updatedAt: number | null
  connected: boolean
}

export type WeatherPositionFuseWorkerStatus = {
  enabled: boolean
  lastPollAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
  activeStationCount: number
  abnormalStationCount: number
  speciImpactStationCount: number
  conditionCheckedCount: number
  conditionInvalidCount: number
  lastTriggerAt: string | null
}

function chunks<T>(items: T[], size: number) {
  const output: T[][] = []
  for (let index = 0; index < items.length; index += size) output.push(items.slice(index, index + size))
  return output
}

export class WeatherPositionFuseWorker {
  private readonly pollIntervalMs: number
  private readonly maxObservationAgeMs: number
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private tickInFlight = false
  private readonly absentExitConfirmations = new Map<number, number>()
  private status: WeatherPositionFuseWorkerStatus = {
    enabled: false, lastPollAt: null, lastSuccessAt: null, lastError: null,
    activeStationCount: 0, abnormalStationCount: 0, speciImpactStationCount: 0,
    conditionCheckedCount: 0, conditionInvalidCount: 0, lastTriggerAt: null,
  }

  constructor(private readonly options: {
    getMarketSnapshots: () => ReadonlyArray<FuseMarketSnapshot>
    getMarketQuote?: (assetId: string) => FuseMarketQuote
    getCurrentNoPositions: () => Promise<ReadonlyArray<PolymarketCurrentPosition>>
    pollIntervalMs?: number
    maxObservationAgeMs?: number
    onStatus?: (status: WeatherPositionFuseWorkerStatus) => void
    onError?: (error: Error) => void
  }) {
    this.pollIntervalMs = Math.max(60_000, options.pollIntervalMs ?? 60_000)
    this.maxObservationAgeMs = Math.max(15 * 60_000, options.maxObservationAgeMs ?? 4 * 60 * 60_000)
  }

  start() {
    if (this.running) return
    this.running = true
    this.status.enabled = true
    this.publish()
    void this.tick()
    this.timer = setInterval(() => void this.tick(), this.pollIntervalMs)
  }

  stop() {
    this.running = false
    this.status.enabled = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.publish()
  }

  private captureMarketLadder(snapshot: FuseMarketSnapshot) {
    return captureFuseMarketLadder(
      snapshot.lines,
      (assetId) => this.options.getMarketQuote?.(assetId) ?? null,
    )
  }

  /**
   * Abnormal METAR is a deterministic risk trigger, not an automatic sell.
   * The city decision controls new entries; every existing position gets its
   * own required HOLD/EXIT decision so a city-level block cannot overwrite a
   * position-level HOLD.
   */
  private async handleAbnormalRisk(input: {
    snapshot: FuseMarketSnapshot
    observation: ParsedMetarObservation
    localDate: string
    sourceType: 'METAR' | 'SPECI'
    abnormal: ReturnType<typeof detectAbnormalWeather>
    positions: ReadonlyArray<PolymarketCurrentPosition>
  }) {
    const { snapshot, observation, localDate, sourceType, abnormal, positions } = input
    const stationIcao = observation.icao
    const evidenceKey = `abnormal:${snapshot.eventId}:${localDate}:${observation.dedupeKey}`
    const baseReason = `机场实况出现异常天气：${abnormal.map((item) => item.token).join(', ')}`
    const cityExisting = weatherPositionFuseRepository.getCityFuseDecision(snapshot.eventSlug)
    let cityAction: 'fuse' | 'pass'
    let cityReason: string
    if (cityExisting?.action === 'fuse') {
      cityAction = 'fuse'
      cityReason = cityExisting.reason ?? '城市当日已经进入天气熔断'
    } else if (cityExisting?.evidence_key === evidenceKey
      && (cityExisting.recheck_at == null || Date.parse(cityExisting.recheck_at) > Date.now())) {
      cityAction = 'pass'
      cityReason = cityExisting.reason ?? baseReason
    } else {
      const decision = await decideCityRisk({
        stationIcao,
        cityName: snapshot.city.nameEn,
        localDate,
        risk: {
          type: 'abnormal_weather',
          reason: baseReason,
          latestReport: observation.raw,
          triggerType: sourceType,
          frozenFacts: { observation, abnormal },
        },
      }, `${snapshot.eventSlug}:${evidenceKey}`)
      cityAction = decision.action
      cityReason = decision.reason
      const recheckAt = decision.recheck_in_minutes != null
        ? new Date(Date.now() + decision.recheck_in_minutes * 60_000).toISOString()
        : null
      weatherPositionFuseRepository.recordCityFuseDecision({
        eventSlug: snapshot.eventSlug,
        action: decision.action,
        reason: decision.reason,
        recheckAt,
        evidenceKey,
      })
    }

    const trigger = {
      cityName: snapshot.city.nameEn,
      stationIcao,
      eventId: snapshot.eventId,
      eventSlug: snapshot.eventSlug,
      localDate,
      sourceType,
      triggerType: 'abnormal_weather' as const,
      reason: cityReason,
      marketLadder: this.captureMarketLadder(snapshot),
      evidence: {
        dedupeKey: observation.dedupeKey,
        observedAt: observation.observedAt,
        raw: observation.raw,
        abnormal,
        details: { observation, cityAction, cityReason },
      },
    }
    if (cityAction === 'fuse') weatherPositionFuseExecutor.blockEntry(trigger)

    const lineByNoAsset = new Map(snapshot.lines.map((line) => [line.noAssetId, line]))
    for (const position of positions) {
      const line = lineByNoAsset.get(position.asset)
      if (!line || (position.eventSlug && position.eventSlug !== snapshot.eventSlug)) continue
      const existing = weatherPositionFuseRepository.getFuseDecision(snapshot.eventSlug, position.asset)
      if (existing) {
        if (existing.action === 'exit') continue
        if (existing.evidence_key === evidenceKey
          && (existing.recheck_at == null || Date.parse(existing.recheck_at) > Date.now())) continue
      }
      const quote = this.options.getMarketQuote?.(position.asset)
      const decision = await decidePositionRisk({
        stationIcao,
        cityName: snapshot.city.nameEn,
        localDate,
        bucketLabel: line.label,
        marketEndAt: line.marketEndAt ?? null,
        bestBid: quote?.bestBid ?? null,
        bestAsk: quote?.bestAsk ?? null,
        fused: cityAction === 'fuse',
        position,
        risk: {
          type: 'abnormal_weather',
          reason: baseReason,
          latestReport: observation.raw,
          triggerType: sourceType,
          frozenFacts: { observation, abnormal, cityAction, cityReason },
        },
      }, `${snapshot.eventSlug}:${position.asset}:${evidenceKey}`)
      if (decision.action === 'hold') {
        const recheckAt = decision.recheck_in_minutes != null
          ? new Date(Date.now() + decision.recheck_in_minutes * 60_000).toISOString()
          : null
        weatherPositionFuseRepository.recordFuseDecision({
          eventSlug: snapshot.eventSlug,
          assetId: position.asset,
          action: 'hold',
          reason: decision.reason,
          recheckAt,
          evidenceKey,
        })
        continue
      }
      weatherPositionFuseRepository.recordFuseDecision({
        eventSlug: snapshot.eventSlug,
        assetId: position.asset,
        action: 'exit',
        reason: decision.reason,
        recheckAt: null,
        evidenceKey,
      })
      await weatherPositionFuseExecutor.executePositionRisk({
        cityName: snapshot.city.nameEn,
        stationIcao,
        eventId: snapshot.eventId,
        eventSlug: snapshot.eventSlug,
        localDate,
        bucketLabel: line.label,
        position,
        reason: decision.reason,
        sourceKey: evidenceKey,
        evaluatedAt: new Date().toISOString(),
        snapshot: { observation, abnormal, cityAction, cityReason, agentDecision: decision },
        evidenceCodes: abnormal.map((item) => item.token),
        triggerType: 'abnormal_weather',
        weatherSource: sourceType,
        marketLadder: this.captureMarketLadder(snapshot),
      })
    }
  }

  private async tick() {
    if (!this.running || this.tickInFlight) return
    this.tickInFlight = true
    this.status.lastPollAt = new Date().toISOString()
    try {
      const snapshots = this.options.getMarketSnapshots()
      const byStation = new Map<string, FuseMarketSnapshot>()
      for (const snapshot of snapshots) {
        const icao = snapshot.city.airportCode?.trim().toUpperCase()
        if (icao) byStation.set(icao, snapshot)
      }
      this.status.activeStationCount = byStation.size
      // Recover incomplete exits before any upstream weather request. Position
      // protection must keep progressing even when METAR or TAF is unavailable.
      const portfolio = await this.loadPortfolioAndRecover()
      const observations: ParsedMetarObservation[] = []
      for (const batch of chunks(Array.from(byStation.keys()), 20)) {
        try {
          observations.push(...await fetchAviationMetarHistory(batch, { hours: 4 }))
        } catch (error) {
          // A METAR outage must not suppress position recovery or the independent
          // three-source condition check later in this same cycle.
          this.options.onError?.(error instanceof Error ? error : new Error(String(error)))
        }
      }

      const abnormalStations = new Set<string>()
      const now = new Date()
      const speciImpactStatus = await this.monitorSpeciImpacts(snapshots, observations, portfolio.positions, now)
      this.status.speciImpactStationCount = speciImpactStatus.risk
      if (speciImpactStatus.triggered) this.status.lastTriggerAt = new Date().toISOString()
      for (const observation of observations) {
        const snapshot = byStation.get(observation.icao)
        if (!snapshot) continue
        const observedAtMs = Date.parse(observation.observedAt)
        const observationAgeMs = now.getTime() - observedAtMs
        if (!Number.isFinite(observedAtMs) || observationAgeMs < -5 * 60_000 || observationAgeMs > this.maxObservationAgeMs) continue
        // A fresh report from just before local midnight belongs to yesterday's
        // contract and must never liquidate a position in today's event.
        const localDate = metarCityLocalDate(snapshot.city, now)
        if (metarCityLocalDate(snapshot.city, new Date(observedAtMs)) !== localDate) continue
        const sourceType = observation.metarType === 'SPECI' ? 'SPECI' : 'METAR'
        const abnormal = detectAbnormalWeather(observation.raw)
        if (!abnormal.length) {
          weatherPositionFuseRepository.recordProcessedEvidence({
            sourceDedupeKey: observation.dedupeKey,
            stationIcao: observation.icao,
            weatherSource: sourceType,
            localDate,
            observedAt: observation.observedAt,
            rawReport: observation.raw,
            abnormalCodes: [],
          })
          continue
        }
        const abnormalEvidenceKey = `abnormal:${snapshot.eventId}:${localDate}:${observation.dedupeKey}`
        const cityDecision = weatherPositionFuseRepository.getCityFuseDecision(snapshot.eventSlug)
        const cityRecheckDue = cityDecision?.action === 'pass'
          && cityDecision.evidence_key === abnormalEvidenceKey
          && cityDecision.recheck_at != null
          && Date.parse(cityDecision.recheck_at) <= Date.now()
        const lineByNoAsset = new Set(snapshot.lines.map((line) => line.noAssetId))
        const positionRecheckDue = portfolio.positions.some((position) => {
          if (!lineByNoAsset.has(position.asset)) return false
          if (position.eventSlug && position.eventSlug !== snapshot.eventSlug) return false
          const decision = weatherPositionFuseRepository.getFuseDecision(snapshot.eventSlug, position.asset)
          return decision?.action === 'hold'
            && decision.evidence_key === abnormalEvidenceKey
            && decision.recheck_at != null
            && Date.parse(decision.recheck_at) <= Date.now()
        })
        if (weatherPositionFuseRepository.hasProcessedEvidence(observation.dedupeKey, localDate)
          && !cityRecheckDue && !positionRecheckDue) continue
        abnormalStations.add(observation.icao)
        try {
          await this.handleAbnormalRisk({
            snapshot,
            observation,
            localDate,
            sourceType,
            abnormal,
            positions: portfolio.positions,
          })
          weatherPositionFuseRepository.recordProcessedEvidence({
            sourceDedupeKey: observation.dedupeKey, stationIcao: observation.icao,
            weatherSource: sourceType, localDate, observedAt: observation.observedAt,
            rawReport: observation.raw, abnormalCodes: abnormal.map((item) => item.token),
          })
          this.status.lastTriggerAt = new Date().toISOString()
        } catch (error) {
          this.options.onError?.(error instanceof Error ? error : new Error(String(error)))
        }
      }
      this.status.abnormalStationCount = abnormalStations.size
      const conditionStatus = await this.monitorThreeSourceConditions(
        snapshots, portfolio.positions, portfolio.recoveredAssets,
      )
      this.status.conditionCheckedCount = conditionStatus.checked
      this.status.conditionInvalidCount = conditionStatus.invalid
      if (conditionStatus.triggered) this.status.lastTriggerAt = new Date().toISOString()

      const uniqueCityIds = Array.from(new Set(snapshots.map((snapshot) => snapshot.city.id)))
      // TAF remains a source for the three-source trading thesis. It is no
      // longer parsed as an abnormal-weather city fuse trigger.
      await collectAviationTafForecasts({ cityIds: uniqueCityIds, concurrency: 3 })
      this.status.lastSuccessAt = new Date().toISOString()
      this.status.lastError = null
    } catch (error) {
      const resolved = error instanceof Error ? error : new Error(String(error))
      this.status.lastError = resolved.message
      this.options.onError?.(resolved)
    } finally {
      this.tickInFlight = false
      this.publish()
    }
  }

  private async monitorSpeciImpacts(
    snapshots: ReadonlyArray<FuseMarketSnapshot>,
    observations: ReadonlyArray<ParsedMetarObservation>,
    positions: ReadonlyArray<PolymarketCurrentPosition>,
    now: Date,
  ) {
    let risk = 0
    let triggered = 0
    const speciConfig = speciImpactConfigFromEnv()
    for (const snapshot of snapshots) {
      const stationIcao = snapshot.city.airportCode?.trim().toUpperCase()
      if (!stationIcao) continue
      const localDate = metarCityLocalDate(snapshot.city, now)
      const relevantObservations = observations.filter((observation) => {
        const observedAtMs = Date.parse(observation.observedAt)
        const ageMs = now.getTime() - observedAtMs
        return observation.icao === stationIcao
          && Number.isFinite(observedAtMs)
          && ageMs >= -5 * 60_000
          && ageMs <= this.maxObservationAgeMs
          && metarCityLocalDate(snapshot.city, new Date(observedAtMs)) === localDate
      })
      const persistedObservations = weatherModelInferenceRepository.listRecentMetar(
        stationIcao, new Date(now.getTime() - 30 * 60 * 60_000).toISOString(),
      ).filter((observation) => observation.report_type === 'SPECI'
        && metarCityLocalDate(snapshot.city, new Date(observation.observed_at_utc)) === localDate)
        .map((observation) => ({
          identityKey: observation.identity_key,
          contentHash: observation.content_hash,
          observedAt: observation.observed_at_utc,
          raw: observation.raw_metar,
          metarType: observation.report_type,
          isCorrection: Boolean(observation.is_correction),
        }))
      const inferences = weatherModelInferenceRepository.listInferencesForDate(stationIcao, localDate, 200)
      const assessment = assessSpeciImpact({ observations: [...relevantObservations, ...persistedObservations], inferences, config: speciConfig })
      if (assessment.status !== 'risk' || !assessment.code || !assessment.reason) continue
      risk += 1

      const storedObservation = assessment.currentInference?.metar_observation_id
        ? weatherModelInferenceRepository.getMetar(assessment.currentInference.metar_observation_id)
        : null
      const observedAt = assessment.observation?.observedAt
        ?? storedObservation?.observed_at_utc
        ?? assessment.currentInference?.trigger_observed_at_utc
        ?? now.toISOString()
      const raw = assessment.observation?.raw
        ?? storedObservation?.raw_metar
        ?? `SPECI impact inferred from model inference #${assessment.currentInference?.id ?? 'unknown'}`
      const evidenceKey = `speci-impact:${snapshot.eventId}:${localDate}:${assessment.cause}:${assessment.currentInference?.id ?? assessment.speciCount}`
      const marketLadder = this.captureMarketLadder(snapshot)
      const noAssetToLine = new Map(snapshot.lines.map((line) => [line.noAssetId, line]))

      const eventPositions = positions.filter((position) => (
        (!position.eventSlug || position.eventSlug === snapshot.eventSlug)
        && noAssetToLine.has(position.asset)
      ))
      for (const position of eventPositions) {
        const line = noAssetToLine.get(position.asset)!
        const existing = weatherPositionFuseRepository.getFuseDecision(snapshot.eventSlug, position.asset)
        if (existing) {
          // A newer SPECI shock is a materially new question even under hold.
          if (existing.action === 'exit' || existing.evidence_key === evidenceKey) {
            if (existing.action === 'exit') continue
            // hold: honor indefinite hold or an unelapsed recheck window.
            if (existing.recheck_at == null || Date.parse(existing.recheck_at) > Date.now()) continue
          }
        }
        const quote = this.options.getMarketQuote?.(position.asset)
        try {
          const decision = await decideSpeciFuse({
            stationIcao,
            cityName: snapshot.city.nameEn,
            localDate,
            bucketLabel: line.label,
            marketEndAt: line.marketEndAt ?? null,
            bestBid: quote?.bestBid ?? null,
            bestAsk: quote?.bestAsk ?? null,
            fused: false,
            countThreshold: speciConfig.countThreshold,
            latestReport: raw,
            position,
            assessment,
          }, `${snapshot.eventSlug}:${position.asset}:${evidenceKey}`)

          if (decision.action === 'exit') {
            await weatherPositionFuseExecutor.executeSpeciPosition({
              cityName: snapshot.city.nameEn,
              stationIcao,
              eventId: snapshot.eventId,
              eventSlug: snapshot.eventSlug,
              localDate,
              bucketLabel: line.label,
              position,
              reason: decision.reason,
              sourceKey: evidenceKey,
              evaluatedAt: new Date().toISOString(),
              snapshot: { assessment, decision: decision.reason },
              abnormalCodes: [assessment.code],
              marketLadder,
            })
            weatherPositionFuseRepository.recordFuseDecision({
              eventSlug: snapshot.eventSlug,
              assetId: position.asset,
              action: 'exit',
              reason: decision.reason,
              recheckAt: null,
              evidenceKey,
            })
            triggered += 1
          } else {
            const recheckAt = decision.recheck_in_minutes != null
              ? new Date(Date.now() + decision.recheck_in_minutes * 60_000).toISOString()
              : null
            weatherPositionFuseRepository.recordFuseDecision({
              eventSlug: snapshot.eventSlug,
              assetId: position.asset,
              action: 'hold',
              reason: decision.reason,
              recheckAt,
              evidenceKey,
            })
          }
        } catch (error) {
          this.options.onError?.(error instanceof Error ? error : new Error(String(error)))
        }
      }

      weatherPositionFuseRepository.recordProcessedEvidence({
        sourceDedupeKey: evidenceKey,
        stationIcao,
        weatherSource: 'SPECI',
        localDate,
        observedAt,
        rawReport: raw,
        abnormalCodes: [assessment.code],
      })
    }
    return { risk, triggered }
  }

  private async loadPortfolioAndRecover() {
    let positions: ReadonlyArray<PolymarketCurrentPosition> = []
    try {
      // Portfolio-first: historical order records are audit context, never the
      // source of truth for whether an exposure still exists.
      positions = await this.options.getCurrentNoPositions()
    } catch (error) {
      this.options.onError?.(error instanceof Error ? error : new Error(String(error)))
      return { positions, recoveredAssets: new Set<string>() }
    }

    const recoveredAssets = new Set<string>()
    try {
      const positionByAsset = new Map(positions.map((position) => [position.asset, position]))
      for (const exit of weatherPositionFuseRepository.listRecoverableExits()) {
        if (manualTradingControlRepository.isManaged({
          conditionId: exit.condition_id,
          assetId: exit.asset_id,
        })) continue
        const position = positionByAsset.get(exit.asset_id)
        if (!position) {
          const confirmations = (this.absentExitConfirmations.get(exit.id) ?? 0) + 1
          this.absentExitConfirmations.set(exit.id, confirmations)
          if (confirmations >= 2 && await weatherPositionFuseExecutor.completeAbsentExit(exit)) {
            this.absentExitConfirmations.delete(exit.id)
          }
          continue
        }
        this.absentExitConfirmations.delete(exit.id)
        if (position.eventSlug && position.eventSlug !== exit.event_slug) continue
        recoveredAssets.add(position.asset)
        await weatherPositionFuseExecutor.resumeExit(exit, position)
      }
    } catch (error) {
      // Recovery metadata is local workflow state. A database problem must not
      // stop fresh positions from being evaluated against current conditions.
      this.options.onError?.(error instanceof Error ? error : new Error(String(error)))
    }
    return { positions, recoveredAssets }
  }

  private async monitorThreeSourceConditions(
    snapshots: ReadonlyArray<FuseMarketSnapshot>,
    positions: ReadonlyArray<PolymarketCurrentPosition>,
    recoveredAssets: ReadonlySet<string>,
  ) {
    let checked = 0
    let invalid = 0
    let triggered = 0
    if (!snapshots.length) return { checked, invalid, triggered }
    const marketByNoAsset = new Map<string, {
      snapshot: FuseMarketSnapshot
      line: FuseMarketSnapshot['lines'][number]
    }>()
    for (const snapshot of snapshots) {
      for (const line of snapshot.lines) marketByNoAsset.set(line.noAssetId, { snapshot, line })
    }

    for (const position of positions) {
      if (manualTradingControlRepository.isManaged({
        conditionId: position.conditionId,
        assetId: position.asset,
      })) continue
      // The recovery path already handled this exchange position using fresh
      // open-order/trade/position evidence. Do not submit twice from a stale
      // portfolio snapshot in the same worker tick.
      if (recoveredAssets.has(position.asset)) continue
      const market = marketByNoAsset.get(position.asset)
      if (!market) continue
      const { snapshot, line } = market
      if (position.eventSlug && position.eventSlug !== snapshot.eventSlug) continue
      const localDate = metarCityLocalDate(snapshot.city, new Date())
      checked += 1
      try {
        const wu = weatherComForecastRepository.getLatest(snapshot.city.id, localDate) ?? null
        const taf = aviationTafForecastRepository.getLatestForCity(snapshot.city.id) ?? null
        const validFrom = taf?.valid_from_utc ? Date.parse(taf.valid_from_utc) : Number.NaN
        const validTo = taf?.valid_to_utc ? Date.parse(taf.valid_to_utc) : Number.NaN
        const tafIsCurrent = Boolean(taf && taf.report_type !== 'cnl'
          && Number.isFinite(validFrom) && Number.isFinite(validTo)
          && validFrom <= Date.now() && Date.now() < validTo)
        const tafHigh = tafIsCurrent && taf
          ? tafHighForLocalDate(taf.raw_taf, taf.issue_time_utc ?? undefined, localDate, snapshot.city.timezone)
          : null
        // A pending or failed newest inference is a data-health state, not a
        // bearish model update. Only a completed successful inference may
        // invalidate a live position thesis.
        const stationIcao = snapshot.city.airportCode!.trim().toUpperCase()
        const model = weatherModelInferenceRepository.getLatestSuccessfulForDate(stationIcao, localDate) ?? null
        const modelPredictionC = model?.predicted_tmax_c ?? null
        const condition = evaluateThreeSourceNoCondition({
          bucketLabel: line.label,
          wuForecastHighF: wu?.forecast_high_f ?? null,
          tafTemperatureC: tafHigh?.temperatureC ?? null,
          modelPredictionC,
        })
        if (condition.status !== 'invalid' || !wu || wu.forecast_high_f == null || !taf || !tafHigh || !model) continue
        invalid += 1

        // Reverse-YES eligibility must use the model snapshot associated with
        // a genuinely filled NO order, never a newer unfilled candidate for
        // the same asset.
        const linkedSignalCandidate = modelAgreementTraderRepository.getLatestFilledSignalForEventAsset(snapshot.eventSlug, position.asset)
        const linkedSignal = linkedSignalCandidate?.local_date === localDate ? linkedSignalCandidate : null
        const modelDetails = modelPredictionDetails(model)
        const entryOrders = linkedSignal ? modelAgreementTraderRepository.listOrdersForSignals([linkedSignal.id]) : []
        const yesQuote = this.options.getMarketQuote?.(line.yesAssetId) ?? null
        const noQuote = this.options.getMarketQuote?.(line.noAssetId) ?? null
        const evaluatedAt = new Date().toISOString()
        const sourceKey = `condition:${snapshot.eventId}:${position.asset}:wu:${wu.id}:taf:${taf.id}:model:${model.id}`
        const triggerSnapshot = {
          triggerType: 'signal_condition_invalidated',
          evaluatedAt,
          reason: condition.reason,
          position: {
            assetId: position.asset,
            conditionId: position.conditionId,
            size: position.size,
            averagePrice: position.avgPrice,
            currentPrice: position.curPrice,
            eventSlug: position.eventSlug || snapshot.eventSlug,
            bucketLabel: line.label,
          },
          linkedSignal: linkedSignal ? {
            id: linkedSignal.id,
            strategyVersion: linkedSignal.strategy_version,
            stationIcao: linkedSignal.station_icao,
            cityId: linkedSignal.city_id,
            cityName: linkedSignal.city_name,
            localDate: linkedSignal.local_date,
            inferenceId: linkedSignal.inference_id,
            wuSnapshotId: linkedSignal.wu_snapshot_id,
            wuForecastHighF: linkedSignal.wu_forecast_high_f,
            wuTemperatureC: linkedSignal.wu_temperature_c,
            wuRoundedTemperatureC: linkedSignal.wu_rounded_temperature_c,
            tafSnapshotId: linkedSignal.taf_snapshot_id,
            tafTemperatureC: linkedSignal.taf_temperature_c,
            tafIssueTimeUtc: linkedSignal.taf_issue_time_utc,
            modelPredictionC: linkedSignal.model_prediction_c,
            modelRoundedTemperatureC: linkedSignal.model_rounded_temperature_c,
            modelPredictionRoute: linkedSignal.model_prediction_route,
            floorTemperatureC: linkedSignal.agreement_temperature_c,
            targetTemperatureC: linkedSignal.target_temperature_c,
            expiresAt: linkedSignal.expires_at,
            orders: entryOrders,
          } : null,
          current: {
            wuSnapshotId: wu.id,
            wuForecastHighF: wu.forecast_high_f,
            wuTemperatureC: (wu.forecast_high_f - 32) * 5 / 9,
            wuRoundedTemperatureC: roundHalfUp((wu.forecast_high_f - 32) * 5 / 9),
            tafSnapshotId: taf.id,
            tafTemperatureC: tafHigh.temperatureC,
            tafIssueTimeUtc: taf.issue_time_utc,
            modelInferenceId: model.id,
            modelPredictionC,
            modelRoundedTemperatureC: model.rounded_tmax,
            modelPredictionRoute: modelDetails.route,
            fusionPredictionC: modelDetails.fusionPredictionC,
            metarPredictionC: modelDetails.metarPredictionC,
            modelTriggerType: model.trigger_type,
            modelTriggerObservedAtUtc: model.trigger_observed_at_utc,
            condition,
          },
          market: {
            lineLabel: line.label,
            yesAssetId: line.yesAssetId,
            noAssetId: line.noAssetId,
            yesQuote,
            noQuote,
          },
        }
        const existingDecision = weatherPositionFuseRepository.getFuseDecision(snapshot.eventSlug, position.asset)
        if (existingDecision) {
          if (existingDecision.action === 'exit') continue
          if (existingDecision.evidence_key === sourceKey
            && (existingDecision.recheck_at == null || Date.parse(existingDecision.recheck_at) > Date.now())) continue
        }
        const decision = await decidePositionRisk({
          stationIcao,
          cityName: snapshot.city.nameEn,
          localDate,
          bucketLabel: line.label,
          marketEndAt: line.marketEndAt ?? null,
          bestBid: noQuote?.bestBid ?? null,
          bestAsk: noQuote?.bestAsk ?? null,
          fused: weatherPositionFuseRepository.isEventFused(snapshot.eventSlug),
          position,
          risk: {
            type: 'signal_condition_invalidated',
            reason: condition.reason,
            latestReport: JSON.stringify(triggerSnapshot),
            triggerType: 'THREE_SOURCE_CONDITION_INVALIDATED',
            frozenFacts: triggerSnapshot,
          },
        }, `${snapshot.eventSlug}:${position.asset}:${sourceKey}`)
        if (decision.action === 'hold') {
          const recheckAt = decision.recheck_in_minutes != null
            ? new Date(Date.now() + decision.recheck_in_minutes * 60_000).toISOString()
            : null
          weatherPositionFuseRepository.recordFuseDecision({
            eventSlug: snapshot.eventSlug,
            assetId: position.asset,
            action: 'hold',
            reason: decision.reason,
            recheckAt,
            evidenceKey: sourceKey,
          })
          continue
        }
        weatherPositionFuseRepository.recordFuseDecision({
          eventSlug: snapshot.eventSlug,
          assetId: position.asset,
          action: 'exit',
          reason: decision.reason,
          recheckAt: null,
          evidenceKey: sourceKey,
        })
        const result = await weatherPositionFuseExecutor.executeCondition({
          cityName: snapshot.city.nameEn,
          stationIcao,
          eventId: snapshot.eventId,
          eventSlug: snapshot.eventSlug,
          localDate,
          bucketLabel: line.label,
          signalId: linkedSignal?.id ?? null,
          position,
          sourceKey,
          evaluatedAt,
          reason: decision.reason,
          snapshot: { triggerSnapshot, agentDecision: decision },
          marketLadder: this.captureMarketLadder(snapshot),
        })
        if (result.positions > 0) triggered += 1
      } catch (error) {
        this.options.onError?.(error instanceof Error ? error : new Error(String(error)))
      }
    }
    return { checked, invalid, triggered }
  }

  private publish() {
    this.options.onStatus?.({ ...this.status })
  }
}
