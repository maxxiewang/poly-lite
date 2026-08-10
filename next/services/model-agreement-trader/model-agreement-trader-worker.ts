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

type ModelPredictions = { fusion: number; metar: number; target: number }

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
    if (fusion == null || metar == null || Math.abs(fusion - metar) > EPSILON) return null
    if (Math.abs(fusion - Math.round(fusion)) > EPSILON) return null
    return { fusion, metar, target: Math.round(fusion) }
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

export class ModelAgreementTraderWorker {
  private readonly intervalMs = Math.max(500, numberEnv('MODEL_AGREEMENT_TRADER_POLL_INTERVAL_MS', DEFAULT_POLL_INTERVAL_MS))
  private readonly minYesBid = numberEnv('MODEL_AGREEMENT_TRADER_MIN_YES_BID', DEFAULT_MIN_YES_BID)
  private readonly maxYesPrice = numberEnv('MODEL_AGREEMENT_TRADER_MAX_YES_PRICE', DEFAULT_MAX_YES_PRICE)
  private readonly maxSpread = numberEnv('MODEL_AGREEMENT_TRADER_MAX_SPREAD', DEFAULT_MAX_SPREAD)
  private readonly fakNotionalUsd = numberEnv('MODEL_AGREEMENT_TRADER_FAK_NOTIONAL_USD', DEFAULT_FAK_NOTIONAL_USD)
  private readonly gtdShares = numberEnv('MODEL_AGREEMENT_TRADER_GTD_SHARES', DEFAULT_GTD_SHARES)
  private readonly repriceStep = numberEnv('MODEL_AGREEMENT_TRADER_REPRICE_STEP', DEFAULT_REPRICE_STEP)
  private readonly blockedStations = stationSetEnv('MODEL_AGREEMENT_TRADER_BLOCKED_STATIONS')
  private readonly feed = new MetarMarketFeed((error) => { if (error) console.warn(`[MODEL-AGREEMENT] market feed: ${error}`) })
  private readonly lastOrderRefreshAt = new Map<number, number>()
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
        const row = weatherModelInferenceRepository.getLatestSuccessfulForDate(station, localDate(new Date(), city.timezone))
        if (!row) continue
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
    const key = `${station}:${row.local_date}:${predictions.target}`
    const existing = modelAgreementTraderRepository.getSignalByKey(key)
    const signal = modelAgreementTraderRepository.createSignal({
      signal_key: key, station_icao: station, city_id: city.id, city_name: city.nameEn, local_date: row.local_date,
      inference_id: row.id, fusion_prediction_c: predictions.fusion, metar_prediction_c: predictions.metar,
      target_temperature_c: predictions.target, event_slug: line.eventSlug, event_title: line.eventTitle,
      bucket_label: line.label, yes_asset_id: line.yesAssetId,
      expires_at: signalExpiry(localDateEndUtc(row.local_date, city.timezone), line.marketEndAt),
    })
    if (signal && !existing) {
      this.notify('模型一致信号已监控', `${this.signalSummary(signal)}\n等待 YES bid 进入 0.60–0.95 区间。`)
    }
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
    const bid = quote.bestBid
    const ask = quote.bestAsk
    const spread = bid != null && ask != null ? ask - bid : null
    return { bid, ask, spread }
  }

  private eligibleBid(bid: number | null) {
    return bid != null && Number.isFinite(bid) && bid >= this.minYesBid && bid < this.maxYesPrice
  }

  private async evaluateSignal(signal: ModelAgreementSignalRow) {
    if (Date.now() >= Date.parse(signal.expires_at)) return this.closeSignal(signal, 'market_day_expired', 'expired')
    const { bid, ask, spread } = this.quote(signal)
    modelAgreementTraderRepository.updateSignal(signal.id, { yesBid: bid, yesAsk: ask })
    const latestOrder = modelAgreementTraderRepository.getLatestOrder(signal.id)

    if (signal.status === 'gtd_live' && latestOrder) {
      await this.refreshGtdOrder(signal, latestOrder)
      const refreshed = modelAgreementTraderRepository.getLatestOrder(signal.id) ?? latestOrder
      if (refreshed.status === 'live') {
        if (bid != null && bid >= this.maxYesPrice) return this.closeSignal(signal, 'yes_bid_reached_max_price', 'armed')
        const desiredLimit = this.eligibleBid(bid) ? cents(bid! + this.repriceStep) : null
        if (refreshed.filled_shares <= EPSILON && desiredLimit != null && desiredLimit < this.maxYesPrice && refreshed.limit_price != null && desiredLimit >= refreshed.limit_price + this.repriceStep - EPSILON) {
          if (await this.cancelGtd(signal, refreshed, 'bid_moved_up_reprice')) return this.submitGtd(signal, bid!, ask, spread)
        }
        return
      }
    }

    if (!this.eligibleBid(bid) || ask == null || spread == null || !Number.isFinite(ask) || !Number.isFinite(spread) || spread < 0) return
    // Deliberately independent from WEATHER_SHADOW_REAL_ORDER_ENABLED: enabling
    // this model strategy must not silently reactivate legacy shadow strategies.
    if (!boolEnv('MODEL_AGREEMENT_TRADER_REAL_ORDER_ENABLED')) return
    if (spread < this.maxSpread && ask < this.maxYesPrice) return this.submitFak(signal, bid!, ask, spread)
    const limitPrice = cents(bid! + this.repriceStep)
    if (limitPrice < this.maxYesPrice) return this.submitGtd(signal, bid!, ask, spread)
  }

  private async submitFak(signal: ModelAgreementSignalRow, bid: number, ask: number, spread: number) {
    const order = modelAgreementTraderRepository.createOrder({ signalId: signal.id, orderType: 'FAK', yesBid: bid, yesAsk: ask, spread, requestedNotionalUsd: this.fakNotionalUsd })
    try {
      const response = await placePolymarketFakOrder({ tokenId: signal.yes_asset_id, amount: this.fakNotionalUsd, maxSpend: this.fakNotionalUsd })
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'submitted', response })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
      this.notify('FAK 下单已提交', `${this.signalSummary(signal)}\nYES bid/ask：${price(bid)} / ${price(ask)} · 价差 ${(spread * 100).toFixed(0)}¢\nFAK BUY YES：$${this.fakNotionalUsd}`)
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
    try {
      const response = await placePolymarketGtdOrder({
        tokenId: signal.yes_asset_id, price: limitPrice, size: this.gtdShares,
        expiration: Math.floor(Date.parse(signal.expires_at) / 1_000),
      })
      const exchangeOrderId = extractOrderId(response)
      const submitted = exchangeState(response, this.gtdShares)
      const filled = submitted.filledShares ?? 0
      const status = filled >= this.gtdShares - EPSILON || submitted.status?.includes('filled') || submitted.status?.includes('matched')
        ? 'filled'
        : 'live'
      modelAgreementTraderRepository.updateOrder(order.id, { status, exchangeOrderId, filledShares: filled, averageFillPrice: submitted.price, response })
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
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'filled', filledShares: filled || order.requested_shares, averageFillPrice: state.price, response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'executed', executedAt: new Date().toISOString() })
        this.notify('GTD 已成交', `${this.signalSummary(signal)}\n成交 ${price(filled || order.requested_shares)} shares · 均价 ${price(state.price ?? order.limit_price)}`)
      } else if (state.status?.includes('cancel')) {
        modelAgreementTraderRepository.updateOrder(order.id, { status: 'cancelled', filledShares: filled, averageFillPrice: state.price, response })
        modelAgreementTraderRepository.updateSignal(signal.id, { status: 'armed' })
      } else if (filled > order.filled_shares) {
        modelAgreementTraderRepository.updateOrder(order.id, { filledShares: filled, averageFillPrice: state.price, response })
      }
    } catch (error) {
      console.warn(`[MODEL-AGREEMENT] GTD status refresh failed signal=${signal.id}: ${errorMessage(error)}`)
    }
  }

  private async cancelGtd(signal: ModelAgreementSignalRow, order: ModelAgreementOrderRow, reason: string) {
    if (!order.exchange_order_id) {
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'cancelled', error: reason })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'armed' })
      return true
    }
    try {
      const response = await cancelPolymarketOrder({ orderId: order.exchange_order_id })
      modelAgreementTraderRepository.updateOrder(order.id, { status: 'cancelled', cancelRequestedAt: new Date().toISOString(), response, error: reason })
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'armed' })
      if (reason !== 'bid_moved_up_reprice') this.notify('GTD 已撤单', `${this.signalSummary(signal)}\n原因：${reason}`)
      return true
    } catch (error) {
      modelAgreementTraderRepository.updateOrder(order.id, { error: `${reason}: ${errorMessage(error)}` })
      return false
    }
  }

  private async closeSignal(signal: ModelAgreementSignalRow, reason: string, status: 'armed' | 'invalidated' | 'expired') {
    const order = modelAgreementTraderRepository.getLatestOrder(signal.id)
    if (signal.status === 'gtd_live' && order?.status === 'live' && !(await this.cancelGtd(signal, order, reason))) {
      modelAgreementTraderRepository.updateSignal(signal.id, { status: 'failed', invalidReason: `${reason}: gtd_cancel_failed` })
      this.notify('GTD 撤单失败', `${this.signalSummary(signal)}\n原因：${reason}`)
      return
    }
    modelAgreementTraderRepository.updateSignal(signal.id, { status, invalidReason: status === 'armed' ? null : reason })
    if (status === 'invalidated') this.notify('模型一致信号失效', `${this.signalSummary(signal)}\n原因：${reason}`)
    if (status === 'expired') this.notify('模型一致信号到期', `${this.signalSummary(signal)}\n当日市场已结束。`)
  }
}
