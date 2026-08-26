import { createHash } from 'node:crypto'

import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { logSqliteLock } from '@/database/db'
import { aviationTafForecastRepository, type AviationTafSnapshotRow } from '@/database/repositories/aviation-taf-forecast-repository'
import {
  weatherModelInferenceRepository,
  type WeatherModelMetarRow,
  type WeatherModelTriggerType,
} from '@/database/repositories/weather-model-inference-repository'
import { collectAviationTafForecasts } from '@/services/aviation-taf-forecast-service'
import {
  fetchAviationMetarHistory,
  fetchIemMetarHistory,
  fetchSkyviewerZsjnMetarHistory,
  type ParsedMetarObservation,
} from '@/services/metar-trader/aviation-metar-client'
import { requestWeatherModelInference, type WeatherModelInferenceRequest } from './weather-model-inference-client'

type StationConfig = {
  city: City
  station: string
  modelVersion: string
}

const DEFAULT_INTERVAL_MS = 60_000
const DEFAULT_STATION_CONCURRENCY = 6
const DEFAULT_TAF_POLL_INTERVAL_MS = 60_000
const HISTORY_HOURS = 26
const MODEL_LOOKBACK_HOURS = 24
const MAXIMUM_METAR_AGE_MINUTES = 90
const IEM_FALLBACK_COOLDOWN_MS = 15 * 60_000
const SKYVIEWER_ZSJN_STATION = 'ZSJN'
const SKYVIEWER_RETRY_DELAY_MS = 5 * 60_000

function metarHistoryGaps(rows: WeatherModelMetarRow[], asOf: Date) {
  const ordered = rows
    .map((row) => ({ row, time: Date.parse(row.observed_at_utc) }))
    .filter((item) => Number.isFinite(item.time) && item.time <= asOf.getTime())
    .sort((left, right) => left.time - right.time)
  const currentAnchor = new Date(asOf)
  currentAnchor.setUTCMinutes(0, 0, 0)
  const gaps: string[] = []
  for (let offset = MODEL_LOOKBACK_HOURS - 1; offset >= 0; offset -= 1) {
    const anchor = new Date(currentAnchor.getTime() - offset * 60 * 60_000)
    const cutoff = offset === 0 ? asOf.getTime() : anchor.getTime()
    let latest: (typeof ordered)[number] | undefined
    for (const item of ordered) {
      if (item.time > cutoff) break
      latest = item
    }
    const ageMinutes = latest ? (cutoff - latest.time) / 60_000 : Number.POSITIVE_INFINITY
    if (ageMinutes > MAXIMUM_METAR_AGE_MINUTES) gaps.push(anchor.toISOString())
  }
  return gaps
}

function enabledStations(): StationConfig[] {
  const requested = (process.env.WEATHER_MODEL_STATIONS ?? 'ZBAA')
    .split(',').map((value) => value.trim().toUpperCase()).filter(Boolean)
  const versions = (() => {
    try { return JSON.parse(process.env.WEATHER_MODEL_VERSIONS ?? '{}') as Record<string, string> } catch { return {} }
  })()
  return requested.map((station) => {
    const city = cities.find((item) => item.airportCode?.trim().toUpperCase() === station)
    if (!city) throw new Error(`Weather model station is not configured in cities: ${station}`)
    return { city, station, modelVersion: versions[station] ?? 'standard_07_15_v1' }
  })
}

function localParts(date: Date, timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((part) => [part.type, part.value]))
  const hour = Number(parts.hour) === 24 ? 0 : Number(parts.hour)
  return { localDate: `${parts.year}-${parts.month}-${parts.day}`, localHour: hour }
}

function metarTrigger(row: ParsedMetarObservation): WeatherModelTriggerType {
  if (row.metarType === 'SPECI') return row.isCorrection ? 'SPECI_COR' : 'SPECI_NEW'
  return row.isCorrection ? 'METAR_COR' : 'METAR_NEW'
}

function tafTrigger(row: AviationTafSnapshotRow): WeatherModelTriggerType {
  if (row.report_type === 'amd') return 'TAF_AMD'
  if (row.report_type === 'cor') return 'TAF_COR'
  if (row.report_type === 'cnl') return 'TAF_CNL'
  return 'TAF_NEW'
}

function asMetarRequest(rows: WeatherModelMetarRow[]): WeatherModelInferenceRequest['metarReports'] {
  return rows.map((row) => ({
    id: row.id, raw: row.raw_metar, reportType: row.report_type,
    isCorrection: Boolean(row.is_correction), observedAtUtc: row.observed_at_utc,
    receivedAtUtc: row.received_at_utc, contentHash: row.content_hash,
  }))
}

