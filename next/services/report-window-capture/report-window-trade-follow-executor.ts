import { reportWindowCaptureRepository } from '@/database/repositories/report-window-capture-repository'
import { cancelPolymarketOrder, placePolymarketFakOrder, placePolymarketGtdOrder } from '@/services/polymarket/fak-order-client'

export type ReportWindowTradeFollowCandidate = {
  cityId: number
  cityName: string
  airportCode: string | null
  eventSlug: string
  bucketLabel: string
  noAssetId: string
  windowKey: string
  reportAt: string
  tradePrice: number
  tradeSize: number
  observedNoBid: number | null
  observedNoAsk: number | null
  attemptedAt: string
}

type TradeFollowConfig = {
  enabled: boolean
  realOrderEnabled: boolean
  minTradePrice: number
  minTradeNotional: number
  maxNoAsk: number
  notionalUsd: number
  maxSpendUsd: number
  restingShares: number
  restingCancelAfterMs: number
  restingExpirationBufferMs: number
  realOrderMaxAfterReportMs: number
}

function boolEnv(name: string, fallback = false) {
  const value = process.env[name]?.trim().toLowerCase()
  if (!value) return fallback
  return value === '1' || value === 'true' || value === 'yes' || value === 'on'
}

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isFinite(value) ? value : fallback
}

function config(): TradeFollowConfig {
  return {
    enabled: boolEnv('REPORT_WINDOW_TRADE_FOLLOW_ENABLED', true),
    realOrderEnabled: boolEnv('WEATHER_SHADOW_REAL_ORDER_ENABLED') && boolEnv('REPORT_WINDOW_TRADE_FOLLOW_REAL_ORDER_ENABLED'),
    minTradePrice: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_MIN_NO_TRADE_PRICE', 0.9),
    minTradeNotional: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_MIN_NO_TRADE_NOTIONAL_USD', 50),
    maxNoAsk: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_MAX_NO_ASK', 0.99),
    notionalUsd: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_ORDER_USD', 1),
    maxSpendUsd: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_MAX_SPEND_USD', 1.05),
    restingShares: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_RESTING_SHARES', 5),
    restingCancelAfterMs: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_RESTING_CANCEL_AFTER_MS', 60_000),
    restingExpirationBufferMs: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_RESTING_EXPIRATION_BUFFER_MS', 300_000),
    realOrderMaxAfterReportMs: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_REAL_ORDER_MAX_AFTER_REPORT_MS', 120_000),
  }
}

function validPrice(value: number | null): value is number {
  return value != null && Number.isFinite(value) && value > 0 && value <= 1
}

function centsPrice(value: number) {
  return Math.max(0.01, Math.min(0.99, Math.round(value * 100) / 100))
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.stack || error.message : String(error)
}

