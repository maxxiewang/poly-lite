import type { City } from '@/app/weatherlist/types'
import { fetchLatestAviationMetars, type ParsedMetarObservation } from '@/services/metar-trader/aviation-metar-client'
import { metarCityLocalDate } from '@/services/metar-trader/metar-temperature-state'
import { detectAbnormalWeather } from './abnormal-weather'
import { weatherPositionFuseExecutor } from './weather-position-fuse-executor'

type FuseMarketSnapshot = {
  city: City
  eventId: number
  eventSlug: string
  eventTitle: string
}

export type WeatherPositionFuseWorkerStatus = {
  enabled: boolean
  lastPollAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
  activeStationCount: number
  abnormalStationCount: number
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
  private status: WeatherPositionFuseWorkerStatus = {
    enabled: false, lastPollAt: null, lastSuccessAt: null, lastError: null,
    activeStationCount: 0, abnormalStationCount: 0, lastTriggerAt: null,
  }

  constructor(private readonly options: {
    getMarketSnapshots: () => ReadonlyArray<FuseMarketSnapshot>
    pollIntervalMs?: number
    maxObservationAgeMs?: number
    onStatus?: (status: WeatherPositionFuseWorkerStatus) => void
    onError?: (error: Error) => void
  }) {
    this.pollIntervalMs = Math.max(60_000, options.pollIntervalMs ?? 60_000)
    this.maxObservationAgeMs = Math.max(15 * 60_000, options.maxObservationAgeMs ?? 90 * 60_000)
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
      const observations: ParsedMetarObservation[] = []
      for (const batch of chunks(Array.from(byStation.keys()), 20)) {
        observations.push(...await fetchLatestAviationMetars(batch))
      }

      let abnormalStationCount = 0
      const now = new Date()
      for (const observation of observations) {
        const snapshot = byStation.get(observation.icao)
        if (!snapshot) continue
        const observedAtMs = Date.parse(observation.observedAt)
        const observationAgeMs = now.getTime() - observedAtMs
        if (!Number.isFinite(observedAtMs) || observationAgeMs < -5 * 60_000 || observationAgeMs > this.maxObservationAgeMs) continue
        // A fresh report from just before local midnight belongs to yesterday's
        // contract and must never liquidate a position in today's event.
        if (metarCityLocalDate(snapshot.city, new Date(observedAtMs)) !== metarCityLocalDate(snapshot.city, now)) continue
        const abnormal = detectAbnormalWeather(observation.raw)
        if (!abnormal.length) continue
        abnormalStationCount += 1
        try {
          const result = await weatherPositionFuseExecutor.execute({
            cityName: snapshot.city.nameEn,
            stationIcao: observation.icao,
            eventId: snapshot.eventId,
            eventSlug: snapshot.eventSlug,
            observation,
            abnormal,
          })
          if (result.positions > 0) this.status.lastTriggerAt = new Date().toISOString()
        } catch (error) {
          this.options.onError?.(error instanceof Error ? error : new Error(String(error)))
        }
      }
      this.status.abnormalStationCount = abnormalStationCount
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

  private publish() {
    this.options.onStatus?.({ ...this.status })
  }
}
