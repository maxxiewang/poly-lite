import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import {
  modelAgreementTraderRepository,
  type ModelAgreementOrderRow,
  type ModelAgreementSignalRow,
} from '@/database/repositories/model-agreement-trader-repository'
import { weatherModelInferenceRepository, type WeatherModelInferenceRow } from '@/database/repositories/weather-model-inference-repository'
import { cancelPolymarketOrder, fetchPolymarketOrder, placePolymarketFakOrder, placePolymarketGtdOrder } from '@/services/polymarket/fak-order-client'
import { MetarMarketFeed } from '@/services/metar-trader/metar-market-feed'
import { parseTemperatureBucket } from '@/services/metar-trader/metar-temperature-state'
import { sendBarkNotification } from '@/services/notifications/bark-notifier'

const EPSILON = 1e-9
const DEFAULT_POLL_INTERVAL_MS = 1_000
const DEFAULT_MIN_YES_BID = 0.60
const DEFAULT_MAX_YES_PRICE = 0.95
const DEFAULT_MAX_SPREAD = 0.10
const DEFAULT_FAK_NOTIONAL_USD = 3
const DEFAULT_GTD_SHARES = 5
const DEFAULT_REPRICE_STEP = 0.02
const ORDER_STATUS_REFRESH_MS = 5_000
const DEFAULT_MAX_INFERENCE_AGE_MS = 10 * 60_000
const DEFAULT_MAX_QUOTE_AGE_MS = 10_000
const DEFAULT_NOTIFICATION_DEDUP_MS = 60_000
const DEFAULT_OPEN_START_LOCAL_HOUR = 9
const DEFAULT_OPEN_END_LOCAL_HOUR = 19

type ModelPredictions = { fusion: number; metar: number; display: string; target: number }
type CancelResult = 'cancelled_zero' | 'filled_or_partial' | 'unconfirmed'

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

