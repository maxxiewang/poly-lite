import type { City } from '@/app/weatherlist/types'
import { fetchAviationMetarHistory, type ParsedMetarObservation } from './aviation-metar-client'
import { evaluateMetarMarketCandidates, type MetarMarketLine, type MetarNoOrderCandidate } from './metar-market-candidates'
import { eligibleMetarPollingStations, metarStationPollingState, type MetarPollingOptions } from './metar-polling-schedule'
import { MetarDailyHighTracker, metarCityLocalDate } from './metar-temperature-state'

type MetarMarketSnapshot = {
  city: City
  lines: MetarMarketLine[]
}

export type MetarPollingCandidate = {
  city: City
  candidate: MetarNoOrderCandidate
}

export type MetarRealtimeIngestResult = {
  received: number
  evaluated: number
  candidates: number
  ignored: { missingMarket: number; missingBaseline: number; outsideWindow: number; completedWindow: number }
  outcomes: Array<{ dedupeKey: string; status: 'evaluated' | 'ignored'; detail: string }>
}

export type MetarPollingWorkerOptions = {
  polling?: MetarPollingOptions
  pollIntervalMs?: number
  noAskCap?: number
  getMarketSnapshots: () => ReadonlyArray<MetarMarketSnapshot>
  shouldPollStation?: (city: City) => boolean
  isReportWindowCompleted?: (input: { stationIcao: string; localDate: string; reportMinute: number }) => boolean
  onReportWindowCompleted?: (input: { stationIcao: string; localDate: string; reportMinute: number; dedupeKey: string }) => void
  onError?: (error: Error) => void
  onCandidates?: (candidates: ReadonlyArray<MetarPollingCandidate>) => void | Promise<void>
  onStatus?: (status: MetarPollingStatus) => void
}

export type MetarPollingStatus = {
  enabled: boolean
  lastPollAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
  consecutiveErrors: number
  rateLimitedUntil: string | null
  activeStationCount: number
  lastCandidateCount: number
  lastCandidateAt: string | null
}