function extractOrderId(response: unknown): string | null {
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

export function isReportWindowTradeFollowCandidate(input: Pick<ReportWindowTradeFollowCandidate, 'tradePrice' | 'tradeSize'>) {
  const settings = config()
  return settings.enabled && input.tradePrice > settings.minTradePrice && input.tradePrice * input.tradeSize > settings.minTradeNotional
}

function scheduleGtdCancel(executionKey: string, orderId: string, submittedResponse: unknown, cancelAfterMs: number) {
  setTimeout(() => {
    void cancelPolymarketOrder({ orderId })
      .then((cancelResponse) => {
        reportWindowCaptureRepository.updateTradeFollowCancel(executionKey, {
          cancel_status: 'requested', reason: 'gtd_cancel_requested', response_json: JSON.stringify({ orderId, submitted: submittedResponse, cancel: cancelResponse }),
        })
      })
      .catch((error) => {
        reportWindowCaptureRepository.updateTradeFollowCancel(executionKey, {
          cancel_status: 'failed', reason: 'gtd_cancel_failed', cancel_error: errorMessage(error), response_json: JSON.stringify({ orderId, submitted: submittedResponse }),
        })
      })
  }, Math.max(1_000, cancelAfterMs))
}

export async function executeReportWindowTradeFollow(candidate: ReportWindowTradeFollowCandidate) {
  const settings = config()
  const tradeNotional = candidate.tradePrice * candidate.tradeSize
  if (!settings.enabled) return { status: 'disabled' as const }
  if (candidate.tradePrice <= settings.minTradePrice || tradeNotional <= settings.minTradeNotional) return { status: 'ineligible' as const }

  const noBid = validPrice(candidate.observedNoBid) ? candidate.observedNoBid : null
  const noAsk = validPrice(candidate.observedNoAsk) ? candidate.observedNoAsk : null
  const hasQuote = noBid != null && noAsk != null
  const useFak = noAsk != null && noAsk < settings.maxNoAsk
  const limitPrice = noBid != null && noAsk != null && noAsk >= settings.maxNoAsk ? centsPrice((noBid + noAsk) / 2) : null
  const useGtd = limitPrice != null
  const executionKey = `report-window-trade-follow:${candidate.noAssetId}:${candidate.windowKey}`
  const claimed = reportWindowCaptureRepository.claimTradeFollowOrder({
    execution_key: executionKey,
    city_id: candidate.cityId,
    city_name: candidate.cityName,
    airport_code: candidate.airportCode,
    event_slug: candidate.eventSlug,
    bucket_label: candidate.bucketLabel,
    no_asset_id: candidate.noAssetId,
    window_key: candidate.windowKey,
    trigger_trade_price: candidate.tradePrice,
    trigger_trade_size: candidate.tradeSize,
    trigger_trade_notional: tradeNotional,
    observed_no_ask: candidate.observedNoAsk,
    no_ask_cap: settings.maxNoAsk,
    notional_usd: useGtd && limitPrice != null ? settings.restingShares * limitPrice : settings.notionalUsd,
    max_spend_usd: useGtd && limitPrice != null ? settings.restingShares * limitPrice : settings.maxSpendUsd,
    order_type: useGtd ? 'GTD' : 'FAK',
    limit_price: limitPrice,
    share_size: useGtd ? settings.restingShares : null,
    expiration: null,
    cancel_after_ms: useGtd ? settings.restingCancelAfterMs : null,
    order_id: null,
    attempted_at: candidate.attemptedAt,
  })
  if (!claimed) return { status: 'duplicate' as const, executionKey }

  const reportAtMs = new Date(candidate.reportAt).getTime()
  if (!Number.isFinite(reportAtMs) || new Date(candidate.attemptedAt).getTime() > reportAtMs + settings.realOrderMaxAfterReportMs) {
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, {
      status: 'skipped', reason: 'trade_follow_after_real_order_window', observed_no_ask: candidate.observedNoAsk,
    })
    return { status: 'skipped' as const, executionKey, reason: 'trade_follow_after_real_order_window' }
  }

  if (!hasQuote) {
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, { status: 'skipped', reason: 'current_no_bid_or_ask_missing', observed_no_ask: candidate.observedNoAsk })
    return { status: 'skipped' as const, executionKey, reason: 'current_no_bid_or_ask_missing' }
  }
  if (!useFak && !useGtd) {
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, { status: 'skipped', reason: 'current_no_ask_invalid', observed_no_ask: candidate.observedNoAsk })
    return { status: 'skipped' as const, executionKey, reason: 'current_no_ask_invalid' }
  }
  if (!settings.realOrderEnabled) {
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, { status: 'skipped', reason: 'trade_follow_real_order_disabled', observed_no_ask: candidate.observedNoAsk })
    return { status: 'skipped' as const, executionKey, reason: 'trade_follow_real_order_disabled' }
  }

  if (useFak) {
    if (!Number.isFinite(settings.notionalUsd) || settings.notionalUsd <= 0 || !Number.isFinite(settings.maxSpendUsd) || settings.maxSpendUsd < settings.notionalUsd) {
      reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, { status: 'skipped', reason: 'trade_follow_fak_config_invalid', observed_no_ask: candidate.observedNoAsk })
      return { status: 'skipped' as const, executionKey, reason: 'trade_follow_fak_config_invalid' }
    }
    try {
      const response = await placePolymarketFakOrder({ tokenId: candidate.noAssetId, amount: settings.notionalUsd, maxSpend: settings.maxSpendUsd })
      reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, { status: 'submitted', reason: 'place_report_window_trade_follow_fak_ok', observed_no_ask: candidate.observedNoAsk, response_json: JSON.stringify(response) })
      return { status: 'submitted' as const, executionKey, response }
    } catch (error) {
      const message = errorMessage(error)
      reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, { status: 'failed', reason: 'place_report_window_trade_follow_fak_failed', observed_no_ask: candidate.observedNoAsk, error: message })
      return { status: 'failed' as const, executionKey, error: message }
    }
  }

  if (limitPrice == null || !Number.isFinite(settings.restingShares) || settings.restingShares < 5) {
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, { status: 'skipped', reason: 'trade_follow_gtd_config_invalid', observed_no_ask: candidate.observedNoAsk })
    return { status: 'skipped' as const, executionKey, reason: 'trade_follow_gtd_config_invalid' }
  }
  const expiration = Math.floor((Date.now() + Math.max(settings.restingExpirationBufferMs, 190_000)) / 1_000)
  try {
    const response = await placePolymarketGtdOrder({ tokenId: candidate.noAssetId, price: limitPrice, size: settings.restingShares, expiration })
    const orderId = extractOrderId(response)
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, {
      status: 'submitted', reason: 'place_report_window_trade_follow_gtd_ok', observed_no_ask: candidate.observedNoAsk,
      response_json: JSON.stringify({ orderId, price: limitPrice, size: settings.restingShares, expiration, cancelAfterMs: settings.restingCancelAfterMs, submitted: response }),
    })
    if (orderId) scheduleGtdCancel(executionKey, orderId, response, settings.restingCancelAfterMs)
    return { status: 'submitted' as const, executionKey, response }
  } catch (error) {
    const message = errorMessage(error)
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, { status: 'failed', reason: 'place_report_window_trade_follow_gtd_failed', observed_no_ask: candidate.observedNoAsk, error: message })
    return { status: 'failed' as const, executionKey, error: message }
  }
}
