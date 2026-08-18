import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import {
  modelAgreementTraderRepository,
  type ModelAgreementOrderRow,
  type ModelAgreementSignalRow,
} from '@/database/repositories/model-agreement-trader-repository'
import { weatherComForecastRepository } from '@/database/repositories/weather-com-forecast-repository'
import { weatherModelInferenceRepository, type WeatherModelInferenceRow } from '@/database/repositories/weather-model-inference-repository'
import { cancelPolymarketOrder, fetchPolymarketOrder, placePolymarketGtdOrder } from '@/services/polymarket/fak-order-client'
import { MetarMarketFeed } from '@/services/metar-trader/metar-market-feed'
import { parseTemperatureBucket } from '@/services/metar-trader/metar-temperature-state'
import { sendBarkNotification } from '@/services/notifications/bark-notifier'

const EPSILON = 1e-9
const DEFAULT_POLL_INTERVAL_MS = 1_000
const DEFAULT_MIN_YES_BID = 0.50
const DEFAULT_MAX_YES_PRICE = 0.95
const DEFAULT_MIN_NO_PRICE = 0.05
const DEFAULT_MAX_NO_PRICE = 0.50
const DEFAULT_GTD_SHARES = 5
const DEFAULT_MIN_NOTIONAL_USD = 1
const DEFAULT_REPRICE_STEP = 0.01
const DEFAULT_TAKER_AFTER_CANCELLATIONS = 2
const DEFAULT_TAKER_MAX_SPREAD = 0.10
const DEFAULT_TAKER_SHARES = 5
const ORDER_STATUS_REFRESH_MS = 5_000
const DEFAULT_MAX_INFERENCE_AGE_MS = 10 * 60_000
const DEFAULT_MAX_QUOTE_AGE_MS = 10_000
const DEFAULT_NOTIFICATION_DEDUP_MS = 60_000
const DEFAULT_SUBMISSION_RECOVERY_MS = 30_000
const DEFAULT_OPEN_START_LOCAL_HOUR = 9
const DEFAULT_OPEN_END_LOCAL_HOUR = 19
const RETRYABLE_REJECTION_INITIAL_DELAY_MS = 5_000
const RETRYABLE_REJECTION_MAX_DELAY_MS = 60_000

type ModelPredictions = { fusion: number; metar: number; display: string; target: number }
type ModelPredictionAssessment =
  | { kind: 'signal'; predictions: ModelPredictions }
  | { kind: 'disagreed' }
  | { kind: 'ignored' }
type CancelResult = 'cancelled_zero' | 'filled_or_partial' | 'unconfirmed'
type Quote = { bid: number | null; ask: number | null; spread: number | null }
type MarketQuotes = { yes: Quote; no: Quote }
type FactorSnapshotContext = {
  quote?: Quote
  noQuote?: Quote
  limitPrice?: number | null
  actionKey?: string
  order?: Pick<ModelAgreementOrderRow, 'id' | 'yes_bid' | 'yes_ask' | 'execution_bid' | 'execution_ask' | 'spread' | 'limit_price' | 'sequence' | 'status' | 'filled_shares'>
}
type LatestStationInference = {
  city: City
  row: WeatherModelInferenceRow | null
  predictions: ModelPredictions | null
  invalidatesAgreement: boolean
  fresh: boolean
}

function boolEnv(name: string, fallback = false) {
  const value = process.env[name]?.trim().toLowerCase()
  return value ? ['1', 'true', 'yes', 'on'].includes(value) : fallback
}

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isFinite(value) ? value : fallback
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.stack || error.message : String(error)
}

function cents(value: number) {
  return Math.round(value * 100) / 100
}

function isDefinitiveOrderRejection(error: unknown) {
  return /requestrejectederror/i.test(errorMessage(error))
}

export function roundHalfUp(value: number) {
  return Math.sign(value) * Math.floor(Math.abs(value) + 0.5)
}

function localDate(date: Date, timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

function localDateEndUtc(date: string, timezone: string) {
  const [year, month, day] = date.split('-').map(Number)
  const localTomorrowMidnight = Date.UTC(year, month - 1, day + 1, 0, 0, 0)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(localTomorrowMidnight)).map((part) => [part.type, part.value]))
  const displayedAsUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second))
  return new Date(localTomorrowMidnight - (displayedAsUtc - localTomorrowMidnight)).toISOString()
}

function numberFromResponse(response: Record<string, unknown>, name: string) {
  const value = Number(response[name])
  return Number.isFinite(value) ? value : null
}

function assessModelPredictions(row: WeatherModelInferenceRow): ModelPredictionAssessment {
  if (row.status !== 'succeeded') return { kind: 'ignored' }
  try {
    const response = JSON.parse(row.response_json || '{}') as Record<string, unknown>
    const fusion = numberFromResponse(response, 'fusionPredictionC')
    const metar = numberFromResponse(response, 'metarPredictionC')
    if (fusion == null || metar == null) return { kind: 'ignored' }
    const fusionDisplay = fusion.toFixed(1)
    if (fusionDisplay !== metar.toFixed(1)) return { kind: 'disagreed' }
    const target = Number(fusionDisplay)
    // Only matching whole-degree display values (for example 36.0/36.0) are
    // strategy signals. Matching fractional values such as 36.1/36.1 are
    // ignored completely: no market mapping, database row, or invalidation.
    if (!Number.isInteger(target)) return { kind: 'ignored' }
    return { kind: 'signal', predictions: { fusion, metar, display: fusionDisplay, target } }
  } catch {
    return { kind: 'ignored' }
  }
}

export function modelPredictions(row: WeatherModelInferenceRow): ModelPredictions | null {
  const assessment = assessModelPredictions(row)
  return assessment.kind === 'signal' ? assessment.predictions : null
}

function extractOrderId(response: unknown) {
  if (!response || typeof response !== 'object') return null
  const record = response as Record<string, unknown>
  const direct = record.orderId ?? record.orderID ?? record.order_id ?? record.id
  if (typeof direct === 'string' && direct) return direct
  const nested = record.order
  if (!nested || typeof nested !== 'object') return null
  const nestedRecord = nested as Record<string, unknown>
  const nestedId = nestedRecord.orderId ?? nestedRecord.orderID ?? nestedRecord.order_id ?? nestedRecord.id
  return typeof nestedId === 'string' && nestedId ? nestedId : null
}

function exchangeState(response: unknown, requestedShares: number) {
  if (!response || typeof response !== 'object') return { filledShares: null as number | null, price: null as number | null, status: null as string | null }
  const record = response as Record<string, unknown>
  const rawFilled = Number(record.sizeMatched ?? record.size_matched)
  const normalized = Number.isFinite(rawFilled)
    ? rawFilled <= requestedShares + EPSILON ? rawFilled : rawFilled / 1_000_000 <= requestedShares + EPSILON ? rawFilled / 1_000_000 : null
    : null
  const status = typeof (record.status ?? record.orderStatus) === 'string' ? String(record.status ?? record.orderStatus).toLowerCase() : null
  const price = Number(record.price)
  return { filledShares: normalized, price: Number.isFinite(price) ? price : null, status }
}

function targetValueForBucket(targetC: number, unit: 'C' | 'F') {
  return unit === 'F' ? targetC * 9 / 5 + 32 : targetC
}