function asTafRequest(rows: AviationTafSnapshotRow[]): WeatherModelInferenceRequest['tafReports'] {
  return rows.map((row) => ({
    id: row.id, raw: row.raw_taf, reportType: row.report_type,
    issuedAtUtc: row.issue_time_utc, collectedAtUtc: row.collected_at_utc,
    contentHash: row.content_hash,
  }))
}

async function mapWithConcurrency<T>(items: T[], concurrency: number, task: (item: T) => Promise<void>) {
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const item = items[cursor++]
      await task(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
}

export class WeatherModelInferenceWorker {
  private readonly stations = enabledStations()
  private readonly intervalMs = Math.max(15_000, Number(process.env.WEATHER_MODEL_POLL_INTERVAL_MS ?? DEFAULT_INTERVAL_MS))
  private readonly stationConcurrency = Math.max(1, Math.min(12, Number(process.env.WEATHER_MODEL_STATION_CONCURRENCY ?? DEFAULT_STATION_CONCURRENCY)))
  private readonly tafPollIntervalMs = Math.max(60_000, Number(process.env.WEATHER_MODEL_TAF_POLL_INTERVAL_MS ?? DEFAULT_TAF_POLL_INTERVAL_MS))
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private tafRefreshInFlight = false
  private nextTafRefreshAt = 0
  private readonly iemFallbackAttemptAt = new Map<string, number>()
  private skyviewerZsjnRows: ParsedMetarObservation[] | null = null
  private skyviewerZsjnRefreshAt = 0
  private skyviewerZsjnRetryAt = 0

  start() {
    weatherModelInferenceRepository.ensureTables()
    if (this.timer) return
    void this.tick()
    this.timer = setInterval(() => void this.tick(), this.intervalMs)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private async tick() {
    if (this.running) return
    this.running = true
    try {
      // METAR/SPECI is the latency-sensitive trigger.  Fetch stations in a
      // bounded parallel pool so a slow upstream request for one airport does
      // not make newer reports at later stations wait in a serial queue.
      await mapWithConcurrency(this.stations, this.stationConcurrency, async (station) => {
        const startedAt = Date.now()
        try {
          await this.processMetar(station)
        } catch (error) {
          logSqliteLock(`weather-model.metar.${station.station}`, error, startedAt)
          console.warn(
            `[WEATHER-MODEL] station=${station.station} source=METAR unavailable; retrying next tick: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      })
      this.scheduleTafRefresh()
    } catch (error) {
      console.error('[WEATHER-MODEL] tick failed', error)
    } finally {
      this.running = false
    }
  }

  private scheduleTafRefresh() {
    if ((process.env.WEATHER_MODEL_COLLECT_TAF ?? 'true').toLowerCase() === 'false') return
    if (this.tafRefreshInFlight || Date.now() < this.nextTafRefreshAt) return
    this.nextTafRefreshAt = Date.now() + this.tafPollIntervalMs
    void this.refreshTaf()
  }

  private async refreshTaf() {
    this.tafRefreshInFlight = true
    try {
      await collectAviationTafForecasts({ cityIds: this.stations.map(({ city }) => city.id), concurrency: 3 })
      await mapWithConcurrency(this.stations, this.stationConcurrency, async (station) => {
        const startedAt = Date.now()
        try {
          await this.processTafUpdates(station)
        } catch (error) {
          logSqliteLock(`weather-model.taf.${station.station}`, error, startedAt)
          console.warn(
            `[WEATHER-MODEL] station=${station.station} source=TAF processing failed; retrying next tick: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      })
    } catch (error) {
      logSqliteLock('weather-model.taf-refresh', error)
      console.error('[WEATHER-MODEL] TAF refresh failed', error)
    } finally {
      this.tafRefreshInFlight = false
    }
  }

  private async processMetar(config: StationConfig) {
    const before = weatherModelInferenceRepository.listRecentMetar(
      config.station, new Date(Date.now() - HISTORY_HOURS * 60 * 60_000).toISOString(),
    )
    let fetched: ParsedMetarObservation[] = []
    let primaryError: unknown = null
    try {
      fetched = await fetchAviationMetarHistory([config.station], { hours: 24 })
    } catch (error) {
      primaryError = error
      console.warn(
        `[WEATHER-MODEL] station=${config.station} source=AVIATION_WEATHER unavailable; checking IEM fallback: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (config.station === SKYVIEWER_ZSJN_STATION && !fetched.length) {
      try {
        fetched = await this.fetchSkyviewerZsjnHistory()
        if (fetched.length) console.log(`[WEATHER-MODEL] station=${config.station} source=SKYVIEWER_ZSJN rows=${fetched.length}`)
      } catch (error) {
        console.warn(
          `[WEATHER-MODEL] station=${config.station} source=SKYVIEWER_ZSJN unavailable; preserving primary/IEM path: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    const inserted: Array<{ parsed: ParsedMetarObservation; id: number }> = []
    for (const row of fetched) {
      const result = weatherModelInferenceRepository.insertMetar({
        stationIcao: row.icao, reportType: row.metarType, isCorrection: row.isCorrection,
        observedAtUtc: row.observedAt, receivedAtUtc: row.receivedAt, identityKey: row.identityKey,
        contentHash: row.contentHash, rawMetar: row.raw, temperatureC: row.temperatureC,
      })
      if (result.inserted) inserted.push({ parsed: row, id: result.id })
    }

    const latestPrimary = fetched.at(-1)
    const referenceAt = latestPrimary ? new Date(latestPrimary.observedAt) : new Date()
    let recent = weatherModelInferenceRepository.listRecentMetar(
      config.station, new Date(referenceAt.getTime() - HISTORY_HOURS * 60 * 60_000).toISOString(),
    )
    let gaps = metarHistoryGaps(recent, referenceAt)
    const fallbackDue = primaryError != null || !fetched.length || gaps.length > 0
    const lastFallbackAttempt = this.iemFallbackAttemptAt.get(config.station) ?? 0
    let fallbackInserted: Array<{ parsed: ParsedMetarObservation; id: number }> = []
    if (fallbackDue && Date.now() - lastFallbackAttempt >= IEM_FALLBACK_COOLDOWN_MS) {
      this.iemFallbackAttemptAt.set(config.station, Date.now())
      try {
        const fallback = await fetchIemMetarHistory(config.station, { hours: HISTORY_HOURS, endAt: referenceAt })
        for (const row of fallback) {
          const result = weatherModelInferenceRepository.insertMetar({
            stationIcao: row.icao, reportType: row.metarType, isCorrection: row.isCorrection,
            observedAtUtc: row.observedAt, receivedAtUtc: row.receivedAt, identityKey: row.identityKey,
            contentHash: row.contentHash, rawMetar: row.raw, temperatureC: row.temperatureC,
          })
          if (result.inserted) fallbackInserted.push({ parsed: row, id: result.id })
        }
        recent = weatherModelInferenceRepository.listRecentMetar(
          config.station, new Date(referenceAt.getTime() - HISTORY_HOURS * 60 * 60_000).toISOString(),
        )
        gaps = metarHistoryGaps(recent, referenceAt)
        console.log(
          `[WEATHER-MODEL] station=${config.station} source=IEM_HISTORY_REPAIR inserted=${fallbackInserted.length} remaining_gaps=${gaps.length}`,
        )
      } catch (error) {
        console.warn(
          `[WEATHER-MODEL] station=${config.station} source=IEM_HISTORY_REPAIR failed: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }

    if (primaryError && !fetched.length && gaps.length > 0 && !fallbackInserted.length) throw primaryError
    const metarTriggers = before.length ? inserted : inserted.slice(-1)
    for (const item of metarTriggers) {
      await this.infer(config, {
        triggerType: metarTrigger(item.parsed), sourceId: item.id,
        contentHash: item.parsed.contentHash, observedAtUtc: item.parsed.observedAt,
        receivedAtUtc: item.parsed.receivedAt ?? new Date().toISOString(), metarObservationId: item.id,
      })
    }
    if (!metarTriggers.length && fallbackInserted.length && gaps.length === 0) {
      const latest = recent.filter((row) => Date.parse(row.observed_at_utc) <= referenceAt.getTime()).at(-1)
      if (latest) {
        const repairHash = createHash('sha256').update([
          latest.content_hash,
          ...fallbackInserted.map((item) => item.parsed.contentHash).sort(),
        ].join(':')).digest('hex')
        await this.infer(config, {
          triggerType: 'METAR_HISTORY_REPAIRED', sourceId: latest.id,
          contentHash: repairHash, observedAtUtc: latest.observed_at_utc,
          receivedAtUtc: new Date().toISOString(), metarObservationId: latest.id,
        })
      }
    }
  }

  private async fetchSkyviewerZsjnHistory() {
    const now = Date.now()
    if (this.skyviewerZsjnRows && now < this.skyviewerZsjnRefreshAt) return this.skyviewerZsjnRows
    if (now < this.skyviewerZsjnRetryAt) return this.skyviewerZsjnRows ?? []
    try {
      const rows = await fetchSkyviewerZsjnMetarHistory({ hours: HISTORY_HOURS })
      this.skyviewerZsjnRows = rows
      const nextRefresh = new Date()
      nextRefresh.setUTCMinutes(3, 0, 0)
      if (nextRefresh.getTime() <= now) nextRefresh.setUTCHours(nextRefresh.getUTCHours() + 1)
      this.skyviewerZsjnRefreshAt = nextRefresh.getTime()
      this.skyviewerZsjnRetryAt = 0
      return rows
    } catch (error) {
      this.skyviewerZsjnRetryAt = now + SKYVIEWER_RETRY_DELAY_MS
      throw error
    }
  }

  private async processTafUpdates(config: StationConfig) {
    const recentTaf = aviationTafForecastRepository.getRecentForCity(config.city.id, 100).sort((a, b) => a.id - b.id)
    const state = weatherModelInferenceRepository.getWorkerState(config.station, 'TAF')
    const tafTriggers = state ? recentTaf.filter((row) => row.id > (state.last_source_id ?? 0)) : []
    for (const row of tafTriggers) {
      await this.infer(config, {
        triggerType: tafTrigger(row), sourceId: row.id, contentHash: row.content_hash,
        observedAtUtc: row.issue_time_utc, receivedAtUtc: row.collected_at_utc, tafSnapshotId: row.id,
      })
    }
    const latestTaf = recentTaf.at(-1)
    if (latestTaf) weatherModelInferenceRepository.setWorkerState(config.station, 'TAF', latestTaf.id)
  }

  private async infer(config: StationConfig, trigger: {
    triggerType: WeatherModelTriggerType
    sourceId: number
    contentHash: string
    observedAtUtc: string | null
    receivedAtUtc: string
    metarObservationId?: number
    tafSnapshotId?: number
  }) {
    const asOfUtc = (
      trigger.triggerType.startsWith('METAR') || trigger.triggerType.startsWith('SPECI')
    ) && trigger.observedAtUtc ? trigger.observedAtUtc : trigger.receivedAtUtc
    const asOf = new Date(asOfUtc)
    const local = localParts(asOf, config.city.timezone)
    const since = new Date(asOf.getTime() - HISTORY_HOURS * 60 * 60_000).toISOString()
    const metar = weatherModelInferenceRepository.listRecentMetar(config.station, since)
      .filter((row) => Date.parse(row.observed_at_utc) <= asOf.getTime())
    const taf = aviationTafForecastRepository.getRecentForCity(config.city.id, 100)
      .filter((row) => Date.parse(row.collected_at_utc) <= asOf.getTime())
    const request: WeatherModelInferenceRequest = {
      station: config.station, timezone: config.city.timezone, triggerType: trigger.triggerType,
      asOfUtc, modelVersion: config.modelVersion, metarReports: asMetarRequest(metar), tafReports: asTafRequest(taf),
    }
    const inferenceKey = createHash('sha256').update([
      config.station, config.modelVersion, trigger.triggerType, trigger.contentHash,
    ].join(':')).digest('hex')
    const claim = weatherModelInferenceRepository.claimInference({
      inference_key: inferenceKey, station_icao: config.station, city_id: config.city.id,
      local_date: local.localDate, local_hour: local.localHour, trigger_type: trigger.triggerType,
      trigger_source_id: trigger.sourceId, trigger_content_hash: trigger.contentHash,
      trigger_observed_at_utc: trigger.observedAtUtc, trigger_received_at_utc: trigger.receivedAtUtc,
      model_version: config.modelVersion, taf_snapshot_id: trigger.tafSnapshotId ?? taf.at(0)?.id ?? null,
      metar_observation_id: trigger.metarObservationId ?? metar.at(-1)?.id ?? null, request,
    })
    if (!claim.claimed) return
    const startedAt = Date.now()
    try {
      const response = await requestWeatherModelInference(request)
      weatherModelInferenceRepository.completeInference(claim.row.id, {
        status: response.status, featureSchemaVersion: response.featureSchemaVersion,
        predictedTmaxC: response.predictedTmaxC, roundedTmax: response.roundedTmax,
        maxTemperatureSoFarC: response.maxTemperatureSoFarC,
        latencyMs: Date.now() - startedAt, response,
      })
      console.log(`[WEATHER-MODEL] station=${config.station} trigger=${trigger.triggerType} status=${response.status} prediction=${response.predictedTmaxC ?? '--'}C`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logSqliteLock(`weather-model.infer.${config.station}`, error, startedAt)
      try {
        weatherModelInferenceRepository.completeInference(claim.row.id, {
          status: 'failed', latencyMs: Date.now() - startedAt, error: message,
          response: { error: message },
        })
      } catch (persistenceError) {
        logSqliteLock(`weather-model.inference-failure-state.${config.station}`, persistenceError)
        console.error(`[WEATHER-MODEL] station=${config.station} failed to persist inference failure`, persistenceError)
      }
      console.error(`[WEATHER-MODEL] station=${config.station} trigger=${trigger.triggerType} failed=${message}`)
    }
  }
}
