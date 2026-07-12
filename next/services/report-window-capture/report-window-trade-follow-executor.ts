import { reportWindowCaptureRepository } from '@/database/repositories/report-window-capture-repository'
import { placePolymarketFakOrder } from '@/services/polymarket/fak-order-client'

export type ReportWindowTradeFollowCandidate = {
  cityId: number
  cityName: string
  airportCode: string | null
  eventSlug: string
  bucketLabel: string
  noAssetId: string
  windowKey: string
  tradePrice: number
  tradeSize: number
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
    // The strategy-specific switch and the existing portfolio-wide kill switch both
    // have to be deliberately enabled before a real FAK request can leave the process.
    realOrderEnabled: boolEnv('WEATHER_SHADOW_REAL_ORDER_ENABLED') && boolEnv('REPORT_WINDOW_TRADE_FOLLOW_REAL_ORDER_ENABLED'),
    minTradePrice: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_MIN_NO_TRADE_PRICE', 0.9),
    minTradeNotional: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_MIN_NO_TRADE_NOTIONAL_USD', 50),
    maxNoAsk: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_MAX_NO_ASK', 0.99),
    notionalUsd: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_ORDER_USD', 1),
    maxSpendUsd: numberEnv('REPORT_WINDOW_TRADE_FOLLOW_MAX_SPEND_USD', 1.05),
  }
}

function validAsk(value: number | null, cap: number) {
  return value != null && Number.isFinite(value) && value > 0 && value < cap
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.stack || error.message : String(error)
}

export function isReportWindowTradeFollowCandidate(input: Pick<ReportWindowTradeFollowCandidate, 'tradePrice' | 'tradeSize' | 'observedNoAsk'>) {
  const settings = config()
  return settings.enabled
    && input.tradePrice > settings.minTradePrice
    && input.tradePrice * input.tradeSize > settings.minTradeNotional
    && validAsk(input.observedNoAsk, settings.maxNoAsk)
}

export async function executeReportWindowTradeFollow(candidate: ReportWindowTradeFollowCandidate) {
  const settings = config()
  const tradeNotional = candidate.tradePrice * candidate.tradeSize
  if (!settings.enabled) return { status: 'disabled' as const }
  if (candidate.tradePrice <= settings.minTradePrice || tradeNotional <= settings.minTradeNotional) return { status: 'ineligible' as const }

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
    notional_usd: settings.notionalUsd,
    max_spend_usd: settings.maxSpendUsd,
    attempted_at: candidate.attemptedAt,
  })
  if (!claimed) return { status: 'duplicate' as const, executionKey }

  if (!validAsk(candidate.observedNoAsk, settings.maxNoAsk)) {
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, {
      status: 'skipped', reason: 'current_no_ask_missing_or_at_cap', observed_no_ask: candidate.observedNoAsk,
    })
    return { status: 'skipped' as const, executionKey, reason: 'current_no_ask_missing_or_at_cap' }
  }
  if (!Number.isFinite(settings.notionalUsd) || settings.notionalUsd <= 0 || !Number.isFinite(settings.maxSpendUsd) || settings.maxSpendUsd < settings.notionalUsd) {
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, {
      status: 'skipped', reason: 'trade_follow_order_config_invalid', observed_no_ask: candidate.observedNoAsk,
    })
    return { status: 'skipped' as const, executionKey, reason: 'trade_follow_order_config_invalid' }
  }
  if (!settings.realOrderEnabled) {
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, {
      status: 'skipped', reason: 'trade_follow_real_order_disabled', observed_no_ask: candidate.observedNoAsk,
    })
    return { status: 'skipped' as const, executionKey, reason: 'trade_follow_real_order_disabled' }
  }

  try {
    const response = await placePolymarketFakOrder({ tokenId: candidate.noAssetId, amount: settings.notionalUsd, maxSpend: settings.maxSpendUsd })
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, {
      status: 'submitted', reason: 'place_report_window_trade_follow_fak_ok', observed_no_ask: candidate.observedNoAsk, response_json: JSON.stringify(response),
    })
    return { status: 'submitted' as const, executionKey, response }
  } catch (error) {
    const message = errorMessage(error)
    reportWindowCaptureRepository.updateTradeFollowOrder(executionKey, {
      status: 'failed', reason: 'place_report_window_trade_follow_fak_failed', observed_no_ask: candidate.observedNoAsk, error: message,
    })
    return { status: 'failed' as const, executionKey, error: message }
  }
}