export function roundedTargetForBucket(targetC: number, unit: 'C' | 'F') {
  return roundHalfUp(targetValueForBucket(targetC, unit))
}

export function noOrderShares(limitPrice: number, baseShares = DEFAULT_GTD_SHARES, minNotionalUsd = DEFAULT_MIN_NOTIONAL_USD) {
  if (!Number.isFinite(limitPrice) || limitPrice <= 0 || limitPrice >= 1) throw new Error(`Invalid NO limit price: ${limitPrice}`)
  if (!Number.isFinite(baseShares) || baseShares <= 0) throw new Error(`Invalid base shares: ${baseShares}`)
  if (!Number.isFinite(minNotionalUsd) || minNotionalUsd <= 0) throw new Error(`Invalid minimum notional: ${minNotionalUsd}`)
  if (baseShares * limitPrice >= minNotionalUsd - EPSILON) return baseShares
  return Math.ceil((minNotionalUsd / limitPrice) * 100) / 100
}

export function noLimitAllowed(limitPrice: number | null, minPrice = DEFAULT_MIN_NO_PRICE, maxPrice = DEFAULT_MAX_NO_PRICE): limitPrice is number {
  return limitPrice != null && Number.isFinite(limitPrice) && limitPrice >= minPrice && limitPrice <= maxPrice
}

export function shouldSweepNoAsk(cancelledGtdCount: number, spread: number | null, requiredCancellations = DEFAULT_TAKER_AFTER_CANCELLATIONS, maxSpread = DEFAULT_TAKER_MAX_SPREAD) {
  return Number.isInteger(cancelledGtdCount) && cancelledGtdCount >= requiredCancellations
    && spread != null && Number.isFinite(spread) && spread >= 0 && spread <= maxSpread + EPSILON
}

function stationSetEnv(name: string) {
  return new Set((process.env[name] ?? '')
    .split(',')
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean))
}

function signalExpiry(localDayEnd: string, marketEndAt: string | null | undefined) {
  const marketEnd = marketEndAt ? Date.parse(marketEndAt) : Number.NaN
  const dayEnd = Date.parse(localDayEnd)
  return Number.isFinite(marketEnd) && marketEnd > Date.now() && marketEnd < dayEnd ? new Date(marketEnd).toISOString() : localDayEnd
}

function price(value: number | null) {
  return value == null || !Number.isFinite(value) ? '--' : value.toFixed(2)
}

function localHour(date: Date, timezone: string) {
  const hour = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, hour: '2-digit', hourCycle: 'h23',
  }).format(date)
  const value = Number(hour)
  return Number.isInteger(value) && value >= 0 && value <= 23 ? value : null
}

function hourEnv(name: string, fallback: number) {
  const value = numberEnv(name, fallback)
  return Number.isInteger(value) && value >= 0 && value <= 23 ? value : fallback
}

function isFreshTimestamp(value: string, maxAgeMs: number) {
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && timestamp <= Date.now() && Date.now() - timestamp <= maxAgeMs
}

