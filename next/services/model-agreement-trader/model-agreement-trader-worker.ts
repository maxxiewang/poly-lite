import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import {
  modelAgreementTraderRepository,
  type ModelAgreementOrderRow,
  type ModelAgreementSignalInput,
  type ModelAgreementSignalRow,
} from '@/database/repositories/model-agreement-trader-repository'
import { logSqliteLock } from '@/database/db'
import { weatherPositionFuseRepository } from '@/database/repositories/weather-position-fuse-repository'
import { manualTradingControlRepository } from '@/database/repositories/manual-trading-control-repository'
import { aviationTafForecastRepository, type AviationTafSnapshotRow } from '@/database/repositories/aviation-taf-forecast-repository'
import { weatherComForecastRepository } from '@/database/repositories/weather-com-forecast-repository'
import type { WeatherComForecastSnapshotRow } from '@/database/repositories/weather-com-forecast-repository'
import { weatherModelInferenceRepository, type WeatherModelInferenceRow } from '@/database/repositories/weather-model-inference-repository'
import { tafHighForLocalDate } from '@/services/aviation-taf-forecast-service'
import { fetchCurrentPolymarketPositions } from '@/services/polymarket/current-positions-client'
import {
  orderRecoveryEvidence,
  type OrderRecoveryAudit,
} from '@/services/polymarket/order-recovery'
import { auditPolymarketOrder, auditPolymarketToken, cancelPolymarketOrder, placePolymarketGtdOrder, reconcilePolymarketOrder } from '@/services/polymarket/fak-order-client'
import { MetarMarketFeed } from '@/services/metar-trader/metar-market-feed'
import { parseTemperatureBucket } from '@/services/metar-trader/metar-temperature-state'
import { sendBarkNotification } from '@/services/notifications/bark-notifier'
import { weatherRiskGuard } from '@/services/weather-position-fuse/weather-risk-guard'
import { captureFuseMarketLadder } from '@/services/weather-position-fuse/market-window'
import { weatherEntryReview } from './weather-entry-review'
import { entryEvidenceKey, entryReviewKey } from './weather-entry-policy'
import { weatherEntryReviewRepository } from '@/database/repositories/weather-entry-review-repository'

const EPSILON = 1e-9
const STRATEGY_VERSION = 'WU_TAF_MODEL_FLOOR_T_MINUS_1_NO_V4'
const DEFAULT_POLL_INTERVAL_MS = 1_000
const DEFAULT_MAX_NO_PRICE = 0.95
const MIN_TARGET_YES_GAP_FROM_HIGHEST = 0.10
const DEFAULT_GTD_SHARES = 5
const DEFAULT_MIN_NOTIONAL_USD = 1
const DEFAULT_REPRICE_STEP = 0.01
const DEFAULT_GTD_FIRST_REST_MS = 60_000
const DEFAULT_GTD_SECOND_REST_MS = 120_000
const DEFAULT_GTD_THIRD_REST_MS = 360_000
const DEFAULT_TAKER_AFTER_CANCELLATIONS = 3
const DEFAULT_TAKER_MAX_SPREAD = 0.10
const DEFAULT_TAKER_MAX_ASK = 0.90
const DEFAULT_TAKER_SHARES = 5
const ORDER_STATUS_REFRESH_MS = 5_000
const DEFAULT_MAX_QUOTE_AGE_MS = 10_000
const DEFAULT_NOTIFICATION_DEDUP_MS = 60_000
const DEFAULT_SUBMISSION_RECOVERY_MS = 30_000
const RETRYABLE_REJECTION_INITIAL_DELAY_MS = 5_000
const RETRYABLE_REJECTION_MAX_DELAY_MS = 60_000
const DEFAULT_FAILED_ORDER_RECOVERY_INTERVAL_MS = 2_000
const DEFAULT_FAILED_ORDER_RECOVERY_CONFIRMATIONS = 2
const MAX_NO_POSITION_SHARES = 5
const POSITION_CHECK_INITIAL_DELAY_MS = 5_000
const POSITION_CHECK_MAX_DELAY_MS = 60_000

type CancelResult = 'cancelled_zero' | 'filled_or_partial' | 'unconfirmed'
type Quote = { bid: number | null; ask: number | null; spread: number | null }
type MarketQuotes = { yes: Quote; no: Quote }
type ClobBookLevel = { price?: string | number; size?: string | number }
type ClobBook = { bids?: ClobBookLevel[]; asks?: ClobBookLevel[] }
type TokenOrderAudit = { openOrders?: unknown[]; checkedAt?: string }
type FactorSnapshotContext = {
  quote?: Quote
  noQuote?: Quote
  limitPrice?: number | null
  actionKey?: string
  auditSource?: Pick<ThreeWayFloorSource, 'wu' | 'taf' | 'model'>
  order?: Pick<ModelAgreementOrderRow, 'id' | 'yes_bid' | 'yes_ask' | 'execution_bid' | 'execution_ask' | 'spread' | 'limit_price' | 'sequence' | 'status' | 'filled_shares'>
}
type ThreeWayFloorSource = {
  city: City
  localDate: string
  wu: WeatherComForecastSnapshotRow | null
  taf: AviationTafSnapshotRow | null
  model: WeatherModelInferenceRow | null
  wuTemperatureC: number | null
  wuRoundedC: number | null
  tafTemperatureC: number | null
  modelPredictionC: number | null
  modelRoundedC: number | null
  modelPredictionRoute: string | null
  fusionPredictionC: number | null
  metarPredictionC: number | null
  floorTemperatureC: number | null
  targetTemperatureC: number | null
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

function signalInputChanged(signal: ModelAgreementSignalRow, input: ModelAgreementSignalInput) {
  return signal.city_id !== input.city_id
    || signal.city_name !== input.city_name
    || signal.strategy_version !== input.strategy_version
    || signal.inference_id !== input.inference_id
    || signal.fusion_prediction_c !== input.fusion_prediction_c
    || signal.metar_prediction_c !== input.metar_prediction_c
    || signal.target_temperature_c !== input.target_temperature_c
    || signal.agreement_temperature_c !== input.agreement_temperature_c
    || signal.wu_snapshot_id !== input.wu_snapshot_id
    || signal.wu_forecast_high_f !== input.wu_forecast_high_f
    || signal.wu_temperature_c !== input.wu_temperature_c
    || signal.wu_rounded_temperature_c !== input.wu_rounded_temperature_c
    || signal.taf_snapshot_id !== input.taf_snapshot_id
    || signal.taf_temperature_c !== input.taf_temperature_c
    || signal.taf_issue_time_utc !== input.taf_issue_time_utc
    || signal.model_prediction_c !== input.model_prediction_c
    || signal.model_rounded_temperature_c !== input.model_rounded_temperature_c
    || signal.model_prediction_route !== input.model_prediction_route
    || signal.event_slug !== input.event_slug
    || signal.event_title !== input.event_title
    || signal.bucket_label !== input.bucket_label
    || signal.yes_asset_id !== input.yes_asset_id
    || signal.no_asset_id !== input.no_asset_id
    || signal.execution_side !== input.execution_side
    || signal.execution_asset_id !== input.execution_asset_id
    || signal.expires_at !== input.expires_at
}

export { orderRecoveryEvidence } from '@/services/polymarket/order-recovery'

function safeJson(value: string) {
  try {
    return JSON.parse(value || '{}') as unknown
  } catch {
    return { parseError: true, raw: value }
  }
}

function cents(value: number) {
  return Math.round(value * 100) / 100
}

export function isDefinitiveOrderRejection(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const record = error as Record<string, unknown>
  if (String(record.name ?? '').toLowerCase() !== 'requestrejectederror'
    && !/requestrejectederror/i.test(errorMessage(error))) return false
  const status = Number(record.status)
  // requireAcceptedOrder creates a local RequestRejectedError without an HTTP
  // status only after the exchange explicitly returns ok:false. HTTP 5xx may
  // have an unknown submission outcome and must never be retried blindly.
  return !Number.isFinite(status) || (status >= 400 && status < 500 && status !== 425 && status !== 429)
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

export function threeWayTemperatureFloor(wuForecastHighF: number | null, tafTemperatureC: number | null, modelPredictionC: number | null) {
  if (wuForecastHighF == null || tafTemperatureC == null || modelPredictionC == null
    || !Number.isFinite(wuForecastHighF) || !Number.isFinite(tafTemperatureC) || !Number.isFinite(modelPredictionC)) return null
  const wuTemperatureC = (wuForecastHighF - 32) * 5 / 9
  const wuRoundedC = roundHalfUp(wuTemperatureC)
  const modelRoundedC = roundHalfUp(modelPredictionC)
  const floorTemperatureC = Math.min(wuRoundedC, tafTemperatureC, modelRoundedC)
  return { wuTemperatureC, wuRoundedC, modelRoundedC, floorTemperatureC, targetTemperatureC: floorTemperatureC - 1 }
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

function orderField(value: unknown, ...keys: string[]) {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  for (const key of keys) if (record[key] !== undefined) return record[key]
  return undefined
}

function normalizedShareAmount(value: unknown) {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount <= 0) return 0
  return amount >= 1_000_000 ? amount / 1_000_000 : amount
}

/** Conservatively reserves the full original size of every live BUY order. */
export function openBuyOrderReservedShares(audit: TokenOrderAudit, tokenId: string): number {
  if (!Array.isArray(audit.openOrders)) throw new Error('Polymarket open orders returned an unexpected payload')
  return audit.openOrders.reduce<number>((total, order) => {
    const side = String(orderField(order, 'side') ?? '').trim().toUpperCase()
    const asset = String(orderField(order, 'tokenId', 'assetId', 'asset_id') ?? '').trim()
    if (side !== 'BUY' || (asset && asset !== tokenId)) return total
    return total + normalizedShareAmount(orderField(order, 'originalSize', 'original_size'))
  }, 0)
}

export function remainingNoPositionCapacity(currentShares: number, reservedBuyShares: number, maxShares = MAX_NO_POSITION_SHARES) {
  if (![currentShares, reservedBuyShares, maxShares].every(Number.isFinite) || currentShares < 0 || reservedBuyShares < 0 || maxShares <= 0) {
    throw new Error('Invalid NO position limit inputs')
  }
  return Math.max(0, Math.floor((maxShares - currentShares - reservedBuyShares + EPSILON) * 100) / 100)
}

export function noLimitAllowed(
  limitPrice: number | null,
  maxPrice = DEFAULT_MAX_NO_PRICE,
): limitPrice is number {
  return limitPrice != null && Number.isFinite(limitPrice) && limitPrice > 0 && limitPrice < maxPrice
}

function reconciliationState(response: unknown, requestedShares: number) {
  if (!response || typeof response !== 'object') return {
    filledShares: null as number | null,
    price: null as number | null,
    isOpen: false,
    terminal: false,
  }
  const record = response as Record<string, unknown>
  const orderState = exchangeState(record.order ?? record.openOrder, requestedShares)
  const matchedShares = Number(record.filledShares)
  const reconciledFilled = Number.isFinite(matchedShares) && matchedShares >= 0 ? matchedShares : 0
  const filledShares = Math.max(orderState.filledShares ?? 0, reconciledFilled)
  const reconciledPrice = Number(record.averageFillPrice)
  const isOpen = typeof record.isOpen === 'boolean' ? record.isOpen : Boolean(record.openOrder)
  const terminal = typeof record.terminal === 'boolean' ? record.terminal : !isOpen
  return {
    filledShares,
    price: Number.isFinite(reconciledPrice) ? reconciledPrice : orderState.price,
    isOpen,
    terminal,
  }
}

function cancellationWasAcknowledged(response: unknown, orderId: string) {
  if (!response || typeof response !== 'object') return false
  const record = response as Record<string, unknown>
  const cancelled = record.canceled ?? record.cancelled
  return Array.isArray(cancelled) && cancelled.includes(orderId)
}

/** The gap is an absolute probability-price gap: 10c means 0.10, not 10%. */
export function targetYesBidHasMinimumGap(
  targetYesBid: number | null,
  marketYesBids: ReadonlyArray<number | null>,
  minimumGap = MIN_TARGET_YES_GAP_FROM_HIGHEST,
) {
  if (targetYesBid == null || !Number.isFinite(targetYesBid) || !Number.isFinite(minimumGap) || minimumGap < 0) return false
  const finiteBids = marketYesBids.filter((bid): bid is number => bid != null && Number.isFinite(bid))
  if (!finiteBids.length) return false
  return Math.max(...finiteBids) - targetYesBid >= minimumGap - EPSILON
}

export function shouldSweepNoAsk(
  cancelledGtdCount: number,
  spread: number | null,
  ask: number | null,
  requiredCancellations = DEFAULT_TAKER_AFTER_CANCELLATIONS,
  maxSpread = DEFAULT_TAKER_MAX_SPREAD,
  maxAsk = DEFAULT_TAKER_MAX_ASK,
) {
  return Number.isInteger(cancelledGtdCount) && cancelledGtdCount >= requiredCancellations
    && spread != null && Number.isFinite(spread) && spread >= 0 && spread <= maxSpread + EPSILON
    && ask != null && Number.isFinite(ask) && ask > 0 && ask < maxAsk - EPSILON
}

export function gtdRestDurationMs(
  completedGtdCancellations: number,
  schedule = [DEFAULT_GTD_FIRST_REST_MS, DEFAULT_GTD_SECOND_REST_MS, DEFAULT_GTD_THIRD_REST_MS],
) {
  const stage = Math.max(0, Math.min(2, Math.floor(completedGtdCancellations)))
  return Math.max(5_000, Number(schedule[stage]) || schedule[2] || DEFAULT_GTD_THIRD_REST_MS)
}

export function gtdMinimumRestElapsed(createdAt: string, nowMs: number, minimumRestMs: number) {
  const createdAtMs = databaseTimestampMs(createdAt)
  return Number.isFinite(createdAtMs)
    && Number.isFinite(nowMs)
    && nowMs - createdAtMs >= Math.max(0, minimumRestMs)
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

function databaseTimestampMs(value: string) {
  return Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(' ', 'T')}Z` : value)
}

function finiteNumber(value: unknown) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function parsedBookLevels(levels: ClobBookLevel[] | undefined) {
  return (levels ?? []).flatMap((level) => {
    const priceValue = finiteNumber(level.price)
    const size = finiteNumber(level.size)
    return priceValue != null && size != null && size > EPSILON ? [{ price: priceValue, size }] : []
  })
}

export function clobBookQuote(
  book: ClobBook,
  excludeBuyOrder?: { price: number | null; remainingShares: number },
): Quote {
  let remainingToExclude = Math.max(0, excludeBuyOrder?.remainingShares ?? 0)
  const bids = parsedBookLevels(book.bids).map((level) => {
    if (!excludeBuyOrder || excludeBuyOrder.price == null || Math.abs(level.price - excludeBuyOrder.price) > EPSILON || remainingToExclude <= EPSILON) return level
    const deducted = Math.min(level.size, remainingToExclude)
    remainingToExclude -= deducted
    return { ...level, size: level.size - deducted }
  }).filter((level) => level.size > EPSILON)
  const asks = parsedBookLevels(book.asks)
  const bid = bids.length ? Math.max(...bids.map((level) => level.price)) : null
  const ask = asks.length ? Math.min(...asks.map((level) => level.price)) : null
  return { bid, ask, spread: bid != null && ask != null ? ask - bid : null }
}

async function fetchFreshClobQuote(
  assetId: string,
  excludeBuyOrder?: { price: number | null; remainingShares: number },
) {
  const response = await fetch(`https://clob.polymarket.com/book?token_id=${encodeURIComponent(assetId)}`, {
    cache: 'no-store',
    headers: { 'User-Agent': 'poly-lite-model-agreement-trader/1.0' },
  })
  if (!response.ok) throw new Error(`CLOB book returned HTTP ${response.status}`)
  return clobBookQuote(await response.json() as ClobBook, excludeBuyOrder)
}