const MIN_POLL_INTERVAL_MS = 60_000
const HISTORY_HOURS = 24
const RATE_LIMIT_COOLDOWN_MS = 5 * 60_000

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
  private status: MetarPollingStatus = {
    enabled: false,
    lastPollAt: null,
    lastSuccessAt: null,
    lastError: null,
    consecutiveErrors: 0,
    rateLimitedUntil: null,
    activeStationCount: 0,
    lastCandidateCount: 0,
    lastCandidateAt: null,
  }

  constructor(private readonly options: MetarPollingWorkerOptions) {
    const requested = options.pollIntervalMs ?? MIN_POLL_INTERVAL_MS
    this.pollIntervalMs = Math.max(MIN_POLL_INTERVAL_MS, requested)
  }

  start() {
    if (this.running) return
    this.running = true
    this.status.enabled = true
    this.publishStatus()
    void this.tick()
    this.timer = setInterval(() => void this.tick(), this.pollIntervalMs)
  }

  stop() {
    this.running = false
    this.status.enabled = false
    this.publishStatus()
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  hasDailyBaseline(city: City, date = new Date()) {
    return this.seededCityDates.has(`${city.id}:${metarCityLocalDate(city, date)}`)
  }

  async primeStations(icaos: ReadonlyArray<string>) {
    const allowed = new Set(icaos.map((icao) => icao.trim().toUpperCase()))
    const snapshots = this.options.getMarketSnapshots().filter((snapshot) => {
      const icao = snapshot.city.airportCode?.trim().toUpperCase()
      return Boolean(icao && allowed.has(icao) && !this.hasDailyBaseline(snapshot.city))
    })
    if (!snapshots.length) return
    const rowsByIcao = latestRowsByIcao(await fetchAviationMetarHistory(snapshots.map((snapshot) => snapshot.city.airportCode!), { hours: HISTORY_HOURS }))
    for (const snapshot of snapshots) {
      const rows = rowsByIcao.get(snapshot.city.airportCode!.trim().toUpperCase()) ?? []
      if (!rows.length) continue
      this.tracker.seed(snapshot.city, rows)
      this.seededCityDates.add(`${snapshot.city.id}:${metarCityLocalDate(snapshot.city, new Date())}`)
    }
  }

  async ingestRealtimeObservations(rows: ReadonlyArray<ParsedMetarObservation>): Promise<MetarRealtimeIngestResult> {
    const snapshots = new Map(this.options.getMarketSnapshots().map((snapshot) => [snapshot.city.airportCode?.trim().toUpperCase(), snapshot]))
    const candidates: MetarPollingCandidate[] = []
    const ignored = { missingMarket: 0, missingBaseline: 0, outsideWindow: 0, completedWindow: 0 }
    const outcomes: MetarRealtimeIngestResult['outcomes'] = []
    let evaluated = 0
    for (const observation of rows) {
      const snapshot = snapshots.get(observation.icao)
      if (!snapshot) { ignored.missingMarket += 1; outcomes.push({ dedupeKey: observation.dedupeKey, status: 'ignored', detail: 'missing_market' }); continue }
      if (!this.hasDailyBaseline(snapshot.city, new Date(observation.observedAt))) { ignored.missingBaseline += 1; outcomes.push({ dedupeKey: observation.dedupeKey, status: 'ignored', detail: 'missing_daily_baseline' }); continue }
      const polling = metarStationPollingState(snapshot.city, new Date(), this.options.polling)
      if (!polling.eligible || !polling.icao || polling.activeReportMinute == null) { ignored.outsideWindow += 1; outcomes.push({ dedupeKey: observation.dedupeKey, status: 'ignored', detail: 'outside_report_window' }); continue }
      if (this.options.isReportWindowCompleted?.({ stationIcao: polling.icao, localDate: metarCityLocalDate(snapshot.city, new Date(observation.observedAt)), reportMinute: polling.activeReportMinute })) { ignored.completedWindow += 1; outcomes.push({ dedupeKey: observation.dedupeKey, status: 'ignored', detail: 'report_window_already_completed' }); continue }
      const result = evaluateMetarMarketCandidates(this.tracker, snapshot.city, observation, snapshot.lines, { maxNoAsk: this.options.noAskCap })
      evaluated += 1
      outcomes.push({ dedupeKey: observation.dedupeKey, status: 'evaluated', detail: 'signal_rules_evaluated' })
      candidates.push(...result.decisions.map((candidate) => ({ city: snapshot.city, candidate })))
      if (!result.highUpdate.duplicate && !result.highUpdate.stale) {
        this.options.onReportWindowCompleted?.({ stationIcao: polling.icao, localDate: result.highUpdate.localDate, reportMinute: polling.activeReportMinute, dedupeKey: observation.dedupeKey })
      }
    }
    if (candidates.length) await this.options.onCandidates?.(candidates)
    if (rows.length) {
      this.status.lastSuccessAt = new Date().toISOString()
      this.status.lastCandidateCount = candidates.length
      if (candidates.length) this.status.lastCandidateAt = new Date().toISOString()
      this.publishStatus()
    }
    return { received: rows.length, evaluated, candidates: candidates.length, ignored, outcomes }
  }

  private async tick() {
    if (!this.running || this.tickInFlight) return
    const rateLimitedUntil = this.status.rateLimitedUntil ? Date.parse(this.status.rateLimitedUntil) : NaN
    if (Number.isFinite(rateLimitedUntil) && Date.now() < rateLimitedUntil) return
    this.tickInFlight = true
    try {
      const now = new Date()
      this.status.lastPollAt = now.toISOString()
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
        .map(({ city, polling }) => ({ city, polling, snapshot: polling.icao ? snapshotByIcao.get(polling.icao) : undefined }))
        .filter((item): item is { city: City; polling: NonNullable<typeof eligible[number]>['polling']; snapshot: MetarMarketSnapshot } => item.snapshot != null)
        .filter(({ city }) => this.options.shouldPollStation?.(city) ?? true)
        .filter(({ city, polling }) => !this.options.isReportWindowCompleted?.({
          stationIcao: polling.icao!, localDate: metarCityLocalDate(city, now), reportMinute: polling.activeReportMinute!,
        }))
      this.status.activeStationCount = activeSnapshots.length
      if (!activeSnapshots.length) {
        this.status.lastSuccessAt = now.toISOString()
        this.status.lastError = null
        this.status.consecutiveErrors = 0
        this.publishStatus()
        return
      }

      const needsSeed = activeSnapshots.some(({ snapshot }) => {
        const key = `${snapshot.city.id}:${metarCityLocalDate(snapshot.city, now)}`
        return !this.seededCityDates.has(key)
      })
      const rows = await fetchAviationMetarHistory(
        activeSnapshots.map(({ snapshot }) => snapshot.city.airportCode!),
        needsSeed ? { hours: HISTORY_HOURS } : {},
      )
      const rowsByIcao = latestRowsByIcao(rows)
      const candidates: MetarPollingCandidate[] = []

      for (const { city, polling, snapshot } of activeSnapshots) {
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
        candidates.push(...result.decisions.map((candidate) => ({ city: snapshot.city, candidate })))
        if (!result.highUpdate.duplicate && !result.highUpdate.stale) {
          this.options.onReportWindowCompleted?.({
            stationIcao: polling.icao!,
            localDate: result.highUpdate.localDate,
            reportMinute: polling.activeReportMinute!,
            dedupeKey: latest.dedupeKey,
          })
        }
      }

      if (candidates.length) await this.options.onCandidates?.(candidates)
      this.status.lastSuccessAt = new Date().toISOString()
      this.status.lastError = null
      this.status.consecutiveErrors = 0
      this.status.rateLimitedUntil = null
      this.status.lastCandidateCount = candidates.length
      if (candidates.length) this.status.lastCandidateAt = new Date().toISOString()
      this.publishStatus()
    } catch (error) {
      const resolved = error instanceof Error ? error : new Error(String(error))
      this.status.lastError = resolved.message
      this.status.consecutiveErrors += 1
      if (/HTTP 429\b/.test(resolved.message)) {
        this.status.rateLimitedUntil = new Date(Date.now() + RATE_LIMIT_COOLDOWN_MS).toISOString()
      }
      this.publishStatus()
      this.options.onError?.(resolved)
    } finally {
      this.tickInFlight = false
    }
  }

  private publishStatus() {
    this.options.onStatus?.({ ...this.status })
  }
}
