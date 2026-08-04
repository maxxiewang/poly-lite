import { createHash } from 'node:crypto'

import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { aviationTafForecastRepository, type AviationTafSnapshotRow } from '@/database/repositories/aviation-taf-forecast-repository'
import {
  weatherModelInferenceRepository,
  type WeatherModelMetarRow,
  type WeatherModelTriggerType,
} from '@/database/repositories/weather-model-inference-repository'
import { collectAviationTafForecasts } from '@/services/aviation-taf-forecast-service'
import { fetchAviationMetarHistory, type ParsedMetarObservation } from '@/services/metar-trader/aviation-metar-client'
import { requestWeatherModelInference, type WeatherModelInferenceRequest } from './weather-model-inference-client'

type StationConfig = {
  city: City
  station: string
  modelVersion: string
}

const DEFAULT_INTERVAL_MS = 60_000
const HISTORY_HOURS = 26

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

export class WeatherModelInferenceWorker {
  private readonly stations = enabledStations()
  private readonly intervalMs = Math.max(15_000, Number(process.env.WEATHER_MODEL_POLL_INTERVAL_MS ?? DEFAULT_INTERVAL_MS))
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false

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
      for (const station of this.stations) {
        try {
          await this.processMetar(station)
        } catch (error) {
          console.warn(
            `[WEATHER-MODEL] station=${station.station} source=METAR unavailable; retrying next tick: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      }
      if ((process.env.WEATHER_MODEL_COLLECT_TAF ?? 'true').toLowerCase() !== 'false') {
        await collectAviationTafForecasts({ cityIds: this.stations.map(({ city }) => city.id), concurrency: 3 })
      }
      for (const station of this.stations) {
        try {
          await this.processTafUpdates(station)
        } catch (error) {
          console.warn(
            `[WEATHER-MODEL] station=${station.station} source=TAF processing failed; retrying next tick: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      }
    } catch (error) {
      console.error('[WEATHER-MODEL] tick failed', error)
    } finally {
      this.running = false
    }
  }

  private async processMetar(config: StationConfig) {
    const before = weatherModelInferenceRepository.listRecentMetar(
      config.station, new Date(Date.now() - HISTORY_HOURS * 60 * 60_000).toISOString(),
    )
    const fetched = await fetchAviationMetarHistory([config.station], { hours: 24 })
    const inserted: Array<{ parsed: ParsedMetarObservation; id: number }> = []
    for (const row of fetched) {
      const result = weatherModelInferenceRepository.insertMetar({
        stationIcao: row.icao, reportType: row.metarType, isCorrection: row.isCorrection,
        observedAtUtc: row.observedAt, receivedAtUtc: row.receivedAt, identityKey: row.identityKey,
        contentHash: row.contentHash, rawMetar: row.raw, temperatureC: row.temperatureC,
      })
      if (result.inserted) inserted.push({ parsed: row, id: result.id })
    }
    const metarTriggers = before.length ? inserted : inserted.slice(-1)
    for (const item of metarTriggers) {
      await this.infer(config, {
        triggerType: metarTrigger(item.parsed), sourceId: item.id,
        contentHash: item.parsed.contentHash, observedAtUtc: item.parsed.observedAt,
        receivedAtUtc: item.parsed.receivedAt ?? new Date().toISOString(), metarObservationId: item.id,
      })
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
      weatherModelInferenceRepository.completeInference(claim.row.id, {
        status: 'failed', latencyMs: Date.now() - startedAt, error: message,
        response: { error: message },
      })
      console.error(`[WEATHER-MODEL] station=${config.station} trigger=${trigger.triggerType} failed=${message}`)
    }
  }
}