export function modelPredictionDetails(row: Pick<WeatherModelInferenceRow, 'response_json'> | null) {
  if (!row) return { route: null, fusionPredictionC: null, metarPredictionC: null }
  try {
    const response = JSON.parse(row.response_json || '{}') as Record<string, unknown>
    return {
      route: typeof response.predictionRoute === 'string' ? response.predictionRoute : null,
      fusionPredictionC: finiteNumber(response.fusionPredictionC),
      metarPredictionC: finiteNumber(response.metarPredictionC),
    }
  } catch {
    return { route: null, fusionPredictionC: null, metarPredictionC: null }
  }
}

export class ModelAgreementTraderWorker {
  private readonly intervalMs = Math.max(500, numberEnv('MODEL_AGREEMENT_TRADER_POLL_INTERVAL_MS', DEFAULT_POLL_INTERVAL_MS))
  private readonly maxNoPrice = Math.min(DEFAULT_MAX_NO_PRICE, numberEnv('MODEL_AGREEMENT_TRADER_MAX_NO_PRICE', DEFAULT_MAX_NO_PRICE))
  private readonly gtdShares = numberEnv('MODEL_AGREEMENT_TRADER_GTD_SHARES', DEFAULT_GTD_SHARES)
  private readonly minNotionalUsd = numberEnv('MODEL_AGREEMENT_TRADER_MIN_NOTIONAL_USD', DEFAULT_MIN_NOTIONAL_USD)
  private readonly repriceStep = numberEnv('MODEL_AGREEMENT_TRADER_REPRICE_STEP', DEFAULT_REPRICE_STEP)
  private readonly gtdRestScheduleMs = [
    Math.max(5_000, numberEnv('MODEL_AGREEMENT_TRADER_GTD_FIRST_REST_MS', DEFAULT_GTD_FIRST_REST_MS)),
    Math.max(5_000, numberEnv('MODEL_AGREEMENT_TRADER_GTD_SECOND_REST_MS', DEFAULT_GTD_SECOND_REST_MS)),
    Math.max(5_000, numberEnv('MODEL_AGREEMENT_TRADER_GTD_THIRD_REST_MS', DEFAULT_GTD_THIRD_REST_MS)),
  ]
  private readonly takerAfterCancellations = Math.max(1, Math.floor(numberEnv('MODEL_AGREEMENT_TRADER_TAKER_AFTER_CANCELLATIONS', DEFAULT_TAKER_AFTER_CANCELLATIONS)))
  private readonly takerMaxSpread = Math.max(0, numberEnv('MODEL_AGREEMENT_TRADER_TAKER_MAX_SPREAD', DEFAULT_TAKER_MAX_SPREAD))
  private readonly takerMaxAsk = Math.min(DEFAULT_TAKER_MAX_ASK, numberEnv('MODEL_AGREEMENT_TRADER_TAKER_MAX_ASK', DEFAULT_TAKER_MAX_ASK))
  private readonly takerShares = Math.max(0.01, numberEnv('MODEL_AGREEMENT_TRADER_TAKER_SHARES', DEFAULT_TAKER_SHARES))
  private readonly maxQuoteAgeMs = Math.max(1_000, numberEnv('MODEL_AGREEMENT_TRADER_MAX_QUOTE_AGE_MS', DEFAULT_MAX_QUOTE_AGE_MS))
  private readonly notificationDedupMs = Math.max(0, numberEnv('MODEL_AGREEMENT_TRADER_NOTIFICATION_DEDUP_MS', DEFAULT_NOTIFICATION_DEDUP_MS))
  private readonly submissionRecoveryMs = Math.max(5_000, numberEnv('MODEL_AGREEMENT_TRADER_SUBMISSION_RECOVERY_MS', DEFAULT_SUBMISSION_RECOVERY_MS))
  private readonly failedOrderRecoveryIntervalMs = Math.max(1_000, numberEnv('MODEL_AGREEMENT_TRADER_FAILED_ORDER_RECOVERY_INTERVAL_MS', DEFAULT_FAILED_ORDER_RECOVERY_INTERVAL_MS))
  private readonly failedOrderRecoveryConfirmations = Math.max(2, Math.floor(numberEnv('MODEL_AGREEMENT_TRADER_FAILED_ORDER_RECOVERY_CONFIRMATIONS', DEFAULT_FAILED_ORDER_RECOVERY_CONFIRMATIONS)))
  private readonly blockedStations = stationSetEnv('MODEL_AGREEMENT_TRADER_BLOCKED_STATIONS')
  private readonly feed = new MetarMarketFeed((error) => { if (error) console.warn(`[MODEL-AGREEMENT] market feed: ${error}`) })
  private readonly lastOrderRefreshAt = new Map<number, number>()
  private readonly recentNotifications = new Map<string, number>()
  private readonly notificationsInFlight = new Set<string>()
  private readonly recentFactorSnapshotKeys = new Set<string>()
  private readonly retryableSubmissionAttempts = new Map<number, { count: number; retryAt: number }>()
  private readonly failedOrderRecoveryChecks = new Map<number, { emptyCount: number; checkedAt: number }>()
  private readonly positionCheckFailures = new Map<string, { count: number; retryAt: number; reason: string }>()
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

  private notify(signal: ModelAgreementSignalRow, title: string, body: string) {
    if (manualTradingControlRepository.isAssetManaged(signal.execution_asset_id)) return null
    const key = `${signal.id}\n${title}\n${body}`
    const now = Date.now()
    const lastAt = this.recentNotifications.get(key)
    if ((lastAt != null && now - lastAt < this.notificationDedupMs) || this.notificationsInFlight.has(key)) return null
    this.recentNotifications.forEach((previousAt, previousKey) => {
      if (now - previousAt > this.notificationDedupMs * 2) this.recentNotifications.delete(previousKey)
    })
    this.notificationsInFlight.add(key)
    modelAgreementTraderRepository.updateSignal(signal.id, {
      monitorNotificationStatus: 'sending',
      monitorNotificationReason: null,
    })
    const delivery = sendBarkNotification({ title, body, group: 'model-agreement-trader' }).then((result) => {
      if (result.sent) this.recentNotifications.set(key, Date.now())
      modelAgreementTraderRepository.updateSignal(signal.id, result.sent
        ? { monitorNotificationStatus: 'sent', monitorNotificationReason: null, monitorNotifiedAt: new Date().toISOString() }
        : { monitorNotificationStatus: 'failed', monitorNotificationReason: `Bark 推送失败：${result.reason}`, monitorNotifiedAt: new Date().toISOString() })
      return result
    }).finally(() => this.notificationsInFlight.delete(key))
    void delivery
    return delivery
  }

  private recordMonitorNotificationReason(signal: ModelAgreementSignalRow, reason: string, context?: FactorSnapshotContext) {
    this.captureFactorSnapshot(signal, 'waiting', reason, context)
    if (signal.monitor_notification_status === 'sent' || signal.monitor_notification_status === 'sending') return
    if (signal.monitor_notification_status === 'pending' && signal.monitor_notification_reason === reason) return
    modelAgreementTraderRepository.updateSignal(signal.id, {
      monitorNotificationStatus: 'pending',
      monitorNotificationReason: reason,
    })
  }

