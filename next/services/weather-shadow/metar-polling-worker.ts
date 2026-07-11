import type { City } from '@/app/weatherlist/types'
import { fetchAviationMetarHistory, type ParsedMetarObservation } from './aviation-metar-client'
import { evaluateMetarMarketCandidates, type MetarMarketLine, type MetarNoOrderCandidate } from './metar-market-candidates'
import { eligibleMetarPollingStations, type MetarPollingOptions } from './metar-polling-schedule'
import { MetarDailyHighTracker, metarCityLocalDate } from './metar-temperature-state'

type MetarMarketSnapshot = {
  city: City
  lines: MetarMarketLine[]
}

export type MetarPollingWorkerOptions = {
  polling?: MetarPollingOptions
  pollIntervalMs?: number
  noAskCap?: number
  getMarketSnapshots: () => ReadonlyArray<MetarMarketSnapshot>
  onError?: (error: Error) => void
  onCandidates?: (candidates: ReadonlyArray<MetarNoOrderCandidate>) => void
}

const MIN_POLL_INTERVAL_MS = 60_000
const HISTORY_HOURS = 24

function latestRowsByIcao(rows: ReadonlyArray<ParsedMetarObservation>) {
  const byIcao = new Map<string, ParsedMetarObservation[]>()
  for (const row of rows) {
    const current = byIcao.get(row.icao) ?? []
    current.push(row)
    byIcao.set(row.icao, current)
  }
  return byIcao
}

export class MetarPollingWorker {
  private readonly tracker = new MetarDailyHighTracker()
  private readonly seededCityDates = new Set<string>()
  private readonly pollIntervalMs: number
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private tickInFlight = false

  constructor(private readonly options: MetarPollingWorkerOptions) {
    const requested = options.pollIntervalMs ?? MIN_POLL_INTERVAL_MS
    this.pollIntervalMs = Math.max(MIN_POLL_INTERVAL_MS, requested)
  }

  start() {
    if (this.running) return
    this.running = true
    void this.tick()
    this.timer = setInterval(() => void this.tick(), this.pollIntervalMs)
  }

  stop() {
    this.running = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private async tick() {
    if (!this.running || this.tickInFlight) return
    this.tickInFlight = true
    try {
      const now = new Date()
      const snapshots = this.options.getMarketSnapshots()
      const snapshotByIcao = new Map(
        snapshots
          .filter((snapshot) => Boolean(snapshot.city.airportCode))
          .map((snapshot) => [snapshot.city.airportCode!.trim().toUpperCase(), snapshot]),
      )
      const eligible = eligibleMetarPollingStations(
        snapshots.map((snapshot) => snapshot.city),
        now,
        this.options.polling,
      )
      const activeSnapshots = eligible
        .map(({ polling }) => (polling.icao ? snapshotByIcao.get(polling.icao) : undefined))
        .filter((snapshot): snapshot is MetarMarketSnapshot => snapshot != null)
      if (!activeSnapshots.length) return

      const needsSeed = activeSnapshots.some((snapshot) => {
        const key = `${snapshot.city.id}:${metarCityLocalDate(snapshot.city, now)}`
        return !this.seededCityDates.has(key)
      })
      const rows = await fetchAviationMetarHistory(
        activeSnapshots.map((snapshot) => snapshot.city.airportCode!),
        needsSeed ? { hours: HISTORY_HOURS } : {},
      )
      const rowsByIcao = latestRowsByIcao(rows)
      const candidates: MetarNoOrderCandidate[] = []

      for (const snapshot of activeSnapshots) {
        const icao = snapshot.city.airportCode!.trim().toUpperCase()
        const stationRows = rowsByIcao.get(icao) ?? []
        if (!stationRows.length) continue

        const dateKey = `${snapshot.city.id}:${metarCityLocalDate(snapshot.city, now)}`
        if (!this.seededCityDates.has(dateKey)) {
          this.tracker.seed(snapshot.city, stationRows)
          this.seededCityDates.add(dateKey)
          continue
        }

        const latest = stationRows[stationRows.length - 1]
        const result = evaluateMetarMarketCandidates(this.tracker, snapshot.city, latest, snapshot.lines, {
          maxNoAsk: this.options.noAskCap,
        })
        candidates.push(...result.decisions)
      }

      if (candidates.length) this.options.onCandidates?.(candidates)
    } catch (error) {
      this.options.onError?.(error instanceof Error ? error : new Error(String(error)))
    } finally {
      this.tickInFlight = false
    }
  }
}