function modelPredictions(row: WeatherModelInferenceRow): ModelPredictions | null {
  if (row.status !== 'succeeded') return null
  try {
    const response = JSON.parse(row.response_json || '{}') as Record<string, unknown>
    const fusion = numberFromResponse(response, 'fusionPredictionC')
    const metar = numberFromResponse(response, 'metarPredictionC')
    if (fusion == null || metar == null) return null
    // Keep the trigger definition exactly aligned with the UI: both values are
    // rendered with toFixed(1), so equal visible values are an agreement.
    const fusionDisplay = fusion.toFixed(1)
    if (fusionDisplay !== metar.toFixed(1)) return null
    return { fusion, metar, display: fusionDisplay, target: Number(fusionDisplay) }
  } catch {
    return null
  }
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

export class ModelAgreementTraderWorker {
  private readonly intervalMs = Math.max(500, numberEnv('MODEL_AGREEMENT_TRADER_POLL_INTERVAL_MS', DEFAULT_POLL_INTERVAL_MS))
  private readonly minYesBid = numberEnv('MODEL_AGREEMENT_TRADER_MIN_YES_BID', DEFAULT_MIN_YES_BID)
  private readonly maxYesPrice = numberEnv('MODEL_AGREEMENT_TRADER_MAX_YES_PRICE', DEFAULT_MAX_YES_PRICE)
  private readonly maxSpread = numberEnv('MODEL_AGREEMENT_TRADER_MAX_SPREAD', DEFAULT_MAX_SPREAD)
  private readonly fakNotionalUsd = numberEnv('MODEL_AGREEMENT_TRADER_FAK_NOTIONAL_USD', DEFAULT_FAK_NOTIONAL_USD)
  private readonly gtdShares = numberEnv('MODEL_AGREEMENT_TRADER_GTD_SHARES', DEFAULT_GTD_SHARES)
  private readonly repriceStep = numberEnv('MODEL_AGREEMENT_TRADER_REPRICE_STEP', DEFAULT_REPRICE_STEP)
  private readonly maxInferenceAgeMs = Math.max(1_000, numberEnv('MODEL_AGREEMENT_TRADER_MAX_INFERENCE_AGE_MS', DEFAULT_MAX_INFERENCE_AGE_MS))
  private readonly maxQuoteAgeMs = Math.max(1_000, numberEnv('MODEL_AGREEMENT_TRADER_MAX_QUOTE_AGE_MS', DEFAULT_MAX_QUOTE_AGE_MS))
  private readonly notificationDedupMs = Math.max(0, numberEnv('MODEL_AGREEMENT_TRADER_NOTIFICATION_DEDUP_MS', DEFAULT_NOTIFICATION_DEDUP_MS))
  private readonly openStartLocalHour = hourEnv('MODEL_AGREEMENT_TRADER_OPEN_START_LOCAL_HOUR', DEFAULT_OPEN_START_LOCAL_HOUR)
  private readonly openEndLocalHour = hourEnv('MODEL_AGREEMENT_TRADER_OPEN_END_LOCAL_HOUR', DEFAULT_OPEN_END_LOCAL_HOUR)
  private readonly blockedStations = stationSetEnv('MODEL_AGREEMENT_TRADER_BLOCKED_STATIONS')
  private readonly feed = new MetarMarketFeed((error) => { if (error) console.warn(`[MODEL-AGREEMENT] market feed: ${error}`) })
  private readonly lastOrderRefreshAt = new Map<number, number>()
  private readonly recentNotifications = new Map<string, number>()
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
    if (lastAt != null && now - lastAt < this.notificationDedupMs) return
    this.recentNotifications.set(key, now)
    for (const [previousKey, previousAt] of this.recentNotifications) {
      if (now - previousAt > this.notificationDedupMs * 2) this.recentNotifications.delete(previousKey)
    }
    void sendBarkNotification({ title, body, group: 'model-agreement-trader' })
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
      const latestByStation = new Map<string, { city: City; row: WeatherModelInferenceRow; predictions: ModelPredictions }>()
      for (const city of cities) {
        const station = city.airportCode?.trim().toUpperCase()
        if (!station || this.blockedStations.has(station)) continue
        const row = weatherModelInferenceRepository.getLatestForDate(station, localDate(new Date(), city.timezone))
        if (!row || row.status !== 'succeeded' || !isFreshTimestamp(row.updated_at, this.maxInferenceAgeMs)) continue
        const predictions = modelPredictions(row)
        if (predictions) latestByStation.set(station, { city, row, predictions })
      }

      await this.reconcileOpenSignals(latestByStation)
      for (const entry of Array.from(latestByStation.values())) await this.ensureAndEvaluate(entry.city, entry.row, entry.predictions)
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
      const value = targetValueForBucket(targetC, bucket.unit)
      return value >= bucket.lowerInclusive - EPSILON && value < bucket.upperExclusive - EPSILON
    }) ?? null
  }

  private async ensureAndEvaluate(city: City, row: WeatherModelInferenceRow, predictions: ModelPredictions) {
    const line = this.findLine(city, predictions.target)
    if (!line) return
    const station = city.airportCode!.trim().toUpperCase()
    // Keep integer keys compatible with signals created before display-level
    // precision was introduced, while fractional display values get their own
    // distinct daily signal.
    const key = `${station}:${row.local_date}:${predictions.target}`
    const input = {
      signal_key: key, station_icao: station, city_id: city.id, city_name: city.nameEn, local_date: row.local_date,
      inference_id: row.id, fusion_prediction_c: predictions.fusion, metar_prediction_c: predictions.metar,
      target_temperature_c: predictions.target, event_slug: line.eventSlug, event_title: line.eventTitle,
      bucket_label: line.label, yes_asset_id: line.yesAssetId,
      expires_at: signalExpiry(localDateEndUtc(row.local_date, city.timezone), line.marketEndAt),
    }
    const existing = modelAgreementTraderRepository.getSignalByKey(key)
    if (existing?.status === 'invalidated') {
      const rearmed = modelAgreementTraderRepository.rearmInvalidatedSignal(existing.id, input)
      if (rearmed) {
        await this.evaluateSignal(rearmed)
      }
      return
    }
    if (existing) {
      await this.evaluateSignal(existing)
      return
    }
    const signal = modelAgreementTraderRepository.createSignal(input)
    if (signal) await this.evaluateSignal(signal)
  }

  private async reconcileOpenSignals(latestByStation: Map<string, { city: City; row: WeatherModelInferenceRow; predictions: ModelPredictions }>) {
    for (const signal of modelAgreementTraderRepository.listOpenSignals()) {
      if (this.blockedStations.has(signal.station_icao)) {
        await this.closeSignal(signal, 'station_blacklisted', 'invalidated')
        continue
      }
      const latest = latestByStation.get(signal.station_icao)
      if (!latest || latest.row.local_date !== signal.local_date || latest.predictions.target !== signal.target_temperature_c) {
        await this.closeSignal(signal, 'newer_model_prediction_no_longer_agrees', 'invalidated')
        continue
      }
      if (Date.now() >= Date.parse(signal.expires_at)) {
        await this.closeSignal(signal, 'market_day_expired', 'expired')
        continue
      }
      await this.evaluateSignal(signal)
    }
  }

  private quote(signal: ModelAgreementSignalRow) {
    const quote = this.feed.getQuote(signal.yes_asset_id)
    if (!quote.connected || quote.updatedAt == null || Date.now() - quote.updatedAt > this.maxQuoteAgeMs) {
      return { bid: null, ask: null, spread: null }
    }
    const bid = quote.bestBid
    const ask = quote.bestAsk
    const spread = bid != null && ask != null ? ask - bid : null
    return { bid, ask, spread }
  }

  private eligibleBid(bid: number | null) {
    return bid != null && Number.isFinite(bid) && bid >= this.minYesBid && bid < this.maxYesPrice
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

  private async evaluateSignal(signal: ModelAgreementSignalRow) {
    if (Date.now() >= Date.parse(signal.expires_at)) return this.closeSignal(signal, 'market_day_expired', 'expired')
    // A terminal signal is immutable. In particular, never turn an already
    // submitted/executed order into a second order on the next poll.
    if (!['armed', 'submitting', 'fak_submitted', 'gtd_live'].includes(signal.status)) return
    const latestOrder = modelAgreementTraderRepository.getLatestOrder(signal.id)

    // A process can die between persisting the intent and receiving the
    // exchange response. Fail closed: a pending submission is never retried.
    if (signal.status === 'submitting' || latestOrder?.status === 'pending') {
      if (signal.status !== 'submitting') {
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'pending_order_submission_needs_manual_review' })
        this.notify('订单状态待人工确认', `${this.signalSummary(signal)}\n发现未确认的下单请求，已停止自动重试。`)
      }
      return
    }

    if (signal.status === 'fak_submitted') {
      if (latestOrder) await this.refreshFakOrder(signal, latestOrder)
      return
    }

    if (signal.status === 'gtd_live' && latestOrder) {
      await this.refreshGtdOrder(signal, latestOrder)
      const refreshed = modelAgreementTraderRepository.getLatestOrder(signal.id) ?? latestOrder
      if (refreshed.status === 'live') {
        const { bid, ask, spread } = this.quote(signal)
        modelAgreementTraderRepository.updateSignal(signal.id, { yesBid: bid, yesAsk: ask })
        if (bid != null && bid >= this.maxYesPrice) return this.closeSignal(signal, 'yes_bid_reached_max_price', 'armed')
        if (!this.canOpenNewPosition(signal)) return
        const desiredLimit = this.eligibleBid(bid) ? cents(bid! + this.repriceStep) : null
        if (refreshed.filled_shares <= EPSILON && desiredLimit != null && desiredLimit < this.maxYesPrice && refreshed.limit_price != null && desiredLimit >= refreshed.limit_price + this.repriceStep - EPSILON) {
          if ((await this.cancelGtd(signal, refreshed, 'bid_moved_up_reprice')) === 'cancelled_zero') return this.submitGtd(signal, bid!, ask, spread)
        }
        return
      }
    }

    const { bid, ask, spread } = this.quote(signal)
    modelAgreementTraderRepository.updateSignal(signal.id, { yesBid: bid, yesAsk: ask })
    if (!this.eligibleBid(bid) || ask == null || spread == null || !Number.isFinite(ask) || !Number.isFinite(spread) || spread < 0) return
    // Deliberately independent from WEATHER_SHADOW_REAL_ORDER_ENABLED: enabling
    // this model strategy must not silently reactivate legacy shadow strategies.
    if (!boolEnv('MODEL_AGREEMENT_TRADER_REAL_ORDER_ENABLED')) return
    if (!this.canOpenNewPosition(signal)) return
    if (spread < this.maxSpread && ask < this.maxYesPrice) return this.submitFak(signal, bid!, ask, spread)
    const limitPrice = cents(bid! + this.repriceStep)
    if (limitPrice < this.maxYesPrice) return this.submitGtd(signal, bid!, ask, spread)
  }

  private async submitFak(signal: ModelAgreementSignalRow, bid: number, ask: number, spread: number) {
    const order = modelAgreementTraderRepository.createOrder({ signalId: signal.id, orderType: 'FAK', yesBid: bid, yesAsk: ask, spread, requestedNotionalUsd: this.fakNotionalUsd })
    modelAgreementTraderRepository.updateSignal(signal.id, { status: 'submitting' })
    try {
      const response = await placePolymarketFakOrder({ tokenId: signal.yes_asset_id, amount: this.fakNotionalUsd, maxSpend: this.fakNotionalUsd })
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'submitted', exchangeOrderId: extractOrderId(response), response })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'fak_submitted' })
      this.notify('FAK 下单已提交（待确认）', `${this.signalSummary(signal)}\nYES bid/ask：${price(bid)} / ${price(ask)} · 价差 ${(spread * 100).toFixed(0)}¢\nFAK BUY YES：$${this.fakNotionalUsd}`)
      console.log(`[MODEL-AGREEMENT] FAK submitted station=${signal.station_icao} bucket=${signal.bucket_label} bid=${bid.toFixed(2)} ask=${ask.toFixed(2)}`)
    } catch (error) {
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: errorMessage(error) })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'fak_submission_failed' })
      this.notify('FAK 下单失败', `${this.signalSummary(signal)}\n${errorMessage(error)}`)
    }
  }

  private async submitGtd(signal: ModelAgreementSignalRow, bid: number, ask: number | null, spread: number | null) {
    const limitPrice = cents(bid + this.repriceStep)
    if (limitPrice >= this.maxYesPrice) return
    if (Date.parse(signal.expires_at) <= Date.now() + 65_000) return this.closeSignal(signal, 'market_day_expired', 'expired')
    const order = modelAgreementTraderRepository.createOrder({
      signalId: signal.id, orderType: 'GTD', yesBid: bid, yesAsk: ask, spread,
      limitPrice, requestedShares: this.gtdShares,
    })
    modelAgreementTraderRepository.updateSignal(signal.id, { status: 'submitting' })
    try {
      const response = await placePolymarketGtdOrder({
        tokenId: signal.yes_asset_id, price: limitPrice, size: this.gtdShares,
        expiration: Math.floor(Date.parse(signal.expires_at) / 1_000),
      })
      const exchangeOrderId = extractOrderId(response)
      const submitted = exchangeState(response, this.gtdShares)
      const filled = submitted.filledShares ?? 0
      if (!exchangeOrderId) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', filledShares: filled, averageFillPrice: submitted.price, response, error: 'exchange response missing order id' })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'gtd_submission_missing_order_id' })
        this.notify('GTD 下单状态未确认', `${this.signalSummary(signal)}\n交易所响应缺少订单号，已停止自动重试。`)
        return
      }
      const status = filled >= this.gtdShares - EPSILON || submitted.status?.includes('filled') || submitted.status?.includes('matched')
        ? 'filled'
        : 'live'
      modelAgreementTraderRepository.updateOrder(order.id, { status, exchangeOrderId, filledShares: status === 'filled' && filled <= EPSILON ? this.gtdShares : filled, averageFillPrice: submitted.price, response })
      modelAgreementTraderRepository.updateSignal(signal.id, status === 'filled'
        ? { status: 'executed', executedAt: new Date().toISOString() }
        : { status: 'gtd_live' })
      this.notify(status === 'filled' ? 'GTD 已全部成交' : 'GTD 挂单已提交', `${this.signalSummary(signal)}\n限价 ${price(limitPrice)} · ${this.gtdShares} shares\nYES bid/ask：${price(bid)} / ${price(ask)}`)
      console.log(`[MODEL-AGREEMENT] GTD live station=${signal.station_icao} bucket=${signal.bucket_label} limit=${limitPrice.toFixed(2)} shares=${this.gtdShares}`)
    } catch (error) {
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'failed', error: errorMessage(error) })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: 'gtd_submission_failed' })
      this.notify('GTD 下单失败', `${this.signalSummary(signal)}\n${errorMessage(error)}`)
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
        this.notify('GTD 已成交', `${this.signalSummary(signal)}\n成交 ${price(finalFilled)} shares · 均价 ${price(state.price ?? order.limit_price)}`)
      } else if (state.status?.includes('cancel')) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'cancelled', filledShares: filled, averageFillPrice: state.price, response })
        if (filled > EPSILON) {
          modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
          this.notify('GTD 部分成交后已撤单', `${this.signalSummary(signal)}\n已成交 ${price(filled)} shares；为避免加仓，信号不再重开。`)
        } else {
          modelAgreementTraderRepository.updateSignal(signal.id, { status: 'armed' })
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
        this.notify('GTD 撤单状态未确认', `${this.signalSummary(signal)}\n交易所未返回终态，已停止自动操作。`)
        return 'unconfirmed'
      }
      if (filled > EPSILON || state.status?.includes('fill') || state.status?.includes('match')) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', filledShares: filled, averageFillPrice: state.price, cancelRequestedAt: new Date().toISOString(), response: { cancel: response, final: finalResponse }, error: reason })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.notify('GTD 撤单前已有成交', `${this.signalSummary(signal)}\n已成交 ${price(filled)} shares；为避免加仓，信号不再重开。`)
        return 'filled_or_partial'
      }
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'cancelled', filledShares: 0, averageFillPrice: state.price, cancelRequestedAt: new Date().toISOString(), response: { cancel: response, final: finalResponse }, error: reason })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'armed' })
      if (reason !== 'bid_moved_up_reprice') this.notify('GTD 已撤单', `${this.signalSummary(signal)}\n原因：${reason}`)
      return 'cancelled_zero'
    } catch (error) {
      modelAgreementTraderRepository.updateOrder(order.id, { error: `${reason}: ${errorMessage(error)}` })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: `${reason}: gtd_cancel_failed` })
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
    modelAgreementTraderRepository.updateSignal(signal.id, { status, invalidReason: status === 'armed' ? null : reason })
  }
}