  private async positionLimitedBuyShares(signal: ModelAgreementSignalRow, requestedShares: number, limitPrice: number) {
    const previousFailure = this.positionCheckFailures.get(signal.execution_asset_id)
    if (previousFailure && previousFailure.retryAt > Date.now()) {
      this.recordMonitorNotificationReason(signal, previousFailure.reason)
      return null
    }

    const wallet = (process.env.POLYMARKET_FUNDER_ADDRESS || process.env.POLYMARKET_WALLET_ADDRESS || '').trim()
    if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) {
      this.recordMonitorNotificationReason(signal, 'Polymarket 资金钱包未配置，无法核对 5 shares 仓位上限，暂停下单')
      return null
    }

    let currentShares: number
    let reservedBuyShares: number
    try {
      const [positions, tokenAudit] = await Promise.all([
        fetchCurrentPolymarketPositions(wallet),
        auditPolymarketToken({ tokenId: signal.execution_asset_id }) as Promise<TokenOrderAudit>,
      ])
      currentShares = positions.find((item) => item.asset === signal.execution_asset_id)?.size ?? 0
      reservedBuyShares = openBuyOrderReservedShares(tokenAudit, signal.execution_asset_id)
      this.positionCheckFailures.delete(signal.execution_asset_id)
    } catch (error) {
      const count = (previousFailure?.count ?? 0) + 1
      const delay = Math.min(POSITION_CHECK_MAX_DELAY_MS, POSITION_CHECK_INITIAL_DELAY_MS * (2 ** Math.min(count - 1, 4)))
      const reason = `Polymarket 仓位或挂单查询失败，暂停下单；${Math.ceil(delay / 1_000)} 秒后重试：${errorMessage(error)}`
      this.positionCheckFailures.set(signal.execution_asset_id, { count, retryAt: Date.now() + delay, reason })
      this.recordMonitorNotificationReason(signal, reason)
      console.warn(`[MODEL-AGREEMENT] position preflight failed asset=${signal.execution_asset_id} retry=${delay}ms: ${errorMessage(error)}`)
      return null
    }

    const remainingShares = remainingNoPositionCapacity(currentShares, reservedBuyShares)
    if (currentShares >= MAX_NO_POSITION_SHARES - EPSILON) {
      const reason = `该 NO 资产当前已有 ${currentShares.toFixed(2)} shares，已达到单资产 ${MAX_NO_POSITION_SHARES.toFixed(2)} shares 上限`
      modelAgreementTraderRepository.updateSignal(signal.id, {
        status: 'failed', invalidReason: 'asset_position_limit_reached',
        monitorNotificationStatus: 'pending', monitorNotificationReason: reason,
      })
      this.captureFactorSnapshot(signal, 'asset_position_limit_blocked', reason, {
        limitPrice, actionKey: `position-limit:${signal.execution_asset_id}:${currentShares.toFixed(2)}`,
      })
      console.warn(`[MODEL-AGREEMENT] position limit blocked asset=${signal.execution_asset_id} current=${currentShares}`)
      return null
    }
    if (remainingShares <= EPSILON) {
      return this.recordMonitorNotificationReason(signal, `该 NO 资产现有仓位 ${currentShares.toFixed(2)} shares，另有 ${reservedBuyShares.toFixed(2)} shares BUY 挂单；等待可用仓位低于 ${MAX_NO_POSITION_SHARES.toFixed(2)} shares 上限`)
    }

