import {
  modelFuseReverseYesRepository,
  type ModelFuseReverseYesSignalRow,
} from '@/database/repositories/model-fuse-reverse-yes-repository'
import { manualTradingControlRepository } from '@/database/repositories/manual-trading-control-repository'
import {
  placePolymarketSellGtdOrder,
  reconcilePolymarketOrder,
} from '@/services/polymarket/fak-order-client'
import { fetchClobBook } from './clob-book-client'
import {
  reverseYesExchangeOrderId,
  reverseYesExchangeState,
} from './model-fuse-reverse-yes-order-state'
import { reverseYesExitLimitPrice } from './model-fuse-reverse-yes-strategy'

const EPSILON = 0.000_001

type ExitExecutorDependencies = {
  fetchBook: typeof fetchClobBook
  placeSellGtd: typeof placePolymarketSellGtdOrder
  reconcile: typeof reconcilePolymarketOrder
}

const defaultDependencies: ExitExecutorDependencies = {
  fetchBook: fetchClobBook,
  placeSellGtd: placePolymarketSellGtdOrder,
  reconcile: reconcilePolymarketOrder,
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function isoAfter(ms: number) {
  return new Date(Date.now() + Math.max(0, ms)).toISOString()
}

export class ModelFuseReverseYesExitExecutor {
  constructor(
    private readonly dependencies: ExitExecutorDependencies = defaultDependencies,
    private readonly refreshIntervalMs = 2_000,
  ) {}

  async process(signal: ModelFuseReverseYesSignalRow) {
    if (manualTradingControlRepository.isAssetManaged(signal.no_asset_id)) return 'ignored' as const
    if (signal.status === 'exit_live') return this.refreshLiveOrder(signal)
    if (signal.status !== 'entry_filled') return 'ignored' as const
    return this.submitExit(signal)
  }

  private async submitExit(signal: ModelFuseReverseYesSignalRow) {
    if (signal.entry_average_price == null || signal.filled_shares <= EPSILON) {
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'failed', reason: 'reverse_yes_exit_missing_entry_fill',
        error: '缺少 BUY YES 实际成交均价或成交数量', next_action_at: null,
      })
      return 'failed' as const
    }
    const expirationMs = Date.parse(signal.market_expires_at)
    if (!Number.isFinite(expirationMs) || expirationMs <= Date.now() + 5 * 60_000) {
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'failed', reason: 'reverse_yes_exit_market_expiring',
        error: '已经持有反向 YES，但市场距离到期不足 5 分钟，无法安全挂长期卖单', next_action_at: null,
      })
      return 'failed' as const
    }
    const alreadySold = modelFuseReverseYesRepository.totalExitFilled(signal.id)
    const remaining = Math.max(0, signal.filled_shares - alreadySold)
    if (remaining <= EPSILON) {
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'completed', reason: 'reverse_yes_exit_completed', error: null, next_action_at: null,
      })
      return 'completed' as const
    }
    const book = await this.dependencies.fetchBook(signal.yes_asset_id)
    const targetPrice = signal.exit_target_price
      ?? reverseYesExitLimitPrice(signal.entry_average_price, book.tickSize, signal.exit_multiplier)
    if (targetPrice == null) {
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'failed', reason: 'reverse_yes_exit_target_invalid',
        error: '无法根据 BUY YES 成交均价计算两倍卖出价', next_action_at: null,
      })
      return 'failed' as const
    }
    const previous = modelFuseReverseYesRepository.latestOrder(signal.id, 'exit_sell')
    const attempt = (previous?.attempt ?? 0) + 1
    const orderId = modelFuseReverseYesRepository.createOrder({
      signalId: signal.id,
      parentOrderId: modelFuseReverseYesRepository.latestOrder(signal.id, 'entry_buy')?.id ?? null,
      leg: 'exit_sell',
      stage: 'GTD',
      attempt,
      side: 'SELL',
      tokenId: signal.yes_asset_id,
      bestBid: book.bids[0]?.price ?? null,
      bestAsk: book.asks[0]?.price ?? null,
      limitPrice: targetPrice,
      requestedShares: remaining,
      expirationAt: signal.market_expires_at,
    })
    modelFuseReverseYesRepository.updateSignal(signal.id, {
      status: 'exit_submitting', exit_target_price: targetPrice,
      reason: `reverse_yes_exit_${attempt}_submitting`, error: null, next_action_at: null,
    })
    if (manualTradingControlRepository.isAssetManaged(signal.no_asset_id)) {
      modelFuseReverseYesRepository.updateOrder(orderId, {
        status: 'failed', error: 'manual_trading_control_before_submission',
      })
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'entry_filled', reason: 'manual_trading_control', error: null, next_action_at: null,
      })
      return 'ignored' as const
    }
    try {
      // Not post-only: if the market has already reached the 2x target, a
      // normal limit SELL should execute immediately at target or better.
      const response = await this.dependencies.placeSellGtd({
        tokenId: signal.yes_asset_id,
        price: targetPrice,
        size: remaining,
        expiration: Math.floor(expirationMs / 1_000),
        postOnly: false,
      })
      const exchangeOrderId = reverseYesExchangeOrderId(response)
      const state = reverseYesExchangeState(response, remaining)
      if (!exchangeOrderId) {
        modelFuseReverseYesRepository.updateOrder(orderId, {
          status: 'failed', filled_shares: state.filledShares,
          average_fill_price: state.averageFillPrice,
          remaining_shares: Math.max(0, remaining - state.filledShares),
          response_json: JSON.stringify(response), error: 'reverse_yes_exit_missing_exchange_order_id',
        })
        modelFuseReverseYesRepository.updateSignal(signal.id, {
          status: 'failed', reason: 'reverse_yes_exit_submission_unconfirmed',
          error: 'SELL YES 响应缺少订单号；停止自动续挂以防重复卖出', next_action_at: null,
        })
        return 'failed' as const
      }
      modelFuseReverseYesRepository.updateOrder(orderId, {
        exchange_order_id: exchangeOrderId,
        status: state.filledShares >= remaining - EPSILON ? 'filled' : 'live',
        filled_shares: state.filledShares,
        average_fill_price: state.filledShares > EPSILON ? state.averageFillPrice ?? targetPrice : null,
        remaining_shares: Math.max(0, remaining - state.filledShares),
        response_json: JSON.stringify(response), error: null,
      })
      const totalSold = modelFuseReverseYesRepository.totalExitFilled(signal.id)
      if (totalSold >= signal.filled_shares - EPSILON) {
        modelFuseReverseYesRepository.updateSignal(signal.id, {
          status: 'completed', reason: 'reverse_yes_exit_completed', error: null, next_action_at: null,
        })
        return 'completed' as const
      }
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'exit_live', reason: `reverse_yes_exit_${attempt}_live`, error: null,
        next_action_at: isoAfter(this.refreshIntervalMs),
      })
      return 'live' as const
    } catch (error) {
      const message = errorMessage(error)
      modelFuseReverseYesRepository.updateOrder(orderId, { status: 'failed', error: message })
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'failed', reason: 'reverse_yes_exit_submission_failed', error: message, next_action_at: null,
      })
      return 'failed' as const
    }
  }

  private async refreshLiveOrder(signal: ModelFuseReverseYesSignalRow) {
    const order = modelFuseReverseYesRepository.latestOrder(signal.id, 'exit_sell')
    if (!order || !order.exchange_order_id) {
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'failed', reason: 'reverse_yes_exit_live_order_missing_exchange_id',
        error: '活动 SELL YES 记录缺少交易所订单号', next_action_at: null,
      })
      return 'failed' as const
    }
    try {
      const response = await this.dependencies.reconcile({
        orderId: order.exchange_order_id,
        tokenId: signal.yes_asset_id,
        attempts: 2,
        requestedShares: order.requested_shares,
      })
      const state = reverseYesExchangeState(response, order.requested_shares)
      modelFuseReverseYesRepository.updateOrder(order.id, {
        status: state.filledShares >= order.requested_shares - EPSILON ? 'filled' : state.isOpen ? 'live' : state.filledShares > EPSILON ? 'filled' : 'cancelled',
        filled_shares: state.filledShares,
        average_fill_price: state.filledShares > EPSILON ? state.averageFillPrice ?? order.limit_price : null,
        remaining_shares: Math.max(0, order.requested_shares - state.filledShares),
        response_json: JSON.stringify(response), error: null,
      })
      const totalSold = modelFuseReverseYesRepository.totalExitFilled(signal.id)
      if (totalSold >= signal.filled_shares - EPSILON) {
        modelFuseReverseYesRepository.updateSignal(signal.id, {
          status: 'completed', reason: 'reverse_yes_exit_completed', error: null, next_action_at: null,
        })
        return 'completed' as const
      }
      if (state.isOpen) {
        modelFuseReverseYesRepository.updateSignal(signal.id, {
          status: 'exit_live', reason: 'reverse_yes_exit_resting', error: null,
          next_action_at: isoAfter(this.refreshIntervalMs),
        })
        return 'live' as const
      }
      // A terminal partially-filled/cancelled SELL is replaced only for the
      // confirmed remaining entry shares, at the original 2x target.
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'entry_filled', reason: 'reverse_yes_exit_terminal_with_remaining', error: null,
        next_action_at: isoAfter(this.refreshIntervalMs),
      })
      return 'rehang' as const
    } catch (error) {
      const message = errorMessage(error)
      modelFuseReverseYesRepository.updateOrder(order.id, { error: `reverse_yes_exit_reconcile_failed: ${message}` })
      modelFuseReverseYesRepository.updateSignal(signal.id, {
        status: 'exit_live', reason: 'reverse_yes_exit_reconcile_failed', error: message,
        next_action_at: isoAfter(this.refreshIntervalMs),
      })
      return 'live' as const
    }
  }
}