function databaseTimestampMs(value: string) {
  return Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(' ', 'T')}Z` : value)
}

export class ModelAgreementTraderWorker {
  private readonly intervalMs = Math.max(500, numberEnv('MODEL_AGREEMENT_TRADER_POLL_INTERVAL_MS', DEFAULT_POLL_INTERVAL_MS))
  private readonly minYesBid = numberEnv('MODEL_AGREEMENT_TRADER_MIN_YES_BID', DEFAULT_MIN_YES_BID)
  private readonly maxYesPrice = numberEnv('MODEL_AGREEMENT_TRADER_MAX_YES_PRICE', DEFAULT_MAX_YES_PRICE)
  private readonly minNoPrice = numberEnv('MODEL_AGREEMENT_TRADER_MIN_NO_PRICE', DEFAULT_MIN_NO_PRICE)
  private readonly maxNoPrice = numberEnv('MODEL_AGREEMENT_TRADER_MAX_NO_PRICE', DEFAULT_MAX_NO_PRICE)
  private readonly gtdShares = numberEnv('MODEL_AGREEMENT_TRADER_GTD_SHARES', DEFAULT_GTD_SHARES)
  private readonly minNotionalUsd = numberEnv('MODEL_AGREEMENT_TRADER_MIN_NOTIONAL_USD', DEFAULT_MIN_NOTIONAL_USD)
  private readonly repriceStep = numberEnv('MODEL_AGREEMENT_TRADER_REPRICE_STEP', DEFAULT_REPRICE_STEP)
  private readonly takerAfterCancellations = Math.max(1, Math.floor(numberEnv('MODEL_AGREEMENT_TRADER_TAKER_AFTER_CANCELLATIONS', DEFAULT_TAKER_AFTER_CANCELLATIONS)))
  private readonly takerMaxSpread = Math.max(0, numberEnv('MODEL_AGREEMENT_TRADER_TAKER_MAX_SPREAD', DEFAULT_TAKER_MAX_SPREAD))
  private readonly takerShares = Math.max(0.01, numberEnv('MODEL_AGREEMENT_TRADER_TAKER_SHARES', DEFAULT_TAKER_SHARES))
  private readonly maxInferenceAgeMs = Math.max(1_000, numberEnv('MODEL_AGREEMENT_TRADER_MAX_INFERENCE_AGE_MS', DEFAULT_MAX_INFERENCE_AGE_MS))
  private readonly maxQuoteAgeMs = Math.max(1_000, numberEnv('MODEL_AGREEMENT_TRADER_MAX_QUOTE_AGE_MS', DEFAULT_MAX_QUOTE_AGE_MS))
  private readonly notificationDedupMs = Math.max(0, numberEnv('MODEL_AGREEMENT_TRADER_NOTIFICATION_DEDUP_MS', DEFAULT_NOTIFICATION_DEDUP_MS))
  private readonly submissionRecoveryMs = Math.max(5_000, numberEnv('MODEL_AGREEMENT_TRADER_SUBMISSION_RECOVERY_MS', DEFAULT_SUBMISSION_RECOVERY_MS))
  private readonly openStartLocalHour = hourEnv('MODEL_AGREEMENT_TRADER_OPEN_START_LOCAL_HOUR', DEFAULT_OPEN_START_LOCAL_HOUR)
  private readonly openEndLocalHour = hourEnv('MODEL_AGREEMENT_TRADER_OPEN_END_LOCAL_HOUR', DEFAULT_OPEN_END_LOCAL_HOUR)
  private readonly blockedStations = stationSetEnv('MODEL_AGREEMENT_TRADER_BLOCKED_STATIONS')
  private readonly feed = new MetarMarketFeed((error) => { if (error) console.warn(`[MODEL-AGREEMENT] market feed: ${error}`) })
  private readonly lastOrderRefreshAt = new Map<number, number>()
  private readonly recentNotifications = new Map<string, number>()
  private readonly notificationsInFlight = new Set<string>()
  private readonly retryableSubmissionAttempts = new Map<number, { count: number; retryAt: number }>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private tickInFlight = false

  start() {
    if (this.running) return
    this.running = true
    modelAgreementTraderRepository.ensureTables()
    if (!boolEnv('MODEL_AGREEMENT_TRADER_ENABLED')) {
      console.log('[MODEL-AGREEMENT] worker disabled by configuration')
      this.keepDisabledWorkerAlive()
      return
    }
    void this.feed.start().then(() => this.tick()).catch((error) => console.error('[MODEL-AGREEMENT] market feed start failed', error))
  }

  stop() {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.feed.stop()
  }

  private schedule() {
    if (this.running && boolEnv('MODEL_AGREEMENT_TRADER_ENABLED')) this.timer = setTimeout(() => void this.tick(), this.intervalMs)
  }

  private notify(title: string, body: string) {
    const key = `${title}\n${body}`
    const now = Date.now()
    const lastAt = this.recentNotifications.get(key)
    if ((lastAt != null && now - lastAt < this.notificationDedupMs) || this.notificationsInFlight.has(key)) return null
    this.recentNotifications.forEach((previousAt, previousKey) => {
      if (now - previousAt > this.notificationDedupMs * 2) this.recentNotifications.delete(previousKey)
    })
    this.notificationsInFlight.add(key)
    const delivery = sendBarkNotification({ title, body, group: 'model-agreement-trader' }).then((result) => {
      if (result.sent) this.recentNotifications.set(key, Date.now())
      return result
    }).finally(() => this.notificationsInFlight.delete(key))
    void delivery
    return delivery
  }

  private recordMonitorNotificationReason(signal: ModelAgreementSignalRow, reason: string, context?: FactorSnapshotContext) {
    this.captureFactorSnapshot(signal, 'waiting', reason, context)
    if (signal.monitor_notification_status === 'sent' || signal.monitor_notification_status === 'sending') return
    modelAgreementTraderRepository.updateSignal(signal.id, {
      monitorNotificationStatus: 'pending',
      monitorNotificationReason: reason,
    })
  }

  private notifyEligibleMonitorSignal(signal: ModelAgreementSignalRow, quotes: MarketQuotes, limitPrice: number, shares: number) {
    if (signal.monitor_notification_status === 'sent' || signal.monitor_notification_status === 'sending') return
    const lastAttemptAt = signal.monitor_notified_at ? databaseTimestampMs(signal.monitor_notified_at) : Number.NaN
    if (signal.monitor_notification_status === 'failed' && Number.isFinite(lastAttemptAt) && Date.now() - lastAttemptAt < this.notificationDedupMs) return
    modelAgreementTraderRepository.updateSignal(signal.id, {
      monitorNotificationStatus: 'sending',
      monitorNotificationReason: null,
    })
    const delivery = this.notify('模型一致信号已监控', `${this.signalSummary(signal)}\nYES 信号 bid/ask：${price(quotes.yes.bid)} / ${price(quotes.yes.ask)}\nNO 执行 bid/ask：${price(quotes.no.bid)} / ${price(quotes.no.ask)}\n将挂 BUY NO：${price(limitPrice)} · ${shares.toFixed(2)} shares。`)
    if (!delivery) {
      modelAgreementTraderRepository.updateSignal(signal.id, {
        monitorNotificationStatus: 'pending',
        monitorNotificationReason: 'Bark 通知正在发送或处于去重窗口',
      })
      return
    }
    void delivery.then((result) => {
      modelAgreementTraderRepository.updateSignal(signal.id, result.sent
        ? { monitorNotificationStatus: 'sent', monitorNotificationReason: null, monitorNotifiedAt: new Date().toISOString() }
        : { monitorNotificationStatus: 'failed', monitorNotificationReason: `Bark 推送失败：${result.reason}`, monitorNotifiedAt: new Date().toISOString() })
    })
  }

  private signalSummary(signal: ModelAgreementSignalRow) {
    return `${signal.city_name} · ${signal.station_icao}\n融合/M 实况：${signal.fusion_prediction_c.toFixed(1)}°C / ${signal.metar_prediction_c.toFixed(1)}°C\n目标：${signal.bucket_label}`
  }

  private keepDisabledWorkerAlive() {
    if (!this.running || boolEnv('MODEL_AGREEMENT_TRADER_ENABLED')) return
    this.timer = setTimeout(() => this.keepDisabledWorkerAlive(), 60_000)
  }

  private async tick() {
    if (!this.running || this.tickInFlight || !boolEnv('MODEL_AGREEMENT_TRADER_ENABLED')) return
    this.tickInFlight = true
    try {
      const latestByStation = new Map<string, LatestStationInference>()
      for (const city of cities) {
        const station = city.airportCode?.trim().toUpperCase()
        if (!station || this.blockedStations.has(station)) continue
        const row = weatherModelInferenceRepository.getLatestForDate(station, localDate(new Date(), city.timezone))
        const fresh = Boolean(row && isFreshTimestamp(row.updated_at, this.maxInferenceAgeMs))
        const assessment = row?.status === 'succeeded' && fresh ? assessModelPredictions(row) : { kind: 'ignored' } as const
        latestByStation.set(station, {
          city,
          row: row ?? null,
          predictions: assessment.kind === 'signal' ? assessment.predictions : null,
          invalidatesAgreement: assessment.kind === 'disagreed',
          fresh,
        })
      }

      await this.reconcileOpenSignals(latestByStation)
      for (const entry of Array.from(latestByStation.values())) {
        if (entry.row?.status === 'succeeded' && entry.fresh && entry.predictions) {
          await this.ensureAndEvaluate(entry.city, entry.row, entry.predictions)
        }
      }
    } catch (error) {
      console.error('[MODEL-AGREEMENT] tick failed', error)
    } finally {
      this.tickInFlight = false
      this.schedule()
    }
  }

  private findLine(city: City, targetC: number) {
    const snapshot = this.feed.getSnapshots().find((item) => item.city.id === city.id)
    return snapshot?.lines.find((line) => {
      const bucket = parseTemperatureBucket(line.label)
      if (!bucket) return false
      // Markets settle to an integer temperature. Use half-up rounding in the
      // market's own unit instead of flooring a decimal prediction into a bucket.
      const value = roundedTargetForBucket(targetC, bucket.unit)
      return value >= bucket.lowerInclusive - EPSILON && value < bucket.upperExclusive - EPSILON
    }) ?? null
  }

  private async ensureAndEvaluate(city: City, row: WeatherModelInferenceRow, predictions: ModelPredictions) {
    const line = this.findLine(city, predictions.target)
    if (!line) return
    const station = city.airportCode!.trim().toUpperCase()
    // The asset, not the raw decimal prediction, is the exposure boundary.
    // Multiple decimal predictions can resolve to the same market outcome.
    const key = `${station}:${row.local_date}:NO:${line.noAssetId}`
    const input = {
      signal_key: key, station_icao: station, city_id: city.id, city_name: city.nameEn, local_date: row.local_date,
      inference_id: row.id, fusion_prediction_c: predictions.fusion, metar_prediction_c: predictions.metar,
      target_temperature_c: predictions.target, event_slug: line.eventSlug, event_title: line.eventTitle,
      bucket_label: line.label, yes_asset_id: line.yesAssetId, no_asset_id: line.noAssetId,
      execution_side: 'NO' as const, execution_asset_id: line.noAssetId,
      expires_at: signalExpiry(localDateEndUtc(row.local_date, city.timezone), line.marketEndAt),
    }
    const existing = modelAgreementTraderRepository.getSignalByKey(key)
      ?? modelAgreementTraderRepository.getSignalByExecutionAssetForDate(station, row.local_date, line.noAssetId)
    if (existing?.status === 'invalidated') {
      const rearmed = modelAgreementTraderRepository.rearmInvalidatedSignal(existing.id, input)
      if (rearmed) {
        await this.evaluateSignal(rearmed)
      }
      return
    }
    if (existing?.status === 'failed') {
      const rearmed = modelAgreementTraderRepository.rearmPostOnlyRejectedSignal(existing.id, input)
      if (rearmed) await this.evaluateSignal(rearmed)
      return
    }
    if (existing) {
      const refreshed = modelAgreementTraderRepository.refreshSignalInput(existing.id, input) ?? existing
      await this.evaluateSignal(refreshed)
      return
    }
    const signal = modelAgreementTraderRepository.createSignal(input)
    if (signal) {
      this.captureFactorSnapshot(signal, 'signal_created', '模型融合与 M 实况一致，已生成交易信号', { actionKey: `inference:${row.id}` })
      await this.evaluateSignal(signal)
    }
  }

  private async reconcileOpenSignals(latestByStation: Map<string, LatestStationInference>) {
    for (const signal of modelAgreementTraderRepository.listOpenSignals()) {
      if (signal.execution_side !== 'NO') {
        await this.closeSignal(signal, 'strategy_execution_side_changed_to_no', 'invalidated')
        continue
      }
      if (this.blockedStations.has(signal.station_icao)) {
        await this.closeSignal(signal, 'station_blacklisted', 'invalidated')
        continue
      }
      if (Date.now() >= Date.parse(signal.expires_at)) {
        await this.closeSignal(signal, 'market_day_expired', 'expired')
        continue
      }
      const latest = latestByStation.get(signal.station_icao)
      // Missing, pending, failed, skipped, or stale inference is uncertainty,
      // not evidence that the models disagree. Preserve current state and wait.
      if (!latest?.row || latest.row.status !== 'succeeded' || !latest.fresh) {
        if (signal.status !== 'armed') await this.evaluateSignal(signal, false)
        continue
      }
      if (!latest.predictions) {
        if (latest.invalidatesAgreement) {
          await this.closeSignal(signal, 'newer_model_prediction_no_longer_agrees', 'invalidated')
        } else if (signal.status !== 'armed') {
          await this.evaluateSignal(signal, false)
        }
        continue
      }
      const latestLine = this.findLine(latest.city, latest.predictions.target)
      if (!latestLine) {
        if (signal.status !== 'armed') await this.evaluateSignal(signal, false)
        continue
      }
      if (latest.row.local_date !== signal.local_date || latestLine.yesAssetId !== signal.yes_asset_id) {
        await this.closeSignal(signal, 'newer_model_prediction_changed_bucket', 'invalidated')
        continue
      }
      await this.evaluateSignal(signal)
    }
  }

  private quote(assetId: string | null) {
    if (!assetId) return { bid: null, ask: null, spread: null }
    const quote = this.feed.getQuote(assetId)
    if (!quote.connected || quote.updatedAt == null || Date.now() - quote.updatedAt > this.maxQuoteAgeMs) {
      return { bid: null, ask: null, spread: null }
    }
    const bid = quote.bestBid
    const ask = quote.bestAsk
    const spread = bid != null && ask != null ? ask - bid : null
    return { bid, ask, spread }
  }

  private quotes(signal: ModelAgreementSignalRow): MarketQuotes {
    return { yes: this.quote(signal.yes_asset_id), no: this.quote(signal.no_asset_id) }
  }

  /**
   * Immutable audit snapshot for human review.  The semantic key deliberately
   * deduplicates repeated poll iterations, while a new inference, WU version,
   * price level, or order action produces a fresh row.
   */
  private captureFactorSnapshot(signal: ModelAgreementSignalRow, eventType: string, reason: string | null, context: FactorSnapshotContext = {}) {
    const city = cities.find((item) => item.id === signal.city_id)
    const quote = context.quote ?? (context.order
      ? { bid: context.order.yes_bid, ask: context.order.yes_ask, spread: context.order.spread }
      : this.quote(signal.yes_asset_id))
    const noQuote = context.noQuote ?? (context.order
      ? { bid: context.order.execution_bid, ask: context.order.execution_ask, spread: context.order.spread }
      : this.quote(signal.no_asset_id))
    const bucket = parseTemperatureBucket(signal.bucket_label)
    const inference = weatherModelInferenceRepository.getInference(signal.inference_id)
    let response: Record<string, unknown> = {}
    try { response = JSON.parse(inference?.response_json || '{}') as Record<string, unknown> } catch { /* retain a minimal snapshot */ }
    const tafTemperatureC = numberFromResponse(response, 'tafTxC')
    const wu = city ? weatherComForecastRepository.getLatest(city.id, signal.local_date) : undefined
    const marketUnit = bucket?.unit ?? 'C'
    const wuForecast = wu?.forecast_high_f == null ? null : marketUnit === 'F'
      ? wu.forecast_high_f
      : (wu.forecast_high_f - 32) * 5 / 9
    const wuRounded = wuForecast == null ? null : roundHalfUp(wuForecast)
    const limitPrice = context.limitPrice ?? context.order?.limit_price ?? null
    const anchor = context.actionKey
      ?? `${reason ?? ''}|${signal.inference_id}|${wu?.id ?? 'no-wu'}|${quote.bid ?? 'no-yes-bid'}|${quote.ask ?? 'no-yes-ask'}|${noQuote.bid ?? 'no-no-bid'}|${noQuote.ask ?? 'no-no-ask'}|${limitPrice ?? 'no-limit'}`
    const payload = {
      signal: {
        id: signal.id, stationIcao: signal.station_icao, cityId: signal.city_id, cityName: signal.city_name,
        localDate: signal.local_date, targetTemperatureC: signal.target_temperature_c, bucketLabel: signal.bucket_label,
        marketUnit, marketTargetTemperature: targetValueForBucket(signal.target_temperature_c, marketUnit),
        marketTargetRounded: roundedTargetForBucket(signal.target_temperature_c, marketUnit),
        eventSlug: signal.event_slug, yesAssetId: signal.yes_asset_id, noAssetId: signal.no_asset_id,
        executionSide: signal.execution_side, executionAssetId: signal.execution_asset_id,
      },
      action: { eventType, reason, limitPrice, order: context.order ?? null },
      market: { yesBid: quote.bid, yesAsk: quote.ask, noBid: noQuote.bid, noAsk: noQuote.ask, noSpread: noQuote.spread },
      model: {
        inferenceId: inference?.id ?? signal.inference_id, triggerType: inference?.trigger_type ?? null,
        triggerObservedAtUtc: inference?.trigger_observed_at_utc ?? null, tafSnapshotId: inference?.taf_snapshot_id ?? null,
        fusionPredictionC: signal.fusion_prediction_c, metarPredictionC: signal.metar_prediction_c,
        tafTemperatureC, response,
      },
      wu: wu ? {
        snapshotId: wu.id, forecastHighF: wu.forecast_high_f, forecastTemperature: wuForecast,
        roundedTemperature: wuRounded, collectedAtUtc: wu.collected_at_utc,
      } : null,
    }
    modelAgreementTraderRepository.recordFactorSnapshot({
      signal_id: signal.id, event_type: eventType, reason,
      snapshot_key: `${signal.id}|${eventType}|${anchor}`,
      yes_bid: quote.bid, yes_ask: quote.ask, no_bid: noQuote.bid, no_ask: noQuote.ask,
      spread: noQuote.spread, limit_price: limitPrice,
      fusion_prediction_c: signal.fusion_prediction_c, metar_prediction_c: signal.metar_prediction_c,
      taf_temperature_c: tafTemperatureC, wu_snapshot_id: wu?.id ?? null,
      wu_forecast_high_f: wu?.forecast_high_f ?? null, wu_forecast_temperature: wuForecast,
      wu_rounded_temperature: wuRounded, payload_json: JSON.stringify(payload),
    })
  }

  private eligibleBid(bid: number | null) {
    return bid != null && Number.isFinite(bid) && bid >= this.minYesBid && bid < this.maxYesPrice
  }

  private eligibleNoLimit(limitPrice: number | null): limitPrice is number {
    return noLimitAllowed(limitPrice, this.minNoPrice, this.maxNoPrice)
  }

  private postOnlyLimit(bid: number, ask: number | null) {
    const requested = cents(bid + this.repriceStep)
    if (ask == null || !Number.isFinite(ask)) return requested
    // With a 1¢ spread, bid + 1¢ would take the offer and violate post-only.
    // Rest at the bid instead; a later bid move will reprice the order.
    const restingCeiling = cents(ask - this.repriceStep)
    return restingCeiling < bid - EPSILON ? null : Math.min(requested, restingCeiling)
  }

  private retryableSubmissionDelay(signalId: number) {
    const previous = this.retryableSubmissionAttempts.get(signalId)
    const count = (previous?.count ?? 0) + 1
    const delay = Math.min(RETRYABLE_REJECTION_MAX_DELAY_MS, RETRYABLE_REJECTION_INITIAL_DELAY_MS * 2 ** Math.min(count - 1, 4))
    this.retryableSubmissionAttempts.set(signalId, { count, retryAt: Date.now() + delay })
    return delay
  }

  private canOpenNewPosition(signal: ModelAgreementSignalRow) {
    const city = cities.find((item) => item.id === signal.city_id)
    const hour = city ? localHour(new Date(), city.timezone) : null
    if (hour == null) return false
    if (this.openStartLocalHour === this.openEndLocalHour) return true
    return this.openStartLocalHour < this.openEndLocalHour
      ? hour >= this.openStartLocalHour && hour < this.openEndLocalHour
      : hour >= this.openStartLocalHour || hour < this.openEndLocalHour
  }

  private async evaluateSignal(signal: ModelAgreementSignalRow, allowNewOrders = true) {
    if (Date.now() >= Date.parse(signal.expires_at)) return this.closeSignal(signal, 'market_day_expired', 'expired')
    // A terminal signal is immutable. In particular, never turn an already
    // submitted/executed order into a second order on the next poll.
    if (!['armed', 'submitting', 'fak_submitted', 'gtd_live'].includes(signal.status)) return
    const retry = this.retryableSubmissionAttempts.get(signal.id)
    if (signal.status === 'armed' && retry && Date.now() < retry.retryAt) return
    const latestOrder = modelAgreementTraderRepository.getLatestOrder(signal.id)

    // A process can die between persisting the intent and receiving the
    // exchange response. Fail closed: a pending submission is never retried.
    if (signal.status === 'submitting' || latestOrder?.status === 'pending') {
      const createdAt = latestOrder ? databaseTimestampMs(latestOrder.created_at) : Number.NaN
      if (Number.isFinite(createdAt) && Date.now() - createdAt < this.submissionRecoveryMs) return
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'pending_order_submission_needs_manual_review' })
      this.notify('订单状态待人工确认', `${this.signalSummary(signal)}\n发现进程重启前遗留的未确认下单请求，已停止自动重试。`)
      return
    }

    if (signal.status === 'fak_submitted') {
      if (latestOrder) await this.refreshFakOrder(signal, latestOrder)
      return
    }

    if (signal.status === 'gtd_live' && latestOrder) {
      await this.refreshGtdOrder(signal, latestOrder)
      const refreshed = modelAgreementTraderRepository.getLatestOrder(signal.id) ?? latestOrder
      if (refreshed.order_type === 'TAKER') {
        if (refreshed.status === 'live') {
          const result = await this.cancelGtd(signal, refreshed, 'no_taker_recovery_cancel_unfilled_remainder')
          if (result === 'cancelled_zero') {
            modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'no_taker_zero_fill' })
          }
        } else if (refreshed.status === 'cancelled' && refreshed.filled_shares <= EPSILON) {
          modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'no_taker_zero_fill' })
        }
        return
      }
      if (refreshed.status === 'live') {
        const quotes = this.quotes(signal)
        modelAgreementTraderRepository.updateSignal(signal.id, {
          yesBid: quotes.yes.bid, yesAsk: quotes.yes.ask, noBid: quotes.no.bid, noAsk: quotes.no.ask,
        })
        if (quotes.yes.bid != null && quotes.yes.bid >= this.maxYesPrice) return this.closeSignal(signal, 'yes_bid_reached_max_price', 'armed')
        if (!this.canOpenNewPosition(signal)) {
          await this.cancelGtd(signal, refreshed, 'outside_opening_hours')
          return
        }
        if (!allowNewOrders) return
        const desiredLimit = this.eligibleBid(quotes.yes.bid) && quotes.no.bid != null
          ? this.postOnlyLimit(quotes.no.bid, quotes.no.ask)
          : null
        if (refreshed.filled_shares <= EPSILON && this.eligibleNoLimit(desiredLimit) && refreshed.limit_price != null && desiredLimit! >= refreshed.limit_price + this.repriceStep - EPSILON) {
          if ((await this.cancelGtd(signal, refreshed, 'no_bid_moved_up_reprice')) === 'cancelled_zero') {
            return this.submitByCancellationPolicy(signal, this.quotes(signal))
          }
        }
        return
      }
    }

    if (!allowNewOrders) return

    const quotes = this.quotes(signal)
    modelAgreementTraderRepository.updateSignal(signal.id, {
      yesBid: quotes.yes.bid, yesAsk: quotes.yes.ask, noBid: quotes.no.bid, noAsk: quotes.no.ask,
    })
    const context = { quote: quotes.yes, noQuote: quotes.no }
    if (quotes.yes.bid == null || !Number.isFinite(quotes.yes.bid)) return this.recordMonitorNotificationReason(signal, 'YES bid 不可用或盘口已过期', context)
    if (quotes.yes.bid < this.minYesBid) return this.recordMonitorNotificationReason(signal, `YES bid ${price(quotes.yes.bid)} 低于最低阈值 ${price(this.minYesBid)}`, context)
    if (quotes.yes.bid >= this.maxYesPrice) return this.recordMonitorNotificationReason(signal, `YES bid ${price(quotes.yes.bid)} 已达到最高价格 ${price(this.maxYesPrice)}`, context)
    if (quotes.no.bid == null || !Number.isFinite(quotes.no.bid)) return this.recordMonitorNotificationReason(signal, 'NO bid 不可用或盘口已过期', context)
    // Deliberately independent from WEATHER_SHADOW_REAL_ORDER_ENABLED: enabling
    // this model strategy must not silently reactivate legacy shadow strategies.
    if (!boolEnv('MODEL_AGREEMENT_TRADER_REAL_ORDER_ENABLED')) return this.recordMonitorNotificationReason(signal, '模型一致策略实盘开关未开启', context)
    if (!this.canOpenNewPosition(signal)) return this.recordMonitorNotificationReason(signal, '当前不在城市当地允许开仓时段', context)
    if (modelAgreementTraderRepository.hasOtherAssetExposure(signal.id, signal.station_icao, signal.local_date, signal.execution_asset_id)) {
      modelAgreementTraderRepository.updateSignal(signal.id, {
        status: 'failed',
        invalidReason: 'existing_position_or_order_for_asset',
        monitorNotificationStatus: 'pending',
        monitorNotificationReason: '同一 NO 资产已经存在成交或活动订单',
      })
      this.captureFactorSnapshot(signal, 'duplicate_exposure_blocked', '同一 NO 资产已经存在成交或活动订单', { ...context, actionKey: `duplicate:${signal.execution_asset_id}` })
      this.notify('模型一致信号已阻止重复下单', `${this.signalSummary(signal)}\n同一 NO 资产已经存在成交或活动订单。`)
      return
    }
    const limitPrice = this.postOnlyLimit(quotes.no.bid, quotes.no.ask)
    if (limitPrice == null || limitPrice <= 0 || limitPrice >= 1) return this.recordMonitorNotificationReason(signal, 'NO 盘口倒挂或限价无效，无法生成 post-only GTD', context)
    if (limitPrice < this.minNoPrice) return this.recordMonitorNotificationReason(signal, `NO 挂单价 ${price(limitPrice)} 低于最低价格 ${price(this.minNoPrice)}`, { ...context, limitPrice })
    if (limitPrice > this.maxNoPrice) return this.recordMonitorNotificationReason(signal, `NO 挂单价 ${price(limitPrice)} 高于最高价格 ${price(this.maxNoPrice)}`, { ...context, limitPrice })
    const shares = noOrderShares(limitPrice, this.gtdShares, this.minNotionalUsd)
    return this.submitByCancellationPolicy(signal, quotes, { passiveLimit: limitPrice, passiveShares: shares })
  }

  private async submitByCancellationPolicy(
    signal: ModelAgreementSignalRow,
    quotes: MarketQuotes,
    passive?: { passiveLimit: number; passiveShares: number },
  ) {
    if (!this.eligibleBid(quotes.yes.bid) || quotes.no.bid == null) return
    const cancelledGtdCount = modelAgreementTraderRepository.countZeroFillGtdCancellations(signal.id)
    if (shouldSweepNoAsk(cancelledGtdCount, quotes.no.spread, this.takerAfterCancellations, this.takerMaxSpread)
      && this.eligibleNoLimit(quotes.no.ask)) {
      this.notifyEligibleMonitorSignal(signal, quotes, quotes.no.ask, this.takerShares)
      return this.submitNoTaker(signal, quotes, cancelledGtdCount)
    }
    const limitPrice = passive?.passiveLimit
      ?? (quotes.no.bid == null ? null : this.postOnlyLimit(quotes.no.bid, quotes.no.ask))
    if (!this.eligibleNoLimit(limitPrice)) return
    const shares = passive?.passiveShares ?? noOrderShares(limitPrice, this.gtdShares, this.minNotionalUsd)
    this.notifyEligibleMonitorSignal(signal, quotes, limitPrice, shares)
    return this.submitGtd(signal, quotes)
  }

  private async submitNoTaker(signal: ModelAgreementSignalRow, quotes: MarketQuotes, cancelledGtdCount: number) {
    const ask = quotes.no.ask
    if (!this.eligibleNoLimit(ask)) return
    if (Date.parse(signal.expires_at) <= Date.now() + 65_000) return this.closeSignal(signal, 'market_day_expired', 'expired')
    const requestedNotionalUsd = cents(ask * this.takerShares)
    const order = modelAgreementTraderRepository.claimOrder({
      signalId: signal.id, orderType: 'TAKER', executionSide: 'NO', executionAssetId: signal.execution_asset_id,
      yesBid: quotes.yes.bid, yesAsk: quotes.yes.ask,
      executionBid: quotes.no.bid, executionAsk: ask, spread: quotes.no.spread,
      limitPrice: ask, requestedNotionalUsd, requestedShares: this.takerShares,
    })
    if (!order) return
    this.captureFactorSnapshot(signal, 'no_taker_submission_requested', `已有${cancelledGtdCount}次零成交撤单，NO spread≤${(this.takerMaxSpread * 100).toFixed(0)}¢，提交${this.takerShares.toFixed(2)} shares可成交限价单`, {
      quote: quotes.yes, noQuote: quotes.no, limitPrice: ask, actionKey: `order:${order.id}:taker-requested`, order,
    })
    try {
      const response = await placePolymarketGtdOrder({
        tokenId: signal.execution_asset_id, price: ask, size: this.takerShares,
        expiration: Math.floor(Date.parse(signal.expires_at) / 1_000), postOnly: false,
      })
      const exchangeOrderId = extractOrderId(response)
      const submitted = exchangeState(response, this.takerShares)
      const filled = submitted.filledShares ?? 0
      if (!exchangeOrderId) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', filledShares: filled, averageFillPrice: submitted.price, response, error: 'aggressive NO response missing order id' })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'no_taker_submission_missing_order_id' })
        this.notify('NO 扫单状态未确认', `${this.signalSummary(signal)}\n交易所响应缺少订单号，已停止自动操作。`)
        return
      }
      const fullyFilled = filled >= this.takerShares - EPSILON || submitted.status?.includes('filled') || submitted.status?.includes('matched')
      if (fullyFilled) {
        const finalFilled = filled > EPSILON ? filled : this.takerShares
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', exchangeOrderId, filledShares: finalFilled, averageFillPrice: submitted.price ?? ask, response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.captureFactorSnapshot(signal, 'no_taker_filled', `NO ${this.takerShares.toFixed(2)} shares扫单已成交`, {
          quote: quotes.yes, noQuote: quotes.no, limitPrice: ask, actionKey: `order:${order.id}:taker-filled`,
          order: { ...order, status: 'filled', filled_shares: finalFilled },
        })
        this.notify('NO 扫单已成交', `${this.signalSummary(signal)}\nBUY NO：${finalFilled.toFixed(2)} shares @ ${price(submitted.price ?? ask)}，触发前已撤单${cancelledGtdCount}次。`)
        return
      }
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'live', exchangeOrderId, filledShares: filled, averageFillPrice: submitted.price, response })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'gtd_live' })
      const cancelResult = await this.cancelGtd(signal, {
        ...order, status: 'live', exchange_order_id: exchangeOrderId, filled_shares: filled,
      }, 'no_taker_cancel_unfilled_remainder')
      if (cancelResult === 'cancelled_zero') {
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'no_taker_zero_fill' })
        this.captureFactorSnapshot(signal, 'no_taker_zero_fill', 'NO 对手盘扫单零成交，剩余订单已撤销且不再重试', {
          quote: quotes.yes, noQuote: quotes.no, limitPrice: ask, actionKey: `order:${order.id}:taker-zero-fill`, order,
        })
        this.notify('NO 扫单未成交', `${this.signalSummary(signal)}\n${this.takerShares.toFixed(2)} shares 对手盘扫单零成交，剩余订单已撤销，不再自动重试。`)
      }
    } catch (error) {
      const message = errorMessage(error)
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: message })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'no_taker_submission_failed' })
      this.captureFactorSnapshot(signal, 'no_taker_submission_failed', message, {
        quote: quotes.yes, noQuote: quotes.no, limitPrice: ask, actionKey: `order:${order.id}:taker-failed`, order,
      })
      this.notify('NO 扫单失败', `${this.signalSummary(signal)}\n${message}`)
    }
  }

  private async submitGtd(signal: ModelAgreementSignalRow, quotes: MarketQuotes) {
    if (quotes.no.bid == null) return
    const limitPrice = this.postOnlyLimit(quotes.no.bid, quotes.no.ask)
    if (!this.eligibleNoLimit(limitPrice)) return
    const shares = noOrderShares(limitPrice, this.gtdShares, this.minNotionalUsd)
    const requestedNotionalUsd = cents(limitPrice * shares)
    if (Date.parse(signal.expires_at) <= Date.now() + 65_000) return this.closeSignal(signal, 'market_day_expired', 'expired')
    const order = modelAgreementTraderRepository.claimOrder({
      signalId: signal.id, orderType: 'GTD', executionSide: 'NO', executionAssetId: signal.execution_asset_id,
      yesBid: quotes.yes.bid, yesAsk: quotes.yes.ask,
      executionBid: quotes.no.bid, executionAsk: quotes.no.ask, spread: quotes.no.spread,
      limitPrice, requestedNotionalUsd, requestedShares: shares,
    })
    if (!order) return
    this.captureFactorSnapshot(signal, 'gtd_submission_requested', '已请求提交 post-only GTD', {
      quote: quotes.yes, noQuote: quotes.no, limitPrice, actionKey: `order:${order.id}:requested`, order,
    })
    try {
      const response = await placePolymarketGtdOrder({
        tokenId: signal.execution_asset_id, price: limitPrice, size: shares,
        expiration: Math.floor(Date.parse(signal.expires_at) / 1_000), postOnly: true,
      })
      const exchangeOrderId = extractOrderId(response)
      const submitted = exchangeState(response, shares)
      const filled = submitted.filledShares ?? 0
      if (!exchangeOrderId) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', filledShares: filled, averageFillPrice: submitted.price, response, error: 'exchange response missing order id' })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'gtd_submission_missing_order_id' })
        this.captureFactorSnapshot(signal, 'gtd_submission_unconfirmed', '交易所响应缺少订单号', {
          quote: quotes.yes, noQuote: quotes.no, limitPrice, actionKey: `order:${order.id}:unconfirmed`, order,
        })
        this.notify('GTD 下单状态未确认', `${this.signalSummary(signal)}\n交易所响应缺少订单号，已停止自动重试。`)
        return
      }
      const status = filled >= shares - EPSILON || submitted.status?.includes('filled') || submitted.status?.includes('matched')
        ? 'filled'
        : 'live'
      this.retryableSubmissionAttempts.delete(signal.id)
      modelAgreementTraderRepository.updateOrder(order.id, { status, exchangeOrderId, filledShares: status === 'filled' && filled <= EPSILON ? shares : filled, averageFillPrice: submitted.price, response })
      modelAgreementTraderRepository.updateSignal(signal.id, status === 'filled'
        ? { status: 'executed', executedAt: new Date().toISOString() }
        : { status: 'gtd_live' })
      this.captureFactorSnapshot(signal, status === 'filled' ? 'gtd_filled' : 'gtd_live', status === 'filled' ? 'GTD 已全部成交' : 'GTD 挂单已提交', {
        quote: quotes.yes, noQuote: quotes.no, limitPrice, actionKey: `order:${order.id}:${status}`, order: { ...order, status, filled_shares: status === 'filled' && filled <= EPSILON ? shares : filled },
      })
      this.notify(status === 'filled' ? 'NO GTD 已全部成交' : 'NO GTD 挂单已提交', `${this.signalSummary(signal)}\nBUY NO：限价 ${price(limitPrice)} · ${shares.toFixed(2)} shares · $${requestedNotionalUsd.toFixed(2)}\nNO bid/ask：${price(quotes.no.bid)} / ${price(quotes.no.ask)}`)
      console.log(`[MODEL-AGREEMENT] NO GTD live station=${signal.station_icao} bucket=${signal.bucket_label} limit=${limitPrice.toFixed(2)} shares=${shares.toFixed(2)}`)
    } catch (error) {
      const message = errorMessage(error)
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: message })
      if (isDefinitiveOrderRejection(error)) {
        const delay = this.retryableSubmissionDelay(signal.id)
        modelAgreementTraderRepository.updateSignal(signal.id, {
          status: 'armed',
          invalidReason: null,
          monitorNotificationReason: `交易所明确拒绝且未创建订单；${Math.ceil(delay / 1_000)} 秒后自动重试`,
        })
        this.captureFactorSnapshot(signal, 'gtd_rejected_retrying', `交易所明确拒绝且未创建订单；${Math.ceil(delay / 1_000)} 秒后自动重试`, {
          quote: quotes.yes, noQuote: quotes.no, limitPrice, actionKey: `order:${order.id}:rejected`, order,
        })
        console.warn(`[MODEL-AGREEMENT] GTD rejected before creation; retrying signal=${signal.id} in ${delay}ms: ${message}`)
        return
      }
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'gtd_submission_failed' })
      this.captureFactorSnapshot(signal, 'gtd_submission_failed', message, {
        quote: quotes.yes, noQuote: quotes.no, limitPrice, actionKey: `order:${order.id}:failed`, order,
      })
      this.notify('GTD 下单失败', `${this.signalSummary(signal)}\n${message}`)
    }
  }

  private async refreshGtdOrder(signal: ModelAgreementSignalRow, order: ModelAgreementOrderRow) {
    if (!order.exchange_order_id || !order.requested_shares) return
    const now = Date.now()
    if (now - (this.lastOrderRefreshAt.get(order.id) ?? 0) < ORDER_STATUS_REFRESH_MS) return
    this.lastOrderRefreshAt.set(order.id, now)
    try {
      const response = await fetchPolymarketOrder({ orderId: order.exchange_order_id })
      const state = exchangeState(response, order.requested_shares)
      const filled = Math.max(order.filled_shares, state.filledShares ?? 0)
      if (filled >= order.requested_shares - EPSILON || state.status?.includes('filled') || state.status?.includes('matched')) {
        const finalFilled = filled || order.requested_shares
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', filledShares: finalFilled, averageFillPrice: state.price, response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.captureFactorSnapshot(signal, 'gtd_filled', '交易所确认 GTD 已成交', { actionKey: `order:${order.id}:filled`, order })
        this.notify('GTD 已成交', `${this.signalSummary(signal)}\n成交 ${price(finalFilled)} shares · 均价 ${price(state.price ?? order.limit_price)}`)
      } else if (state.status?.includes('cancel')) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'cancelled', filledShares: filled, averageFillPrice: state.price, response })
        if (filled > EPSILON) {
          modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
          this.captureFactorSnapshot(signal, 'gtd_partially_filled_cancelled', '交易所已撤销剩余部分，保留已成交仓位', { actionKey: `order:${order.id}:partial-cancelled`, order })
          this.notify('GTD 部分成交后已撤单', `${this.signalSummary(signal)}\n已成交 ${price(filled)} shares；为避免加仓，信号不再重开。`)
        } else {
          modelAgreementTraderRepository.updateSignal(signal.id, { status: 'armed' })
          this.captureFactorSnapshot(signal, 'gtd_cancelled', '交易所撤销未成交 GTD，信号重新等待条件', { actionKey: `order:${order.id}:cancelled`, order })
        }
      } else if (filled > order.filled_shares) {
        modelAgreementTraderRepository.updateOrder(order.id, { filledShares: filled, averageFillPrice: state.price, response })
      }
    } catch (error) {
      console.warn(`[MODEL-AGREEMENT] GTD status refresh failed signal=${signal.id}: ${errorMessage(error)}`)
    }
  }

  private async refreshFakOrder(signal: ModelAgreementSignalRow, order: ModelAgreementOrderRow) {
    if (!order.exchange_order_id) return
    const now = Date.now()
    if (now - (this.lastOrderRefreshAt.get(order.id) ?? 0) < ORDER_STATUS_REFRESH_MS) return
    this.lastOrderRefreshAt.set(order.id, now)
    try {
      const response = await fetchPolymarketOrder({ orderId: order.exchange_order_id })
      const status = String((response as Record<string, unknown> | null)?.status ?? '').toLowerCase()
      if (status.includes('fill') || status.includes('match')) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.notify('FAK 已成交', `${this.signalSummary(signal)}\n订单已由交易所确认成交。`)
      } else if (status.includes('cancel')) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'cancelled', response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'fak_cancelled_without_fill' })
        this.notify('FAK 未成交', `${this.signalSummary(signal)}\n交易所已撤销未成交部分，策略不会自动重试。`)
      }
    } catch (error) {
      console.warn(`[MODEL-AGREEMENT] FAK status refresh failed signal=${signal.id}: ${errorMessage(error)}`)
    }
  }

  private async cancelGtd(signal: ModelAgreementSignalRow, order: ModelAgreementOrderRow, reason: string): Promise<CancelResult> {
    if (!order.exchange_order_id) {
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: `${reason}: missing exchange order id` })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: `${reason}: missing_exchange_order_id` })
      this.captureFactorSnapshot(signal, 'gtd_cancel_unconfirmed', `${reason}: 缺少交易所订单号`, { actionKey: `order:${order.id}:cancel-missing-id`, order })
      this.notify('GTD 撤单状态未确认', `${this.signalSummary(signal)}\n订单缺少交易所编号，已停止自动操作。`)
      return 'unconfirmed'
    }
    try {
      const response = await cancelPolymarketOrder({ orderId: order.exchange_order_id })
      const finalResponse = await fetchPolymarketOrder({ orderId: order.exchange_order_id })
      const state = exchangeState(finalResponse, order.requested_shares ?? this.gtdShares)
      const filled = Math.max(order.filled_shares, state.filledShares ?? 0)
      if (!state.status?.includes('cancel') && !state.status?.includes('fill') && !state.status?.includes('match')) {
        modelAgreementTraderRepository.updateOrder(order.id, { error: `${reason}: cancellation state not confirmed`, cancelRequestedAt: new Date().toISOString(), response: { cancel: response, final: finalResponse } })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: `${reason}: cancellation_state_unconfirmed` })
        this.captureFactorSnapshot(signal, 'gtd_cancel_unconfirmed', `${reason}: 交易所未确认撤单终态`, { actionKey: `order:${order.id}:cancel-unconfirmed`, order })
        this.notify('GTD 撤单状态未确认', `${this.signalSummary(signal)}\n交易所未返回终态，已停止自动操作。`)
        return 'unconfirmed'
      }
      if (filled > EPSILON || state.status?.includes('fill') || state.status?.includes('match')) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', filledShares: filled, averageFillPrice: state.price, cancelRequestedAt: new Date().toISOString(), response: { cancel: response, final: finalResponse }, error: reason })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.captureFactorSnapshot(signal, 'gtd_filled', `撤单前已有 ${price(filled)} shares 成交`, { actionKey: `order:${order.id}:cancel-filled`, order })
        this.notify('GTD 撤单前已有成交', `${this.signalSummary(signal)}\n已成交 ${price(filled)} shares；为避免加仓，信号不再重开。`)
        return 'filled_or_partial'
      }
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'cancelled', filledShares: 0, averageFillPrice: state.price, cancelRequestedAt: new Date().toISOString(), response: { cancel: response, final: finalResponse }, error: reason })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'armed' })
      this.captureFactorSnapshot(signal, 'gtd_cancelled', `GTD 已撤单：${reason}`, { actionKey: `order:${order.id}:cancelled:${reason}`, order })
      if (!['no_bid_moved_up_reprice', 'no_taker_cancel_unfilled_remainder', 'no_taker_recovery_cancel_unfilled_remainder'].includes(reason)) {
        this.notify('GTD 已撤单', `${this.signalSummary(signal)}\n原因：${reason}`)
      }
      return 'cancelled_zero'
    } catch (error) {
      modelAgreementTraderRepository.updateOrder(order.id, { error: `${reason}: ${errorMessage(error)}` })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: `${reason}: gtd_cancel_failed` })
      this.captureFactorSnapshot(signal, 'gtd_cancel_failed', `${reason}: ${errorMessage(error)}`, { actionKey: `order:${order.id}:cancel-failed`, order })
      this.notify('GTD 撤单失败', `${this.signalSummary(signal)}\n已停止自动操作，需人工确认订单状态。`)
      return 'unconfirmed'
    }
  }

  private async closeSignal(signal: ModelAgreementSignalRow, reason: string, status: 'armed' | 'invalidated' | 'expired') {
    const order = modelAgreementTraderRepository.getLatestOrder(signal.id)
    if (signal.status === 'fak_submitted') {
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: `${reason}: fak_confirmation_pending` })
      this.notify('FAK 订单状态待确认', `${this.signalSummary(signal)}\n信号已停止，避免在原订单未确认前重复下单。`)
      return
    }
    if (signal.status === 'gtd_live' && order?.status === 'live') {
      const result = await this.cancelGtd(signal, order, reason)
      if (result !== 'cancelled_zero') return
    }
    modelAgreementTraderRepository.updateSignal(signal.id, {
      status,
      invalidReason: status === 'armed' ? null : reason,
      ...(signal.monitor_notification_status === 'sent'
        ? {}
        : {
            monitorNotificationStatus: 'pending' as const,
            monitorNotificationReason: status === 'expired'
              ? '信号到期前未满足 Bark 推送条件'
              : `信号失效前未满足 Bark 推送条件：${reason}`,
          }),
    })
    this.captureFactorSnapshot(signal, `signal_${status}`, reason, {
      actionKey: `close:${status}:${signal.inference_id}:${reason}`,
    })
    // A signal that never passed the trading prerequisites was never announced
    // as monitored, so its later invalidation/expiry must stay database-only.
    if (signal.monitor_notification_status === 'sent') {
      if (status === 'invalidated') this.notify('模型一致信号失效', `${this.signalSummary(signal)}\n原因：${reason}`)
      if (status === 'expired') this.notify('模型一致信号到期', `${this.signalSummary(signal)}\n当日市场已结束。`)
    }
  }
}