    const allowedShares = Math.min(requestedShares, remainingShares)
    if (allowedShares * limitPrice < this.minNotionalUsd - EPSILON) {
      this.recordMonitorNotificationReason(signal, `该 NO 资产只剩 ${remainingShares.toFixed(2)} shares 容量，按当前价格不满足最小下单金额，暂停下单`)
      return null
    }
    if (allowedShares + EPSILON < requestedShares) {
      this.captureFactorSnapshot(signal, 'asset_position_size_capped', `按单资产 ${MAX_NO_POSITION_SHARES.toFixed(2)} shares 上限，将订单从 ${requestedShares.toFixed(2)} 缩减为 ${allowedShares.toFixed(2)} shares`, {
        limitPrice, actionKey: `position-cap:${signal.execution_asset_id}:${currentShares.toFixed(2)}:${reservedBuyShares.toFixed(2)}`,
      })
    }
    return allowedShares
  }

  private signalSummary(signal: ModelAgreementSignalRow) {
    return `${signal.city_name} · ${signal.station_icao}\nWU：${signal.wu_temperature_c?.toFixed(1) ?? '--'}→${signal.wu_rounded_temperature_c ?? '--'}°C · TAF：${signal.taf_temperature_c ?? '--'}°C · 模型主路：${signal.model_prediction_c?.toFixed(1) ?? '--'}→${signal.model_rounded_temperature_c ?? '--'}°C\n最低下限 T=${signal.agreement_temperature_c ?? '--'}°C · BUY NO：${signal.bucket_label}`
  }

  private keepDisabledWorkerAlive() {
    if (!this.running || boolEnv('MODEL_AGREEMENT_TRADER_ENABLED')) return
    this.timer = setTimeout(() => this.keepDisabledWorkerAlive(), 60_000)
  }

  private async tick() {
    if (!this.running || this.tickInFlight || !boolEnv('MODEL_AGREEMENT_TRADER_ENABLED')) return
    this.tickInFlight = true
    const startedAt = Date.now()
    try {
      weatherEntryReview.pump()
      const latestByStation = new Map<string, ThreeWayFloorSource>()
      for (const city of cities) {
        const station = city.airportCode?.trim().toUpperCase()
        if (!station || this.blockedStations.has(station)) continue
        latestByStation.set(station, this.latestThreeWaySource(city))
      }

      await this.refreshWeatherGuards(Array.from(latestByStation.values()))
      await this.recoverFailedOrderStates()
      await this.reconcileOpenSignals(latestByStation)
      for (const entry of Array.from(latestByStation.values())) {
        if (entry.floorTemperatureC != null && entry.targetTemperatureC != null) await this.ensureAndEvaluate(entry)
      }
    } catch (error) {
      logSqliteLock('model-agreement.tick', error, startedAt)
      console.error('[MODEL-AGREEMENT] tick failed', error)
    } finally {
      this.tickInFlight = false
      this.schedule()
    }
  }

  private async refreshWeatherGuards(sources: ThreeWayFloorSource[]) {
    const candidates = sources.flatMap((source) => {
      if (source.floorTemperatureC == null || source.targetTemperatureC == null) return []
      const line = this.findLine(source.city, source.targetTemperatureC)
      const snapshot = line
        ? this.feed.getSnapshots().find((item) => item.city.id === source.city.id && item.eventSlug === line.eventSlug)
        : null
      return line && snapshot ? [{ source, snapshot, eventId: snapshot.eventId, eventSlug: line.eventSlug }] : []
    })
    let cursor = 0
    const worker = async () => {
      while (cursor < candidates.length) {
        const candidate = candidates[cursor++]
        try {
          await weatherRiskGuard.checkAndEnforce({
            city: candidate.source.city,
            localDate: candidate.source.localDate,
            eventId: candidate.eventId,
            eventSlug: candidate.eventSlug,
            getMarketLadder: () => this.captureMarketLadder(candidate.snapshot),
          })
        } catch (error) {
          console.warn(`[MODEL-AGREEMENT] weather guard refresh failed station=${candidate.source.city.airportCode}: ${errorMessage(error)}`)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, candidates.length) }, () => worker()))
  }

  private async recoverFailedOrderStates() {
    const signals = modelAgreementTraderRepository.listRecoverableOrderFailureSignals()
      .filter((signal) => !manualTradingControlRepository.isAssetManaged(signal.execution_asset_id))
    if (!signals.length) return
    const candidates = signals.flatMap((signal) => {
      const order = modelAgreementTraderRepository.getLatestOrder(signal.id)
      if (!order?.exchange_order_id) return []
      const previous = this.failedOrderRecoveryChecks.get(order.id)
      if (previous && Date.now() - previous.checkedAt < this.failedOrderRecoveryIntervalMs) return []
      return [{ signal, order, exchangeOrderId: order.exchange_order_id, previous }]
    })
    if (!candidates.length) return
    const wallet = (process.env.POLYMARKET_FUNDER_ADDRESS || process.env.POLYMARKET_WALLET_ADDRESS || '').trim()
    if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) {
      console.warn('[MODEL-AGREEMENT] failed-order recovery skipped: Polymarket wallet is not configured')
      return
    }

    let positions
    try {
      positions = await fetchCurrentPolymarketPositions(wallet)
    } catch (error) {
      const checkedAt = Date.now()
      for (const { order } of candidates) this.failedOrderRecoveryChecks.set(order.id, { emptyCount: 0, checkedAt })
      console.warn(`[MODEL-AGREEMENT] failed-order position audit failed: ${errorMessage(error)}`)
      return
    }

    for (const { signal, order, exchangeOrderId, previous } of candidates) {
      try {
        const audit = await auditPolymarketOrder({ orderId: exchangeOrderId, tokenId: signal.execution_asset_id }) as OrderRecoveryAudit
        const evidence = orderRecoveryEvidence(audit, exchangeOrderId)
        const position = positions.find((item) => item.asset === signal.execution_asset_id)
        const positionSize = position?.size ?? 0

        if (evidence.filledShares > EPSILON) {
          const filled = Math.min(order.requested_shares ?? evidence.filledShares, evidence.filledShares)
          modelAgreementTraderRepository.updateOrder(order.id, {
            status: 'filled', filledShares: filled, averageFillPrice: evidence.averageFillPrice,
            response: { previous: safeJson(order.response_json), recoveryAudit: audit },
            error: order.error ? `${order.error}; 自动复核确认已有成交` : '自动复核确认已有成交',
          })
          modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', invalidReason: null, executedAt: new Date().toISOString() })
          this.captureFactorSnapshot(signal, 'gtd_recovery_fill_confirmed', `交易所复核确认已成交 ${filled.toFixed(2)} shares，禁止重复下单`, {
            actionKey: `order:${order.id}:recovery-fill`, order: { ...order, status: 'filled', filled_shares: filled },
          })
          this.notify(signal, filled + EPSILON < (order.requested_shares ?? filled) ? 'GTD 已部分成交' : 'GTD 已成交', `${this.signalSummary(signal)}\n交易所复核确认成交 ${filled.toFixed(2)} shares；信号不再重开。`)
          this.failedOrderRecoveryChecks.delete(order.id)
          continue
        }

        if (evidence.hasOpenOrder) {
          this.failedOrderRecoveryChecks.set(order.id, { emptyCount: 0, checkedAt: Date.now() })
          this.captureFactorSnapshot(signal, 'gtd_recovery_open_order_found', '交易所复核仍存在活动挂单，继续禁止重复下单', {
            actionKey: `order:${order.id}:recovery-open`, order,
          })
          continue
        }

        if (positionSize > EPSILON) {
          this.failedOrderRecoveryChecks.set(order.id, { emptyCount: 0, checkedAt: Date.now() })
          this.captureFactorSnapshot(signal, 'gtd_recovery_position_found', `交易所复核检测到当前持仓 ${positionSize.toFixed(2)} shares，继续禁止重复下单`, {
            actionKey: `order:${order.id}:recovery-position`, order,
          })
          continue
        }

        const emptyCount = (previous?.emptyCount ?? 0) + 1
        if (emptyCount < this.failedOrderRecoveryConfirmations) {
          this.failedOrderRecoveryChecks.set(order.id, { emptyCount, checkedAt: Date.now() })
          this.captureFactorSnapshot(signal, 'gtd_recovery_check_pending', `交易所第 ${emptyCount}/${this.failedOrderRecoveryConfirmations} 次确认：无挂单、无成交、无持仓`, {
            actionKey: `order:${order.id}:recovery-empty:${emptyCount}`, order,
          })
          continue
        }

        const recoveredAt = new Date().toISOString()
        modelAgreementTraderRepository.updateOrder(order.id, {
          status: 'cancelled', filledShares: 0, cancelRequestedAt: order.cancel_requested_at ?? recoveredAt,
          response: { previous: safeJson(order.response_json), recoveryAudit: audit },
          error: order.error ? `${order.error}; 交易所连续复核确认零成交且无挂单、无持仓` : '交易所连续复核确认零成交且无挂单、无持仓',
        })
        modelAgreementTraderRepository.updateSignal(signal.id, {
          status: 'invalidated', invalidReason: 'gtd_recovery_confirmed_no_exposure',
          monitorNotificationReason: '交易所已连续确认无挂单、无成交、无持仓；允许按当前条件重新评估',
        })
        this.captureFactorSnapshot(signal, 'gtd_recovery_rearmed', '交易所连续确认无挂单、无成交、无持仓；撤单异常已自动纠正，允许重新评估', {
          actionKey: `order:${order.id}:recovery-cleared`, order: { ...order, status: 'cancelled' },
        })
        this.failedOrderRecoveryChecks.delete(order.id)
      } catch (error) {
        this.failedOrderRecoveryChecks.set(order.id, { emptyCount: 0, checkedAt: Date.now() })
        console.warn(`[MODEL-AGREEMENT] failed-order audit failed signal=${signal.id}: ${errorMessage(error)}`)
      }
    }
  }

  private latestThreeWaySource(city: City): ThreeWayFloorSource {
    const targetLocalDate = localDate(new Date(), city.timezone)
    const wu = weatherComForecastRepository.getLatest(city.id, targetLocalDate) ?? null
    const taf = aviationTafForecastRepository.getLatestForCity(city.id) ?? null
    const model = weatherModelInferenceRepository.getLatestForDate(city.airportCode!.trim().toUpperCase(), targetLocalDate) ?? null
    const validFrom = taf?.valid_from_utc ? Date.parse(taf.valid_from_utc) : Number.NaN
    const validTo = taf?.valid_to_utc ? Date.parse(taf.valid_to_utc) : Number.NaN
    const tafIsCurrent = Boolean(taf && taf.report_type !== 'cnl'
      && Number.isFinite(validFrom) && Number.isFinite(validTo)
      && validFrom <= Date.now() && Date.now() < validTo)
    const tafHigh = tafIsCurrent && taf
      ? tafHighForLocalDate(taf.raw_taf, taf.issue_time_utc ?? undefined, targetLocalDate, city.timezone)
      : null
    const modelPredictionC = model?.status === 'succeeded' && model.predicted_tmax_c != null
      ? model.predicted_tmax_c
      : null
    const modelDetails = modelPredictionDetails(model)
    const floor = threeWayTemperatureFloor(wu?.forecast_high_f ?? null, tafHigh?.temperatureC ?? null, modelPredictionC)
    const wuTemperatureC = wu?.forecast_high_f == null ? null : (wu.forecast_high_f - 32) * 5 / 9
    return {
      city, localDate: targetLocalDate, wu, taf, model,
      wuTemperatureC,
      wuRoundedC: wuTemperatureC == null ? null : roundHalfUp(wuTemperatureC),
      tafTemperatureC: tafHigh?.temperatureC ?? null,
      modelPredictionC,
      modelRoundedC: floor?.modelRoundedC ?? null,
      modelPredictionRoute: modelDetails.route,
      fusionPredictionC: modelDetails.fusionPredictionC,
      metarPredictionC: modelDetails.metarPredictionC,
      floorTemperatureC: floor?.floorTemperatureC ?? null,
      targetTemperatureC: floor?.targetTemperatureC ?? null,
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

  private captureMarketLadder(snapshot: ReturnType<MetarMarketFeed['getSnapshots']>[number]) {
    return captureFuseMarketLadder(snapshot.lines, (assetId) => this.feed.getQuote(assetId))
  }

  private targetYesGapValidation(signal: Pick<ModelAgreementSignalRow, 'city_id' | 'yes_asset_id'>) {
    const snapshot = this.feed.getSnapshots().find((item) => item.city.id === signal.city_id)
    if (!snapshot) return { passed: false, reason: '无法定位目标城市的温度市场盘口' }
    const targetLine = snapshot.lines.find((line) => line.yesAssetId === signal.yes_asset_id)
    if (!targetLine) return { passed: false, reason: '无法定位目标温度档的 YES 资产' }
    const targetYesBid = this.quote(targetLine.yesAssetId).bid
    if (targetYesBid == null || !Number.isFinite(targetYesBid)) return { passed: false, reason: '目标温度档 YES bid 不可用或盘口已过期' }
    const marketYesBids = snapshot.lines.map((line) => this.quote(line.yesAssetId).bid)
    const finiteBids = marketYesBids.filter((bid): bid is number => bid != null && Number.isFinite(bid))
    if (!finiteBids.length) return { passed: false, reason: '市场最高 YES bid 不可用或盘口已过期' }
    const highestYesBid = Math.max(...finiteBids)
    const gap = highestYesBid - targetYesBid
    const passed = targetYesBidHasMinimumGap(targetYesBid, marketYesBids)
    return {
      passed,
      reason: passed ? null : `目标档 ${targetLine.label} YES bid=${price(targetYesBid)}，市场最高 YES bid=${price(highestYesBid)}，差值 ${price(gap)}；须至少低 ${price(MIN_TARGET_YES_GAP_FROM_HIGHEST)}`,
    }
  }

  private async ensureAndEvaluate(source: ThreeWayFloorSource) {
    const { city, wu, taf, model } = source
    if (!wu || !taf || !model || source.floorTemperatureC == null || source.targetTemperatureC == null
      || source.wuTemperatureC == null || source.wuRoundedC == null || source.tafTemperatureC == null
      || source.modelPredictionC == null || source.modelRoundedC == null) return
    const line = this.findLine(city, source.targetTemperatureC)
    if (!line) return
    // A manually managed market stays outside the batch strategy even after
    // its exchange position disappears. Do not create, refresh or notify a
    // signal for its NO asset.
    if (manualTradingControlRepository.isAssetManaged(line.noAssetId)) return
    const station = city.airportCode!.trim().toUpperCase()
    const key = `${station}:${source.localDate}:${STRATEGY_VERSION}:NO:${line.noAssetId}`
    const existing = modelAgreementTraderRepository.getSignalByKey(key)
    const marketSnapshot = this.feed.getSnapshots().find((item) => item.city.id === city.id && item.eventSlug === line.eventSlug)
    if (!marketSnapshot) return
    const weatherGuard = await weatherRiskGuard.checkAndEnforce({
      city,
      localDate: source.localDate,
      eventId: marketSnapshot.eventId,
      eventSlug: line.eventSlug,
      getMarketLadder: () => this.captureMarketLadder(marketSnapshot),
    })
    if (weatherGuard.status !== 'clear') {
      if (existing && ['armed', 'submitting', 'fak_submitted', 'gtd_live'].includes(existing.status)) {
        if (weatherGuard.status === 'fused') {
          this.captureFactorSnapshot(existing, 'abnormal_weather_event_fused', weatherGuard.reason ?? '城市当日天气熔断')
          await this.closeSignal(existing, 'abnormal_weather_event_fused', 'invalidated')
        } else {
          this.recordMonitorNotificationReason(existing, `天气熔断守门暂不可用，暂停下单：${weatherGuard.reason ?? '天气数据无法确认'}`)
          // Missing risk data must not prevent exchange reconciliation or leave
          // an expired approval's BUY resting on the exchange.
          await this.evaluateSignal(existing, false)
        }
      }
      return
    }
    const input = {
      signal_key: key, station_icao: station, city_id: city.id, city_name: city.nameEn, local_date: source.localDate,
      strategy_version: STRATEGY_VERSION, inference_id: model.id,
      // Keep the model branch columns faithful to their names. Older inference
      // responses without branch values fall back to the selected main route.
      fusion_prediction_c: source.fusionPredictionC ?? source.modelPredictionC,
      metar_prediction_c: source.metarPredictionC ?? source.modelPredictionC,
      target_temperature_c: source.targetTemperatureC, agreement_temperature_c: source.floorTemperatureC,
      wu_snapshot_id: wu.id, wu_forecast_high_f: wu.forecast_high_f,
      wu_temperature_c: source.wuTemperatureC, wu_rounded_temperature_c: source.wuRoundedC,
      taf_snapshot_id: taf.id, taf_temperature_c: source.tafTemperatureC, taf_issue_time_utc: taf.issue_time_utc,
      model_prediction_c: source.modelPredictionC, model_rounded_temperature_c: source.modelRoundedC,
      model_prediction_route: source.modelPredictionRoute,
      event_slug: line.eventSlug, event_title: line.eventTitle,
      bucket_label: line.label, yes_asset_id: line.yesAssetId, no_asset_id: line.noAssetId,
      execution_side: 'NO' as const, execution_asset_id: line.noAssetId,
      expires_at: signalExpiry(localDateEndUtc(source.localDate, city.timezone), line.marketEndAt),
    }
    const candidateNoQuote = this.quote(line.noAssetId)
    const candidateLimit = candidateNoQuote.bid != null
      ? this.postOnlyLimit(candidateNoQuote.bid, candidateNoQuote.ask)
      : null
    // A record is a trading signal only after every static market prerequisite
    // has passed. Do not persist a "waiting" candidate when NO is already at
    // an end-of-market price (for example 98¢/99¢): it cannot ever submit a
    // permitted order under the strict price < 95¢ rule.
    if (!this.eligibleNoLimit(candidateLimit)) {
      if (existing && ['armed', 'submitting', 'fak_submitted', 'gtd_live'].includes(existing.status)) {
        const reason = candidateLimit == null
          ? 'NO bid 不可用、盘口倒挂或已过期，未形成可执行信号'
          : `NO 可挂限价 ${price(candidateLimit)} 必须严格低于 ${price(this.maxNoPrice)}，未形成可执行信号`
        this.captureFactorSnapshot(existing, 'no_execution_price_blocked', reason, {
          quote: this.quote(line.yesAssetId), noQuote: candidateNoQuote, limitPrice: candidateLimit,
        })
        await this.closeSignal(existing, 'no_execution_price_outside_signal_range', 'armed')
      }
      return
    }
    const targetYesGap = this.targetYesGapValidation(input)
    if (!targetYesGap.passed) {
      if (existing && ['armed', 'submitting', 'fak_submitted', 'gtd_live'].includes(existing.status)) {
        this.captureFactorSnapshot(existing, 'target_yes_gap_blocked', targetYesGap.reason)
        await this.closeSignal(existing, 'target_yes_bid_gap_below_10c', 'armed')
      }
      return
    }
    if (existing?.status === 'invalidated') {
      const rearmed = modelAgreementTraderRepository.rearmInvalidatedSignal(existing.id, input)
      if (rearmed) {
        this.captureSourceAuditSnapshot(rearmed, source, 'source_refreshed')
        await this.evaluateSignal(rearmed)
      }
      return
    }
    if (existing?.status === 'failed') {
      const legacyRearmed = modelAgreementTraderRepository.rearmLegacyCityDayBucketLockSignal(existing.id)
      const rearmed = legacyRearmed
        ? modelAgreementTraderRepository.refreshSignalInput(legacyRearmed.id, input) ?? legacyRearmed
        : modelAgreementTraderRepository.rearmSafeNoExchangeOrderFailureSignal(existing.id, input)
      if (rearmed) {
        this.captureSourceAuditSnapshot(rearmed, source, 'source_refreshed')
        await this.evaluateSignal(rearmed)
      }
      return
    }
    if (existing) {
      const sourceChanged = existing.wu_snapshot_id !== input.wu_snapshot_id
        || existing.taf_snapshot_id !== input.taf_snapshot_id
        || existing.inference_id !== input.inference_id
        || existing.fusion_prediction_c !== input.fusion_prediction_c
        || existing.metar_prediction_c !== input.metar_prediction_c
        || existing.model_prediction_route !== input.model_prediction_route
      const refreshed = signalInputChanged(existing, input)
        ? modelAgreementTraderRepository.refreshSignalInput(existing.id, input) ?? existing
        : existing
      if (sourceChanged) this.captureSourceAuditSnapshot(refreshed, source, 'source_refreshed')
      await this.evaluateSignal(refreshed)
      return
    }
    const signal = modelAgreementTraderRepository.createSignal(input)
    if (signal) {
      this.captureSourceAuditSnapshot(signal, source, 'signal_created')
      await this.evaluateSignal(signal)
    }
  }

  private captureSourceAuditSnapshot(
    signal: ModelAgreementSignalRow,
    source: ThreeWayFloorSource,
    eventType: 'signal_created' | 'source_refreshed',
  ) {
    if (!source.wu || !source.taf || !source.model) return
    const reason = `WU、TAF、模型主路三值的最低下限为 T=${source.floorTemperatureC}°C，目标为 T-1 的 NO`
    this.captureFactorSnapshot(signal, eventType, reason, {
      actionKey: `wu:${source.wu.id}:taf:${source.taf.id}:model:${source.model.id}`,
      quote: this.quote(signal.yes_asset_id),
      noQuote: this.quote(signal.no_asset_id),
      auditSource: { wu: source.wu, taf: source.taf, model: source.model },
    })
  }

  private async reconcileOpenSignals(latestByStation: Map<string, ThreeWayFloorSource>) {
    for (const signal of modelAgreementTraderRepository.listOpenSignals()) {
      if (manualTradingControlRepository.isAssetManaged(signal.execution_asset_id)) continue
      if (signal.execution_side !== 'NO' || signal.strategy_version !== STRATEGY_VERSION) {
        await this.closeSignal(signal, 'strategy_changed_to_three_way_floor_t_minus_1_no', 'invalidated')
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
      if (!latest || latest.floorTemperatureC == null || latest.targetTemperatureC == null) {
        await this.closeSignal(signal, 'wu_taf_or_model_main_route_missing', 'invalidated')
        continue
      }
      const latestLine = this.findLine(latest.city, latest.targetTemperatureC)
      if (!latestLine) {
        if (signal.status !== 'armed') await this.evaluateSignal(signal, false)
        continue
      }
      if (latest.localDate !== signal.local_date || latestLine.yesAssetId !== signal.yes_asset_id) {
        await this.closeSignal(signal, 'three_way_floor_changed_bucket', 'invalidated')
        continue
      }
      // The following ensureAndEvaluate pass first refreshes the signal with
      // this exact WU/TAF/model snapshot, then evaluates or manages its order.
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

  private persistQuotesIfChanged(signal: ModelAgreementSignalRow, quotes: MarketQuotes) {
    const changed = signal.last_yes_bid !== quotes.yes.bid
      || signal.last_yes_ask !== quotes.yes.ask
      || signal.last_no_bid !== quotes.no.bid
      || signal.last_no_ask !== quotes.no.ask
    if (!changed) return false
    modelAgreementTraderRepository.updateSignal(signal.id, {
      yesBid: quotes.yes.bid, yesAsk: quotes.yes.ask,
      noBid: quotes.no.bid, noAsk: quotes.no.ask,
    })
    // Keep this tick's in-memory row aligned so a later fresh-book check does
    // not write the same quote a second time.
    signal.last_yes_bid = quotes.yes.bid
    signal.last_yes_ask = quotes.yes.ask
    signal.last_no_bid = quotes.no.bid
    signal.last_no_ask = quotes.no.ask
    return true
  }

  private async freshBookQuotes(signal: ModelAgreementSignalRow, excludeOrder?: ModelAgreementOrderRow): Promise<MarketQuotes> {
    const remainingShares = excludeOrder
      ? Math.max(0, (excludeOrder.requested_shares ?? 0) - excludeOrder.filled_shares)
      : 0
    const no = await fetchFreshClobQuote(signal.execution_asset_id, excludeOrder ? {
      price: excludeOrder.limit_price,
      remainingShares,
    } : undefined)
    return { yes: this.quote(signal.yes_asset_id), no }
  }

  /**
   * Immutable audit snapshot for human review.  The semantic key deliberately
   * deduplicates repeated poll iterations, while a new WU/TAF/model version,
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
    const wu = context.auditSource?.wu ?? (city ? weatherComForecastRepository.getLatest(city.id, signal.local_date) : undefined)
    const taf = context.auditSource?.taf ?? null
    const model = context.auditSource?.model ?? null
    const marketUnit = bucket?.unit ?? 'C'
    const wuForecast = wu?.forecast_high_f == null ? null : marketUnit === 'F'
      ? wu.forecast_high_f
      : (wu.forecast_high_f - 32) * 5 / 9
    const wuRounded = wuForecast == null ? null : roundHalfUp(wuForecast)
    const limitPrice = context.limitPrice ?? context.order?.limit_price ?? null
    const anchor = context.actionKey
      ?? `${reason ?? ''}|${signal.wu_snapshot_id ?? 'no-wu'}|${signal.taf_snapshot_id ?? 'no-taf'}|${signal.inference_id}|${signal.model_prediction_c ?? 'no-model'}|${quote.bid ?? 'no-yes-bid'}|${quote.ask ?? 'no-yes-ask'}|${noQuote.bid ?? 'no-no-bid'}|${noQuote.ask ?? 'no-no-ask'}|${limitPrice ?? 'no-limit'}`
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
      market: {
        capturedAtUtc: new Date().toISOString(),
        targetBucket: signal.bucket_label,
        yesAssetId: signal.yes_asset_id,
        noAssetId: signal.no_asset_id,
        yesBid: quote.bid,
        yesAsk: quote.ask,
        noBid: noQuote.bid,
        noAsk: noQuote.ask,
        noSpread: noQuote.spread,
      },
      strategy: {
        version: signal.strategy_version, floorTemperatureC: signal.agreement_temperature_c,
        targetTemperatureC: signal.target_temperature_c,
        tafSnapshotId: signal.taf_snapshot_id, tafTemperatureC: signal.taf_temperature_c,
        tafIssueTimeUtc: signal.taf_issue_time_utc,
        modelInferenceId: signal.inference_id,
        fusionPredictionC: signal.fusion_prediction_c,
        metarPredictionC: signal.metar_prediction_c,
        modelPredictionC: signal.model_prediction_c,
        modelRoundedTemperatureC: signal.model_rounded_temperature_c,
        modelPredictionRoute: signal.model_prediction_route,
      },
      wu: wu ? {
        snapshotId: wu.id, forecastHighF: wu.forecast_high_f, forecastTemperature: wuForecast,
        roundedTemperature: wuRounded, targetLocalDate: wu.target_local_date,
        validTimeLocal: wu.forecast_valid_time_local, validTimeUtc: wu.forecast_valid_time_utc,
        expirationTimeUtc: wu.forecast_expiration_time_utc,
        contentHash: wu.forecast_content_hash, collectedAtUtc: wu.collected_at_utc,
        rawForecastJson: context.auditSource ? wu.raw_forecast_json : undefined,
        rawObservationJson: context.auditSource ? wu.raw_observation_json : undefined,
      } : null,
      taf: taf ? {
        snapshotId: taf.id, reportType: taf.report_type, issueTimeUtc: taf.issue_time_utc,
        validFromUtc: taf.valid_from_utc, validToUtc: taf.valid_to_utc,
        selectedTxC: signal.taf_temperature_c, storedForecastHighC: taf.forecast_high_c,
        storedForecastHighAtUtc: taf.forecast_high_at_utc, contentHash: taf.content_hash,
        collectedAtUtc: taf.collected_at_utc, rawTaf: taf.raw_taf,
      } : { snapshotId: signal.taf_snapshot_id, selectedTxC: signal.taf_temperature_c },
      modelInference: model ? {
        id: model.id, stationIcao: model.station_icao, localDate: model.local_date,
        localHour: model.local_hour, triggerType: model.trigger_type,
        triggerSourceId: model.trigger_source_id, triggerObservedAtUtc: model.trigger_observed_at_utc,
        triggerReceivedAtUtc: model.trigger_received_at_utc, modelVersion: model.model_version,
        featureSchemaVersion: model.feature_schema_version, tafSnapshotId: model.taf_snapshot_id,
        metarObservationId: model.metar_observation_id, predictedTmaxC: model.predicted_tmax_c,
        roundedTmax: model.rounded_tmax, maxTemperatureSoFarC: model.max_temperature_so_far_c,
        status: model.status, latencyMs: model.latency_ms, response: safeJson(model.response_json),
        request: safeJson(model.request_json), createdAt: model.created_at,
      } : { id: signal.inference_id },
    }
    const snapshotKey = `${signal.id}|${eventType}|${anchor}`
    if (this.recentFactorSnapshotKeys.has(snapshotKey)) return
    modelAgreementTraderRepository.recordFactorSnapshot({
      signal_id: signal.id, event_type: eventType, reason,
      snapshot_key: snapshotKey,
      yes_bid: quote.bid, yes_ask: quote.ask, no_bid: noQuote.bid, no_ask: noQuote.ask,
      spread: noQuote.spread, limit_price: limitPrice,
      fusion_prediction_c: signal.fusion_prediction_c, metar_prediction_c: signal.metar_prediction_c,
      taf_temperature_c: signal.taf_temperature_c, wu_snapshot_id: wu?.id ?? signal.wu_snapshot_id,
      wu_forecast_high_f: wu?.forecast_high_f ?? null, wu_forecast_temperature: wuForecast,
      wu_rounded_temperature: wuRounded,
      model_prediction_c: signal.model_prediction_c,
      model_rounded_temperature_c: signal.model_rounded_temperature_c,
      payload_json: JSON.stringify(payload),
    })
    this.recentFactorSnapshotKeys.add(snapshotKey)
    if (this.recentFactorSnapshotKeys.size > 5_000) {
      const oldest = this.recentFactorSnapshotKeys.values().next().value
      if (oldest !== undefined) this.recentFactorSnapshotKeys.delete(oldest)
    }
  }

  private eligibleNoLimit(limitPrice: number | null): limitPrice is number {
    return noLimitAllowed(limitPrice, this.maxNoPrice)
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

  private async evaluateSignal(signal: ModelAgreementSignalRow, allowNewOrders = true) {
    if (manualTradingControlRepository.isAssetManaged(signal.execution_asset_id)) return
    if (Date.now() >= Date.parse(signal.expires_at)) return this.closeSignal(signal, 'market_day_expired', 'expired')
    // A terminal signal is immutable. In particular, never turn an already
    // submitted/executed order into a second order on the next poll.
    if (!['armed', 'submitting', 'fak_submitted', 'gtd_live'].includes(signal.status)) return
    if (weatherPositionFuseRepository.isEventFused(signal.event_slug)) {
      this.captureFactorSnapshot(signal, 'abnormal_weather_event_fused', '机场异常天气或 SPECI 冲击已触发城市当日熔断，禁止继续 BUY')
      return this.closeSignal(signal, 'abnormal_weather_event_fused', 'invalidated')
    }
    if (weatherPositionFuseRepository.isAssetConditionFused(signal.event_slug, signal.execution_asset_id)) {
      this.captureFactorSnapshot(signal, 'signal_condition_asset_fused', '三源条件已失效，该资产正在或已经执行熔断退出')
      return this.closeSignal(signal, 'signal_condition_asset_fused', 'invalidated')
    }
    const retry = this.retryableSubmissionAttempts.get(signal.id)
    if (signal.status === 'armed' && retry && Date.now() < retry.retryAt) return
    const latestOrder = modelAgreementTraderRepository.getLatestOrder(signal.id)

    // A process can die between persisting the intent and receiving the
    // exchange response. Fail closed: a pending submission is never retried.
    if (signal.status === 'submitting' || latestOrder?.status === 'pending') {
      const createdAt = latestOrder ? databaseTimestampMs(latestOrder.created_at) : Number.NaN
      if (Number.isFinite(createdAt) && Date.now() - createdAt < this.submissionRecoveryMs) return
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'pending_order_submission_needs_manual_review' })
      this.notify(signal, '订单状态待人工确认', `${this.signalSummary(signal)}\n发现进程重启前遗留的未确认下单请求，已停止自动重试。`)
      return
    }

    if (signal.status === 'fak_submitted') {
      if (latestOrder) await this.refreshFakOrder(signal, latestOrder)
      return
    }

    if (signal.status === 'gtd_live') {
      // A live signal without its persisted order cannot be proved safe to
      // replace. Fail closed instead of treating it like a fresh entry.
      if (!latestOrder) {
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'gtd_order_record_missing_needs_manual_review' })
        this.notify(signal, 'GTD 订单记录缺失', `${this.signalSummary(signal)}\n无法确认原 GTD 是否成交，已停止自动下单，请人工核对交易所订单和持仓。`)
        return
      }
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
        if (!weatherEntryReview.approval(signal)) {
          // Cancel even a partially filled remainder; existing position exits
          // still belong exclusively to the position-fuse worker.
          await this.cancelGtd(signal, refreshed, 'weather_entry_approval_missing_or_expired')
          return
        }
        const streamingQuotes = this.quotes(signal)
        this.persistQuotesIfChanged(signal, streamingQuotes)
        if (!allowNewOrders) return
        const completedGtdCancellations = modelAgreementTraderRepository.countZeroFillGtdCancellations(signal.id)
        const restDurationMs = gtdRestDurationMs(completedGtdCancellations, this.gtdRestScheduleMs)
        if (!gtdMinimumRestElapsed(refreshed.created_at, Date.now(), restDurationMs) || refreshed.filled_shares > EPSILON) return

        let decisionQuotes: MarketQuotes
        try {
          // Read the complete current CLOB book and subtract this strategy's
          // own remaining bid before deriving the external best bid/spread.
          decisionQuotes = await this.freshBookQuotes(signal, refreshed)
        } catch (error) {
          console.warn(`[MODEL-AGREEMENT] fresh CLOB book failed signal=${signal.id}: ${errorMessage(error)}`)
          return
        }
        this.persistQuotesIfChanged(signal, decisionQuotes)

        const finalGtdStage = completedGtdCancellations >= this.takerAfterCancellations - 1
        if (finalGtdStage) {
          const canSweep = shouldSweepNoAsk(
            completedGtdCancellations + 1,
            decisionQuotes.no.spread,
            decisionQuotes.no.ask,
            this.takerAfterCancellations,
            this.takerMaxSpread,
            this.takerMaxAsk,
          ) && this.eligibleNoLimit(decisionQuotes.no.ask)
          // Keep the already-confirmed live GTD in place when the spread is
          // wide or the ask is at least 90c. Do not cancel and recreate it:
          // that avoids a duplicate while its fill state is still changing.
          if (!canSweep) return
        } else {
          const nextLimit = decisionQuotes.no.bid == null
            ? null
            : this.postOnlyLimit(decisionQuotes.no.bid, decisionQuotes.no.ask)
          if (!this.eligibleNoLimit(nextLimit)) return
        }

        const stageNumber = Math.min(completedGtdCancellations + 1, 3)
        const reason = finalGtdStage ? 'third_gtd_rest_elapsed_sweep' : `gtd_stage_${stageNumber}_rest_elapsed_reprice`
        if ((await this.cancelGtd(signal, refreshed, reason)) !== 'cancelled_zero') return

        try {
          // The prior order is now terminal. Pull the book again so the new
          // price is based on the post-cancel market, not oldPrice + 1¢.
          const postCancelQuotes = await this.freshBookQuotes(signal)
          this.persistQuotesIfChanged(signal, postCancelQuotes)
          return this.submitByCancellationPolicy(signal, postCancelQuotes)
        } catch (error) {
          console.warn(`[MODEL-AGREEMENT] post-cancel CLOB book failed signal=${signal.id}: ${errorMessage(error)}`)
          return
        }
      }
      // refreshGtdOrder may have observed a fill, cancellation, rejection, or
      // another terminal state and updated the persisted signal. Never fall
      // through with the stale in-memory `gtd_live` signal to submit anew.
      return
    }

    if (!allowNewOrders) return

    const quotes = this.quotes(signal)
    this.persistQuotesIfChanged(signal, quotes)
    const context = { quote: quotes.yes, noQuote: quotes.no }
    if (quotes.no.bid == null || !Number.isFinite(quotes.no.bid)) return this.recordMonitorNotificationReason(signal, 'NO bid 不可用或盘口已过期', context)
    // Deliberately independent from WEATHER_SHADOW_REAL_ORDER_ENABLED: enabling
    // this model strategy must not silently reactivate legacy shadow strategies.
    if (!boolEnv('MODEL_AGREEMENT_TRADER_REAL_ORDER_ENABLED')) return this.recordMonitorNotificationReason(signal, '三源保守下限策略实盘开关未开启', context)
    if (modelAgreementTraderRepository.hasOtherAssetExposure(signal.id, signal.station_icao, signal.local_date, signal.execution_asset_id)) {
      modelAgreementTraderRepository.updateSignal(signal.id, {
        status: 'failed',
        invalidReason: 'existing_position_or_order_for_asset',
        monitorNotificationStatus: 'pending',
        monitorNotificationReason: '同一 NO 资产已经存在成交或活动订单',
      })
      this.captureFactorSnapshot(signal, 'duplicate_exposure_blocked', '同一 NO 资产已经存在成交或活动订单', { ...context, actionKey: `duplicate:${signal.execution_asset_id}` })
      return
    }
    const limitPrice = this.postOnlyLimit(quotes.no.bid, quotes.no.ask)
    if (limitPrice == null || limitPrice <= 0 || limitPrice >= 1) return this.recordMonitorNotificationReason(signal, 'NO 盘口倒挂或限价无效，无法生成 post-only GTD', context)
    if (!this.eligibleNoLimit(limitPrice)) return this.recordMonitorNotificationReason(signal, `NO 挂单价 ${price(limitPrice)} 必须严格低于 ${price(this.maxNoPrice)}`, { ...context, limitPrice })
    const cityDayFill = modelAgreementTraderRepository.getCityDayFilledExposure(signal)
    if (cityDayFill) {
      const reason = `城市当日已有真实成交 ${cityDayFill.bucket_label}（${cityDayFill.filled_shares.toFixed(2)} shares），拒绝再次下单 ${signal.bucket_label}`
      modelAgreementTraderRepository.updateSignal(signal.id, {
        status: 'failed',
        invalidReason: 'city_day_filled_exposure',
        monitorNotificationStatus: 'pending',
        monitorNotificationReason: reason,
      })
      this.captureFactorSnapshot(signal, 'city_day_filled_exposure_blocked', reason, {
        ...context, limitPrice, actionKey: `city-day-fill:${cityDayFill.order_id}`,
      })
      console.warn(`[MODEL-AGREEMENT] city/day filled exposure blocked station=${signal.station_icao} date=${signal.local_date} filled=${cityDayFill.bucket_label} requested=${signal.bucket_label}`)
      return
    }
    const review = weatherEntryReview.ensure(signal)
    if (!weatherEntryReview.approval(signal)) {
      this.recordMonitorNotificationReason(signal, `Weather Agent #${review.id} 第${review.round}轮 ${review.status}：${review.reason ?? '等待分析完成（通常 3–5 分钟）'}`)
      return
    }
    return this.submitByCancellationPolicy(signal, quotes, { passiveLimit: limitPrice })
  }

  private entryApprovalForSubmission(signal: ModelAgreementSignalRow, quotesReadAt: number) {
    if (!boolEnv('MODEL_AGREEMENT_TRADER_ENABLED') || !boolEnv('MODEL_AGREEMENT_TRADER_REAL_ORDER_ENABLED')
      || this.blockedStations.has(signal.station_icao) || Date.now() - quotesReadAt > this.maxQuoteAgeMs
      || manualTradingControlRepository.isAssetManaged(signal.execution_asset_id)
      || !this.targetYesGapValidation(signal).passed
      || modelAgreementTraderRepository.getCityDayFilledExposure(signal)
      || modelAgreementTraderRepository.hasOtherAssetExposure(signal.id, signal.station_icao, signal.local_date, signal.execution_asset_id)) return undefined
    const city = cities.find(candidate => candidate.id === signal.city_id)
    if (!city || city.airportCode?.toUpperCase() !== signal.station_icao) return undefined
    // Re-read all three sources after the potentially slow risk/position calls.
    const source = this.latestThreeWaySource(city)
    const line = source.targetTemperatureC == null ? null : this.findLine(city, source.targetTemperatureC)
    if (!line || source.floorTemperatureC == null || source.localDate !== signal.local_date
      || line.eventSlug !== signal.event_slug || line.noAssetId !== signal.execution_asset_id
      || line.yesAssetId !== signal.yes_asset_id || line.label !== signal.bucket_label
      || entryEvidenceKey(signal) !== entryEvidenceKey({ ...signal,
        target_temperature_c: source.targetTemperatureC!, wu_rounded_temperature_c: source.wuRoundedC,
        taf_snapshot_id: source.taf?.id ?? null,
        taf_temperature_c: source.tafTemperatureC, taf_issue_time_utc: source.taf?.issue_time_utc ?? null,
        model_rounded_temperature_c: source.modelRoundedC, model_prediction_route: source.modelPredictionRoute,
      })) return undefined
    return weatherEntryReview.approval(signal)
  }

  private async submitByCancellationPolicy(
    signal: ModelAgreementSignalRow,
    quotes: MarketQuotes,
    passive?: { passiveLimit: number },
  ) {
    if (quotes.no.bid == null) return
    const cancelledGtdCount = modelAgreementTraderRepository.countZeroFillGtdCancellations(signal.id)
    if (shouldSweepNoAsk(cancelledGtdCount, quotes.no.spread, quotes.no.ask, this.takerAfterCancellations, this.takerMaxSpread, this.takerMaxAsk)
      && this.eligibleNoLimit(quotes.no.ask)) {
      return this.submitNoTaker(signal, quotes, cancelledGtdCount)
    }
    const limitPrice = passive?.passiveLimit
      ?? (quotes.no.bid == null ? null : this.postOnlyLimit(quotes.no.bid, quotes.no.ask))
    if (!this.eligibleNoLimit(limitPrice)) return
    return this.submitGtd(signal, quotes)
  }

  private async weatherGuardAllowsSubmission(signal: ModelAgreementSignalRow) {
    const city = cities.find((candidate) => candidate.id === signal.city_id)
    const snapshot = this.feed.getSnapshots().find((candidate) => (
      candidate.city.id === signal.city_id && candidate.eventSlug === signal.event_slug
    ))
    if (!city || !snapshot) {
      this.recordMonitorNotificationReason(signal, '天气熔断守门无法定位城市事件，暂停下单')
      return false
    }
    const result = await weatherRiskGuard.checkAndEnforce({
      city,
      localDate: signal.local_date,
      eventId: snapshot.eventId,
      eventSlug: signal.event_slug,
      forceRefresh: true,
      getMarketLadder: () => this.captureMarketLadder(snapshot),
    })
    if (result.status === 'clear') return true
    if (result.status === 'fused') {
      this.captureFactorSnapshot(signal, 'abnormal_weather_event_fused', result.reason ?? '城市当日天气熔断')
      await this.closeSignal(signal, 'abnormal_weather_event_fused', 'invalidated')
      return false
    }
    this.recordMonitorNotificationReason(signal, `天气熔断守门暂不可用，暂停下单：${result.reason ?? '天气数据无法确认'}`)
    return false
  }

  private async submitNoTaker(signal: ModelAgreementSignalRow, quotes: MarketQuotes, cancelledGtdCount: number) {
    if (manualTradingControlRepository.isAssetManaged(signal.execution_asset_id)) return
    if (!weatherEntryReview.approval(signal)) return
    if (!await this.weatherGuardAllowsSubmission(signal)) return
    const quotesReadAt = Date.now()
    quotes = await this.freshBookQuotes(signal)
    if (!shouldSweepNoAsk(cancelledGtdCount, quotes.no.spread, quotes.no.ask, this.takerAfterCancellations, this.takerMaxSpread, this.takerMaxAsk)) return
    const ask = quotes.no.ask
    if (!this.eligibleNoLimit(ask)) return
    if (ask >= this.takerMaxAsk - EPSILON) {
      this.captureFactorSnapshot(signal, 'no_taker_ask_cap_blocked', `NO ask ${price(ask)} 已达到主动扫单上限 ${price(this.takerMaxAsk)}，改回被动 GTD 等待`, {
        quote: quotes.yes, noQuote: quotes.no, limitPrice: ask,
      })
      return this.submitGtd(signal, quotes)
    }
    if (weatherPositionFuseRepository.isEventFused(signal.event_slug)) {
      return this.closeSignal(signal, 'abnormal_weather_event_fused', 'invalidated')
    }
    if (weatherPositionFuseRepository.isAssetConditionFused(signal.event_slug, signal.execution_asset_id)) {
      return this.closeSignal(signal, 'signal_condition_asset_fused', 'invalidated')
    }
    if (Date.parse(signal.expires_at) <= Date.now() + 190_000) return this.closeSignal(signal, 'market_day_expired', 'expired')
    const requestedShares = await this.positionLimitedBuyShares(signal, this.takerShares, ask)
    if (requestedShares == null) return
    const approval = this.entryApprovalForSubmission(signal, quotesReadAt)
    if (!approval) return
    const requestedNotionalUsd = cents(ask * requestedShares)
    const order = modelAgreementTraderRepository.claimOrder({
      signalId: signal.id, weatherReviewId: approval.id, orderType: 'TAKER', executionSide: 'NO', executionAssetId: signal.execution_asset_id,
      yesBid: quotes.yes.bid, yesAsk: quotes.yes.ask,
      executionBid: quotes.no.bid, executionAsk: ask, spread: quotes.no.spread,
      limitPrice: ask, requestedNotionalUsd, requestedShares,
    })
    if (!order) return
    this.captureFactorSnapshot(signal, 'no_taker_submission_requested', `已有${cancelledGtdCount}次零成交撤单，NO spread≤${(this.takerMaxSpread * 100).toFixed(0)}¢，提交${requestedShares.toFixed(2)} shares可成交限价单`, {
      quote: quotes.yes, noQuote: quotes.no, limitPrice: ask, actionKey: `order:${order.id}:taker-requested`, order,
    })
    if (weatherPositionFuseRepository.isEventFused(signal.event_slug)) {
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: 'abnormal_weather_event_fused_before_submission' })
      return this.closeSignal(signal, 'abnormal_weather_event_fused', 'invalidated')
    }
    if (weatherPositionFuseRepository.isAssetConditionFused(signal.event_slug, signal.execution_asset_id)) {
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: 'signal_condition_asset_fused_before_submission' })
      return this.closeSignal(signal, 'signal_condition_asset_fused', 'invalidated')
    }
    if (manualTradingControlRepository.isAssetManaged(signal.execution_asset_id)) {
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: 'manual_trading_control_before_submission' })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'armed', invalidReason: null })
      return
    }
    try {
      const response = await placePolymarketGtdOrder({
        tokenId: signal.execution_asset_id, price: ask, size: requestedShares,
        expiration: Math.floor(Date.parse(signal.expires_at) / 1_000), postOnly: false,
      })
      const exchangeOrderId = extractOrderId(response)
      const submitted = exchangeState(response, requestedShares)
      const filled = submitted.filledShares ?? 0
      if (!exchangeOrderId) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', filledShares: filled, averageFillPrice: submitted.price, response, error: 'unknown_submission_outcome: aggressive NO response missing order id' })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'no_taker_submission_missing_order_id' })
        this.notify(signal, 'NO 扫单状态未确认', `${this.signalSummary(signal)}\n交易所响应缺少订单号，已停止自动操作。`)
        return
      }
      const fullyFilled = filled >= requestedShares - EPSILON
      if (fullyFilled) {
        const finalFilled = filled > EPSILON ? filled : requestedShares
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', exchangeOrderId, filledShares: finalFilled, averageFillPrice: submitted.price ?? ask, response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.captureFactorSnapshot(signal, 'no_taker_filled', `NO ${requestedShares.toFixed(2)} shares扫单已成交`, {
          quote: quotes.yes, noQuote: quotes.no, limitPrice: ask, actionKey: `order:${order.id}:taker-filled`,
          order: { ...order, status: 'filled', filled_shares: finalFilled },
        })
        this.notify(signal, 'NO 扫单已成交', `${this.signalSummary(signal)}\nBUY NO：${finalFilled.toFixed(2)} shares @ ${price(submitted.price ?? ask)}，触发前已撤单${cancelledGtdCount}次。`)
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
      }
    } catch (error) {
      const message = errorMessage(error)
      if (isDefinitiveOrderRejection(error)) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: message })
        const delay = this.retryableSubmissionDelay(signal.id)
        modelAgreementTraderRepository.updateSignal(signal.id, {
          status: 'armed', invalidReason: null,
          monitorNotificationReason: `交易所明确拒绝且未创建扫单；${Math.ceil(delay / 1_000)} 秒后自动重试`,
        })
        this.captureFactorSnapshot(signal, 'no_taker_rejected_retrying', `交易所明确拒绝且未创建扫单；${Math.ceil(delay / 1_000)} 秒后自动重试`, {
          quote: quotes.yes, noQuote: quotes.no, limitPrice: ask, actionKey: `order:${order.id}:taker-rejected`, order,
        })
        return
      }
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: `unknown_submission_outcome: ${message}` })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'no_taker_submission_failed' })
      this.captureFactorSnapshot(signal, 'no_taker_submission_failed', message, {
        quote: quotes.yes, noQuote: quotes.no, limitPrice: ask, actionKey: `order:${order.id}:taker-failed`, order,
      })
      this.notify(signal, 'NO 扫单失败', `${this.signalSummary(signal)}\n${message}`)
    }
  }

  private async submitGtd(signal: ModelAgreementSignalRow, quotes: MarketQuotes) {
    if (manualTradingControlRepository.isAssetManaged(signal.execution_asset_id)) return
    if (!weatherEntryReview.approval(signal)) return
    if (quotes.no.bid == null) return
    if (weatherPositionFuseRepository.isEventFused(signal.event_slug)) {
      return this.closeSignal(signal, 'abnormal_weather_event_fused', 'invalidated')
    }
    if (weatherPositionFuseRepository.isAssetConditionFused(signal.event_slug, signal.execution_asset_id)) {
      return this.closeSignal(signal, 'signal_condition_asset_fused', 'invalidated')
    }
    if (!await this.weatherGuardAllowsSubmission(signal)) return
    const quotesReadAt = Date.now()
    quotes = await this.freshBookQuotes(signal)
    if (quotes.no.bid == null) return
    const limitPrice = this.postOnlyLimit(quotes.no.bid, quotes.no.ask)
    if (!this.eligibleNoLimit(limitPrice)) return
    const desiredShares = noOrderShares(limitPrice, this.gtdShares, this.minNotionalUsd)
    const shares = await this.positionLimitedBuyShares(signal, desiredShares, limitPrice)
    if (shares == null) return
    const approval = this.entryApprovalForSubmission(signal, quotesReadAt)
    if (!approval) return
    const requestedNotionalUsd = cents(limitPrice * shares)
    if (Date.parse(signal.expires_at) <= Date.now() + 190_000) return this.closeSignal(signal, 'market_day_expired', 'expired')
    const order = modelAgreementTraderRepository.claimOrder({
      signalId: signal.id, weatherReviewId: approval.id, orderType: 'GTD', executionSide: 'NO', executionAssetId: signal.execution_asset_id,
      yesBid: quotes.yes.bid, yesAsk: quotes.yes.ask,
      executionBid: quotes.no.bid, executionAsk: quotes.no.ask, spread: quotes.no.spread,
      limitPrice, requestedNotionalUsd, requestedShares: shares,
    })
    if (!order) return
    this.captureFactorSnapshot(signal, 'gtd_submission_requested', '已请求提交 post-only GTD', {
      quote: quotes.yes, noQuote: quotes.no, limitPrice, actionKey: `order:${order.id}:requested`, order,
    })
    if (weatherPositionFuseRepository.isEventFused(signal.event_slug)) {
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: 'abnormal_weather_event_fused_before_submission' })
      return this.closeSignal(signal, 'abnormal_weather_event_fused', 'invalidated')
    }
    if (weatherPositionFuseRepository.isAssetConditionFused(signal.event_slug, signal.execution_asset_id)) {
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: 'signal_condition_asset_fused_before_submission' })
      return this.closeSignal(signal, 'signal_condition_asset_fused', 'invalidated')
    }
    if (manualTradingControlRepository.isAssetManaged(signal.execution_asset_id)) {
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: 'manual_trading_control_before_submission' })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'armed', invalidReason: null })
      return
    }
    try {
      const response = await placePolymarketGtdOrder({
        tokenId: signal.execution_asset_id, price: limitPrice, size: shares,
        expiration: Math.floor(Date.parse(signal.expires_at) / 1_000), postOnly: true,
      })
      const exchangeOrderId = extractOrderId(response)
      const submitted = exchangeState(response, shares)
      const filled = submitted.filledShares ?? 0
      if (!exchangeOrderId) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', filledShares: filled, averageFillPrice: submitted.price, response, error: 'unknown_submission_outcome: exchange response missing order id' })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'gtd_submission_missing_order_id' })
        this.captureFactorSnapshot(signal, 'gtd_submission_unconfirmed', '交易所响应缺少订单号', {
          quote: quotes.yes, noQuote: quotes.no, limitPrice, actionKey: `order:${order.id}:unconfirmed`, order,
        })
        this.notify(signal, 'GTD 下单状态未确认', `${this.signalSummary(signal)}\n交易所响应缺少订单号，已停止自动重试。`)
        return
      }
      const status = filled >= shares - EPSILON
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
      if (status === 'filled') {
        this.notify(signal, 'NO GTD 已全部成交', `${this.signalSummary(signal)}\nBUY NO：限价 ${price(limitPrice)} · ${shares.toFixed(2)} shares · $${requestedNotionalUsd.toFixed(2)}\nNO bid/ask：${price(quotes.no.bid)} / ${price(quotes.no.ask)}`)
      }
      console.log(`[MODEL-AGREEMENT] NO GTD live station=${signal.station_icao} bucket=${signal.bucket_label} limit=${limitPrice.toFixed(2)} shares=${shares.toFixed(2)}`)
    } catch (error) {
      const message = errorMessage(error)
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: isDefinitiveOrderRejection(error) ? message : `unknown_submission_outcome: ${message}` })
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
      this.notify(signal, 'GTD 下单失败', `${this.signalSummary(signal)}\n${message}`)
    }
  }

  private async refreshGtdOrder(signal: ModelAgreementSignalRow, order: ModelAgreementOrderRow) {
    if (!order.exchange_order_id || !order.requested_shares) return
    const now = Date.now()
    if (now - (this.lastOrderRefreshAt.get(order.id) ?? 0) < ORDER_STATUS_REFRESH_MS) return
    this.lastOrderRefreshAt.set(order.id, now)
    try {
      const response = await reconcilePolymarketOrder({
        orderId: order.exchange_order_id,
        tokenId: order.execution_asset_id,
        requestedShares: order.requested_shares ?? this.gtdShares,
      })
      const state = reconciliationState(response, order.requested_shares)
      const filled = Math.max(order.filled_shares, state.filledShares ?? 0)
      if (filled >= order.requested_shares - EPSILON) {
        const finalFilled = filled
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', filledShares: finalFilled, averageFillPrice: state.price, response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.captureFactorSnapshot(signal, 'gtd_filled', '交易所确认 GTD 已成交', { actionKey: `order:${order.id}:filled`, order })
        this.notify(signal, 'GTD 已成交', `${this.signalSummary(signal)}\n成交 ${price(finalFilled)} shares · 均价 ${price(state.price ?? order.limit_price)}`)
      } else if (state.terminal && filled > EPSILON) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', filledShares: filled, averageFillPrice: state.price, response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.captureFactorSnapshot(signal, 'gtd_partially_filled_cancelled', '订单已不在挂单簿，成交记录确认已有成交', { actionKey: `order:${order.id}:closed-with-fills`, order })
        this.notify(signal, 'GTD 已部分成交', `${this.signalSummary(signal)}\n已成交 ${price(filled)} shares；为避免加仓，信号不再重开。`)
      } else if (state.terminal) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', filledShares: 0, response, error: 'order absent from open orders without matching trades' })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'gtd_not_open_without_matching_trades' })
        this.captureFactorSnapshot(signal, 'gtd_cancel_unconfirmed', '订单已不在挂单列表，但没有可关联成交；已暂停新下单并等待自动复核', { actionKey: `order:${order.id}:not-open-unconfirmed`, order })
        this.notify(signal, 'GTD 订单终态未确认', `${this.signalSummary(signal)}\n订单不再挂单且暂未关联到成交；已暂停新下单，系统将自动复核挂单、成交和持仓。`)
      } else if (state.isOpen && filled > order.filled_shares) {
        modelAgreementTraderRepository.updateOrder(order.id, { filledShares: filled, averageFillPrice: state.price, response })
        if (order.filled_shares <= EPSILON) {
          this.notify(signal, 'GTD 已部分成交', `${this.signalSummary(signal)}\n当前已成交 ${price(filled)} shares，剩余订单仍在挂单。`)
        }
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
      const response = await reconcilePolymarketOrder({
        orderId: order.exchange_order_id,
        tokenId: order.execution_asset_id,
        requestedShares: order.requested_shares ?? this.takerShares,
      })
      const state = reconciliationState(response, order.requested_shares ?? 0)
      if (state.filledShares && state.filledShares > EPSILON) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', filledShares: state.filledShares, averageFillPrice: state.price, response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.notify(signal, 'FAK 已成交', `${this.signalSummary(signal)}\n订单已由交易所确认成交。`)
      } else if (state.terminal) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'cancelled', response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'fak_cancelled_without_fill' })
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
      this.notify(signal, 'GTD 撤单状态未确认', `${this.signalSummary(signal)}\n订单缺少交易所编号，已停止自动操作。`)
      return 'unconfirmed'
    }
    try {
      const response = await cancelPolymarketOrder({ orderId: order.exchange_order_id })
      const cancellationAcknowledged = cancellationWasAcknowledged(response, order.exchange_order_id)
      const finalResponse = await reconcilePolymarketOrder({
        orderId: order.exchange_order_id,
        tokenId: order.execution_asset_id,
        attempts: 5,
        requestedShares: order.requested_shares ?? this.gtdShares,
      })
      const state = reconciliationState(finalResponse, order.requested_shares ?? this.gtdShares)
      const filled = Math.max(order.filled_shares, state.filledShares ?? 0)
      if (!cancellationAcknowledged && (state.isOpen || !state.terminal)) {
        modelAgreementTraderRepository.updateOrder(order.id, { error: `${reason}: cancellation acknowledgement missing`, cancelRequestedAt: new Date().toISOString(), response: { cancel: response, final: finalResponse } })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: `${reason}: cancellation_acknowledgement_missing` })
        this.captureFactorSnapshot(signal, 'gtd_cancel_unconfirmed', `${reason}: 撤单响应未确认该订单`, { actionKey: `order:${order.id}:cancel-ack-missing`, order })
        this.notify(signal, 'GTD 撤单状态未确认', `${this.signalSummary(signal)}\n交易所撤单响应未确认该订单；已暂停新下单，系统将自动复核挂单、成交和持仓。`)
        return 'unconfirmed'
      }
      if (state.isOpen || !state.terminal) {
        modelAgreementTraderRepository.updateOrder(order.id, { error: `${reason}: cancellation state not confirmed`, cancelRequestedAt: new Date().toISOString(), response: { cancel: response, final: finalResponse } })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: `${reason}: cancellation_state_unconfirmed` })
        this.captureFactorSnapshot(signal, 'gtd_cancel_unconfirmed', `${reason}: 交易所未确认撤单终态`, { actionKey: `order:${order.id}:cancel-unconfirmed`, order })
        this.notify(signal, 'GTD 撤单状态未确认', `${this.signalSummary(signal)}\n交易所未返回终态；已暂停新下单，系统将自动复核挂单、成交和持仓。`)
        return 'unconfirmed'
      }
      if (filled > EPSILON) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', filledShares: filled, averageFillPrice: state.price, cancelRequestedAt: new Date().toISOString(), response: { cancel: response, final: finalResponse }, error: reason })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.captureFactorSnapshot(signal, 'gtd_filled', `撤单前已有 ${price(filled)} shares 成交`, { actionKey: `order:${order.id}:cancel-filled`, order })
        this.notify(signal, 'GTD 已部分成交', `${this.signalSummary(signal)}\n撤单前已成交 ${price(filled)} shares；为避免加仓，信号不再重开。`)
        return 'filled_or_partial'
      }
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'cancelled', filledShares: 0, averageFillPrice: state.price, cancelRequestedAt: new Date().toISOString(), response: { cancel: response, final: finalResponse }, error: reason })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'armed' })
      this.captureFactorSnapshot(signal, 'gtd_cancelled', `GTD 已撤单：${reason}`, { actionKey: `order:${order.id}:cancelled:${reason}`, order })
      return 'cancelled_zero'
    } catch (error) {
      modelAgreementTraderRepository.updateOrder(order.id, { error: `${reason}: ${errorMessage(error)}` })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: `${reason}: gtd_cancel_failed` })
      this.captureFactorSnapshot(signal, 'gtd_cancel_failed', `${reason}: ${errorMessage(error)}`, { actionKey: `order:${order.id}:cancel-failed`, order })
      this.notify(signal, 'GTD 撤单失败', `${this.signalSummary(signal)}\n已暂停新下单，系统将自动复核挂单、成交和持仓；只有无法核实时才需要人工处理。`)
      return 'unconfirmed'
    }
  }

  private async closeSignal(signal: ModelAgreementSignalRow, reason: string, status: 'armed' | 'invalidated' | 'expired') {
    // A book can change many times while a scientific investigation runs.
    // Keep an airport/day/threshold result alive through quote-only failures;
    // rearming the same signal may reuse it, but every order still rereads the
    // live book and all risk gates immediately before submission.
    if (!['target_yes_bid_gap_below_10c', 'no_execution_price_outside_signal_range'].includes(reason)) {
      weatherEntryReviewRepository.revoke(signal.id, reason)
    }
    if (signal.status === 'fak_submitted') {
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: `${reason}: fak_confirmation_pending` })
      this.notify(signal, 'FAK 订单状态待确认', `${this.signalSummary(signal)}\n信号已停止，避免在原订单未确认前重复下单。`)
      return
    }
    const activeOrders = modelAgreementTraderRepository.listActiveOrdersForSignal(signal.id)
    const unconfirmed = activeOrders.find((order) => order.status !== 'live' || !order.exchange_order_id)
    if (unconfirmed) {
      modelAgreementTraderRepository.updateSignal(signal.id, {
        status: 'failed', invalidReason: `${reason}: active_order_without_confirmed_exchange_id`,
      })
      this.captureFactorSnapshot(signal, 'signal_close_needs_manual_review', `${reason}: 活动订单 #${unconfirmed.id} 尚无可确认的交易所订单号`, {
        actionKey: `close-unconfirmed-order:${unconfirmed.id}`, order: unconfirmed,
      })
      this.notify(signal, '撤单需要人工确认', `${this.signalSummary(signal)}\n本地订单 #${unconfirmed.id} 尚无可确认的交易所订单号，未继续自动撤单或重下。`)
      return
    }
    // Do not assume that only the latest local row can be live. Interface
    // timeouts or an earlier process restart may leave more than one exchange
    // order associated with the same signal; cancel every unique orderId.
    const seenExchangeOrderIds = new Set<string>()
    for (const order of activeOrders) {
      if (!order.exchange_order_id || seenExchangeOrderIds.has(order.exchange_order_id)) continue
      seenExchangeOrderIds.add(order.exchange_order_id)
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
              ? '信号到期且没有发生真实成交'
              : status === 'armed'
                ? `当前市场条件不可交易，保留天气审核并等待重评估：${reason}`
                : `信号失效且没有发生真实成交：${reason}`,
          }),
    })
    this.captureFactorSnapshot(signal, `signal_${status}`, reason, {
      actionKey: `close:${status}:${signal.wu_snapshot_id ?? 'no-wu'}:${signal.taf_snapshot_id ?? 'no-taf'}:${reason}`,
    })
  }
}
