import {
  modelFuseReverseYesRepository,
  type ModelFuseReverseYesOrderRow,
  type ModelFuseReverseYesSignalRow,
} from '@/database/repositories/model-fuse-reverse-yes-repository'
import { manualTradingControlRepository } from '@/database/repositories/manual-trading-control-repository'
import {
  cancelPolymarketOrder,
  placePolymarketGtdOrder,
  reconcilePolymarketOrder,
} from '@/services/polymarket/fak-order-client'
import { fetchClobBook } from './clob-book-client'
import {
  reverseYesEntryRestDurationMs,
  reverseYesExchangeOrderId,
  reverseYesExchangeState,
} from './model-fuse-reverse-yes-order-state'
import {
  buyPostOnlyPrice,
  reverseYesAskAllowed,
  reverseYesOrderShares,
} from './model-fuse-reverse-yes-strategy'

const EPSILON = 0.000_001
const ENTRY_GTD_ATTEMPTS = 3

type EntryExecutorDependencies = {
  fetchBook: typeof fetchClobBook
  placeGtd: typeof placePolymarketGtdOrder
  cancel: typeof cancelPolymarketOrder
  reconcile: typeof reconcilePolymarketOrder
}

type EntryExecutorConfig = {
  restScheduleMs: readonly number[]
  refreshIntervalMs: number
}

const defaultDependencies: EntryExecutorDependencies = {
  fetchBook: fetchClobBook,
  placeGtd: placePolymarketGtdOrder,
  cancel: cancelPolymarketOrder,
  reconcile: reconcilePolymarketOrder,
}

const defaultConfig: EntryExecutorConfig = {
  restScheduleMs: [60_000, 120_000, 360_000],
  refreshIntervalMs: 2_000,
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function isoAfter(ms: number) {
  return new Date(Date.now() + Math.max(0, ms)).toISOString()
}

function orderAgeMs(order: ModelFuseReverseYesOrderRow) {
  const created = Date.parse(order.created_at)
  return Number.isFinite(created) ? Math.max(0, Date.now() - created) : Number.POSITIVE_INFINITY
}

export class ModelFuseReverseYesEntryExecutor {
  constructor(
    private readonly dependencies: EntryExecutorDependencies = defaultDependencies,
    private readonly config: EntryExecutorConfig = defaultConfig,
  ) {}

  async process(signal: ModelFuseReverseYesSignalRow) {
    if (manualTradingControlRepository.isAssetManaged(signal.no_asset_id)) return 'ignored' as const
    if (signal.status === 'entry_live') return this.refreshLiveOrder(signal)
    if (signal.status !== 'armed' && signal.status !== 'blocked') return 'ignored' as const
    if (Date.parse(signal.market_expires_at) <= Date.now() + 5 * 60_000) {
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'expired', reason: 'market_expired_before_reverse_yes_entry', error: null, next_action_at: null,
      })
      return 'expired' as const
    }
    const book = await this.dependencies.fetchBook(signal.yes_asset_id)
    const bestBid = book.bids[0]?.price ?? null
    const bestAsk = book.asks[0]?.price ?? null
    if (!reverseYesAskAllowed(bestAsk, signal.entry_ask_cap)) {
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'blocked',
        reason: bestAsk == null ? 'reverse_yes_ask_missing' : 'reverse_yes_ask_at_or_above_cap',
        error: null,
        next_action_at: isoAfter(this.config.refreshIntervalMs),
      })
      return 'blocked' as const
    }
    if (signal.entry_attempts >= ENTRY_GTD_ATTEMPTS) {
      return this.submitFinalTaker(signal, bestBid, bestAsk!, book.minOrderSize)
    }
    const limitPrice = buyPostOnlyPrice(book)
    if (limitPrice == null || limitPrice >= signal.entry_ask_cap - EPSILON) {
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'blocked', reason: 'reverse_yes_post_only_price_invalid', error: null,
        next_action_at: isoAfter(this.config.refreshIntervalMs),
      })
      return 'blocked' as const
    }
    const shares = Math.max(
      book.minOrderSize,
      reverseYesOrderShares(limitPrice, signal.base_shares, signal.min_notional_usd),
    )
    return this.submitGtd(signal, bestBid, bestAsk!, limitPrice, shares)
  }

  private async submitGtd(
    signal: ModelFuseReverseYesSignalRow,
    bestBid: number | null,
    bestAsk: number,
    limitPrice: number,
    shares: number,
  ) {
    const attempt = signal.entry_attempts + 1
    const expirationAt = signal.market_expires_at
    const orderId = modelFuseReverseYesRepository.createOrder({
      signalId: signal.id,
      leg: 'entry_buy',
      stage: 'GTD',
      attempt,
      side: 'BUY',
      tokenId: signal.yes_asset_id,
      bestBid,
      bestAsk,
      limitPrice,
      requestedShares: shares,
      expirationAt,
    })
    modelFuseReverseYesRepository.updateSignal(signal.id, {
      status: 'entry_submitting', entry_attempts: attempt,
      reason: `reverse_yes_gtd_${attempt}_submitting`, error: null, next_action_at: null,
    })
    if (manualTradingControlRepository.isAssetManaged(signal.no_asset_id)) {
      modelFuseReverseYesRepository.updateOrder(orderId, {
        status: 'failed', error: 'manual_trading_control_before_submission',
      })
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'armed', reason: 'manual_trading_control', error: null, next_action_at: null,
      })
      return 'ignored' as const
    }
    try {
      const response = await this.dependencies.placeGtd({
        tokenId: signal.yes_asset_id,
        price: limitPrice,
        size: shares,
        expiration: Math.floor(Date.parse(expirationAt) / 1_000),
        postOnly: true,
      })
      const exchangeOrderId = reverseYesExchangeOrderId(response)
      const state = reverseYesExchangeState(response, shares)
      if (!exchangeOrderId) {
        modelFuseReverseYesRepository.updateOrder(orderId, {
          status: 'failed', filled_shares: state.filledShares,
          average_fill_price: state.averageFillPrice, remaining_shares: Math.max(0, shares - state.filledShares),
          response_json: JSON.stringify(response), error: 'reverse_yes_entry_missing_exchange_order_id',
        })
        modelFuseReverseYesRepository.updateSignal(signal.id, {
          status: 'failed', reason: 'reverse_yes_entry_submission_unconfirmed',
          error: '交易所响应缺少订单号；为避免重复买入，停止自动重试', next_action_at: null,
        })
        return 'failed' as const
      }
      modelFuseReverseYesRepository.updateOrder(orderId, {
        exchange_order_id: exchangeOrderId,
        status: state.filledShares >= shares - EPSILON ? 'filled' : 'live',
        filled_shares: state.filledShares,
        average_fill_price: state.filledShares > EPSILON ? state.averageFillPrice ?? limitPrice : null,
        remaining_shares: Math.max(0, shares - state.filledShares),
        response_json: JSON.stringify(response), error: null,
      })
      if (state.filledShares >= shares - EPSILON) {
        this.recordEntryFill(signal.id, shares, state.averageFillPrice ?? limitPrice, orderId)
        return 'filled' as const
      }
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'entry_live', reason: `reverse_yes_gtd_${attempt}_live`, error: null,
        next_action_at: isoAfter(this.config.refreshIntervalMs),
      })
      return state.filledShares > EPSILON ? 'partial_live' as const : 'live' as const
    } catch (error) {
      const message = errorMessage(error)
      modelFuseReverseYesRepository.updateOrder(orderId, { status: 'failed', error: message })
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'failed', reason: 'reverse_yes_entry_submission_failed', error: message, next_action_at: null,
      })
      return 'failed' as const
    }
  }

  private async refreshLiveOrder(signal: ModelFuseReverseYesSignalRow) {
    const order = modelFuseReverseYesRepository.latestOrder(signal.id, 'entry_buy')
    if (!order || !order.exchange_order_id) {
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'failed', reason: 'reverse_yes_live_order_missing_exchange_id',
        error: '活动 BUY YES 记录缺少交易所订单号', next_action_at: null,
      })
      return 'failed' as const
    }
    const response = await this.dependencies.reconcile({
      orderId: order.exchange_order_id,
      tokenId: signal.yes_asset_id,
      attempts: 2,
      requestedShares: order.requested_shares,
    })
    let state = reverseYesExchangeState(response, order.requested_shares)
    let combinedResponse: unknown = response
    if (state.filledShares > EPSILON && state.isOpen) {
      try {
        const cancellation = await this.dependencies.cancel({ orderId: order.exchange_order_id })
        const finalResponse = await this.dependencies.reconcile({
          orderId: order.exchange_order_id,
          tokenId: signal.yes_asset_id,
          attempts: 3,
          requestedShares: order.requested_shares,
        })
        state = reverseYesExchangeState(finalResponse, order.requested_shares)
        combinedResponse = { reconciliation: response, cancellation, final: finalResponse }
      } catch (error) {
        modelFuseReverseYesRepository.updateOrder(order.id, {
          filled_shares: Math.max(order.filled_shares, state.filledShares),
          average_fill_price: state.averageFillPrice ?? order.average_fill_price,
          remaining_shares: Math.max(0, order.requested_shares - Math.max(order.filled_shares, state.filledShares)),
          response_json: JSON.stringify(response), error: `partial_fill_cancel_unconfirmed: ${errorMessage(error)}`,
        })
        modelFuseReverseYesRepository.updateSignal(signal.id, {
          status: 'entry_live', reason: 'reverse_yes_partial_fill_cancel_unconfirmed',
          error: errorMessage(error), next_action_at: isoAfter(this.config.refreshIntervalMs),
        })
        return 'partial_live' as const
      }
    }
    if (state.filledShares > EPSILON && !state.isOpen) {
      const average = state.averageFillPrice ?? order.average_fill_price ?? order.limit_price
      modelFuseReverseYesRepository.updateOrder(order.id, {
        status: 'filled', filled_shares: state.filledShares, average_fill_price: average,
        remaining_shares: 0, response_json: JSON.stringify(combinedResponse), error: null,
        cancel_requested_at: state.filledShares < order.requested_shares - EPSILON ? new Date().toISOString() : order.cancel_requested_at,
      })
      this.recordEntryFill(signal.id, state.filledShares, average, order.id)
      return 'filled' as const
    }
    if (!state.isOpen && (state.terminal || state.filledShares <= EPSILON)) {
      modelFuseReverseYesRepository.updateOrder(order.id, {
        status: 'cancelled', filled_shares: 0, remaining_shares: order.requested_shares,
        response_json: JSON.stringify(combinedResponse), error: null,
      })
      this.finishEmptyAttempt(signal, order)
      return 'cancelled' as const
    }
    const restMs = order.stage === 'TAKER'
      ? 5_000
      : reverseYesEntryRestDurationMs(order.attempt, this.config.restScheduleMs)
    if (orderAgeMs(order) < restMs) {
      modelFuseReverseYesRepository.updateOrder(order.id, {
        status: 'live', filled_shares: state.filledShares,
        average_fill_price: state.averageFillPrice, remaining_shares: Math.max(0, order.requested_shares - state.filledShares),
        response_json: JSON.stringify(response), error: null,
      })
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'entry_live', reason: `reverse_yes_gtd_${order.attempt}_resting`, error: null,
        next_action_at: isoAfter(this.config.refreshIntervalMs),
      })
      return 'live' as const
    }
    return this.cancelEmptyExpiredGtd(signal, order, response)
  }

  private async cancelEmptyExpiredGtd(signal: ModelFuseReverseYesSignalRow, order: ModelFuseReverseYesOrderRow, priorResponse: unknown) {
    try {
      const cancellation = await this.dependencies.cancel({ orderId: order.exchange_order_id! })
      const finalResponse = await this.dependencies.reconcile({
        orderId: order.exchange_order_id!, tokenId: signal.yes_asset_id,
        attempts: 3, requestedShares: order.requested_shares,
      })
      const state = reverseYesExchangeState(finalResponse, order.requested_shares)
      if (state.isOpen) throw new Error('撤单后交易所仍返回活动 BUY YES 订单')
      if (state.filledShares > EPSILON) {
        const average = state.averageFillPrice ?? order.limit_price
        modelFuseReverseYesRepository.updateOrder(order.id, {
          status: 'filled', filled_shares: state.filledShares, average_fill_price: average,
          remaining_shares: 0, cancel_requested_at: new Date().toISOString(),
          response_json: JSON.stringify({ reconciliation: priorResponse, cancellation, final: finalResponse }), error: null,
        })
        this.recordEntryFill(signal.id, state.filledShares, average, order.id)
        return 'filled' as const
      }
      modelFuseReverseYesRepository.updateOrder(order.id, {
        status: 'cancelled', filled_shares: 0, remaining_shares: order.requested_shares,
        cancel_requested_at: new Date().toISOString(),
        response_json: JSON.stringify({ reconciliation: priorResponse, cancellation, final: finalResponse }), error: null,
      })
      this.finishEmptyAttempt(signal, order)
      return 'cancelled' as const
    } catch (error) {
      const message = errorMessage(error)
      modelFuseReverseYesRepository.updateOrder(order.id, { error: `gtd_cancel_unconfirmed: ${message}` })
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'entry_live', reason: 'reverse_yes_gtd_cancel_unconfirmed', error: message,
        next_action_at: isoAfter(this.config.refreshIntervalMs),
      })
      return 'live' as const
    }
  }

  private rearmAfterEmptyAttempt(signal: ModelFuseReverseYesSignalRow) {
    modelFuseReverseYesRepository.updateSignal(signal.id, {
      status: 'armed',
      reason: signal.entry_attempts >= ENTRY_GTD_ATTEMPTS
        ? 'reverse_yes_gtd_budget_exhausted_waiting_fak'
        : `reverse_yes_gtd_${signal.entry_attempts}_cancelled_without_fill`,
      error: null,
      next_action_at: isoAfter(this.config.refreshIntervalMs),
    })
  }

  private finishEmptyAttempt(signal: ModelFuseReverseYesSignalRow, order: ModelFuseReverseYesOrderRow) {
    if (order.stage !== 'TAKER') return this.rearmAfterEmptyAttempt(signal)
    modelFuseReverseYesRepository.updateSignal(signal.id, {
      status: 'failed', reason: 'reverse_yes_final_taker_zero_fill', error: null, next_action_at: null,
    })
  }

  private async submitFinalTaker(signal: ModelFuseReverseYesSignalRow, bestBid: number | null, bestAsk: number, minOrderSize: number) {
    if (!reverseYesAskAllowed(bestAsk, signal.entry_ask_cap)) return 'blocked' as const
    const shares = Math.max(minOrderSize, reverseYesOrderShares(bestAsk, signal.base_shares, signal.min_notional_usd))
    const orderId = modelFuseReverseYesRepository.createOrder({
      signalId: signal.id, leg: 'entry_buy', stage: 'TAKER', attempt: ENTRY_GTD_ATTEMPTS + 1,
      side: 'BUY', tokenId: signal.yes_asset_id, bestBid, bestAsk,
      limitPrice: bestAsk, requestedShares: shares, expirationAt: signal.market_expires_at,
    })
    modelFuseReverseYesRepository.updateSignal(signal.id, {
      status: 'entry_submitting', reason: 'reverse_yes_final_taker_submitting', error: null, next_action_at: null,
    })
    try {
      // Use an aggressive limit BUY rather than a market FAK. The limit price
      // is the freshly verified ask, so even a book move cannot fill above the
      // strict 35c strategy cap.
      const placement = await this.dependencies.placeGtd({
        tokenId: signal.yes_asset_id,
        price: bestAsk,
        size: shares,
        expiration: Math.floor(Date.parse(signal.market_expires_at) / 1_000),
        postOnly: false,
      })
      const exchangeOrderId = reverseYesExchangeOrderId(placement)
      if (!exchangeOrderId) throw new Error('reverse YES taker response is missing exchange order id')
      const state = reverseYesExchangeState(placement, shares)
      const average = state.averageFillPrice ?? bestAsk
      modelFuseReverseYesRepository.updateOrder(orderId, {
        exchange_order_id: exchangeOrderId,
        status: state.filledShares >= shares - EPSILON ? 'filled' : 'live',
        filled_shares: state.filledShares, average_fill_price: state.filledShares > EPSILON ? average : null,
        remaining_shares: Math.max(0, shares - state.filledShares),
        response_json: JSON.stringify(placement), error: null,
      })
      if (state.filledShares >= shares - EPSILON) {
        this.recordEntryFill(signal.id, state.filledShares, average, orderId)
        return 'filled' as const
      }
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'entry_live', reason: 'reverse_yes_final_taker_live', error: null,
        next_action_at: isoAfter(this.config.refreshIntervalMs),
      })
      return state.filledShares > EPSILON ? 'partial_live' as const : 'live' as const
    } catch (error) {
      const message = errorMessage(error)
      modelFuseReverseYesRepository.updateOrder(orderId, { status: 'failed', error: message })
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'failed', reason: 'reverse_yes_final_taker_failed', error: message, next_action_at: null,
      })
      return 'failed' as const
    }
  }

  private recordEntryFill(signalId: number, shares: number, averagePrice: number, orderId: number) {
    modelFuseReverseYesRepository.updateSignal(signalId, {
      status: 'entry_filled', filled_shares: shares, entry_average_price: averagePrice,
      reason: `reverse_yes_entry_filled_order_${orderId}`, error: null,
      next_action_at: null,
    })
  }
}
