import { hermesTradingOrderRepository, type HermesTradingAction, type HermesTradingOrderRecord } from '@/database/repositories/hermes-trading-order-repository'
import {
  auditPolymarketToken,
  cancelPolymarketOrder,
  cancelPolymarketTokenOrders,
  fetchPolymarketOrder,
  placePolymarketFakOrder,
  placePolymarketGtdOrder,
  placePolymarketSellFakOrder,
  placePolymarketSellGtdOrder,
  reconcilePolymarketOrder,
} from '@/services/polymarket/fak-order-client'
import { fetchCurrentPolymarketPositions } from '@/services/polymarket/current-positions-client'

const CLIENT_ORDER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/
const MAX_GTD_LIFETIME_SECONDS = 30 * 24 * 60 * 60

export class TradingToolError extends Error {
  constructor(public code: string, message: string) { super(message) }
}

type AuditRecord = HermesTradingOrderRecord
type AuditRepository = {
  claim(input: { clientOrderId: string; action: HermesTradingAction; tokenId: string; parametersJson: string }): { isNew: boolean; record: AuditRecord }
  markSubmitted(clientOrderId: string, input: { orderId: string; responseJson: string }): void
  markFailure(clientOrderId: string, input: { status: 'REJECTED' | 'UNKNOWN'; code: string; message: string }): void
}

type ExecutionClient = {
  placeFakBuy: typeof placePolymarketFakOrder
  placeFakSell: typeof placePolymarketSellFakOrder
  placeGtdBuy: typeof placePolymarketGtdOrder
  placeGtdSell: typeof placePolymarketSellGtdOrder
  fetchOrder: typeof fetchPolymarketOrder
  reconcileOrder: typeof reconcilePolymarketOrder
  auditToken: typeof auditPolymarketToken
  cancelOrder: typeof cancelPolymarketOrder
  cancelTokenOrders: typeof cancelPolymarketTokenOrders
}

type TradingLimits = { enabled: boolean; maxOrderUsd: number | null; maxSellShares: number | null }

function positiveEnvironmentNumber(name: string, environment: NodeJS.ProcessEnv) {
  const value = Number(environment[name])
  return Number.isFinite(value) && value > 0 ? value : null
}

export function tradingLimits(environment: NodeJS.ProcessEnv = process.env): TradingLimits {
  return {
    enabled: environment.HERMES_TRADING_ENABLED === 'true',
    maxOrderUsd: positiveEnvironmentNumber('HERMES_TRADING_MAX_ORDER_USD', environment),
    maxSellShares: positiveEnvironmentNumber('HERMES_TRADING_MAX_SELL_SHARES', environment),
  }
}

function orderIdOf(value: unknown) {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const orderId = record.orderId ?? record.orderID ?? record.order_id
  return typeof orderId === 'string' && orderId.trim() ? orderId.trim() : null
}

function errorDetails(error: unknown) {
  const record = error && typeof error === 'object' ? error as { status?: unknown; code?: unknown; message?: unknown } : null
  const status = Number(record?.status)
  const isRejected = Number.isInteger(status) && status >= 400 && status < 500
  return {
    status: isRejected ? 'REJECTED' as const : 'UNKNOWN' as const,
    code: typeof record?.code === 'string' ? record.code : isRejected ? 'CLOB_REJECTED' : 'SUBMISSION_UNKNOWN',
    message: error instanceof Error ? error.message : typeof record?.message === 'string' ? record.message : String(error),
  }
}

function replay(record: AuditRecord) {
  return {
    clientOrderId: record.client_order_id,
    action: record.action,
    tokenId: record.token_id,
    auditStatus: record.status,
    orderId: record.order_id,
    submittedAt: record.updated_at,
    replayed: true,
    externalSubmission: 'not_repeated',
    error: record.error_code ? { code: record.error_code, message: record.error_message } : null,
  }
}

const liveExecutionClient: ExecutionClient = {
  placeFakBuy: placePolymarketFakOrder,
  placeFakSell: placePolymarketSellFakOrder,
  placeGtdBuy: placePolymarketGtdOrder,
  placeGtdSell: placePolymarketSellGtdOrder,
  fetchOrder: fetchPolymarketOrder,
  reconcileOrder: reconcilePolymarketOrder,
  auditToken: auditPolymarketToken,
  cancelOrder: cancelPolymarketOrder,
  cancelTokenOrders: cancelPolymarketTokenOrders,
}

export class TradingBackend {
  constructor(
    private readonly audit: AuditRepository = hermesTradingOrderRepository,
    private readonly execution: ExecutionClient = liveExecutionClient,
    private readonly environment: NodeJS.ProcessEnv = process.env,
    private readonly positions = fetchCurrentPolymarketPositions,
  ) {}

  capabilities() {
    const limits = tradingLimits(this.environment)
    return {
      mode: limits.enabled && limits.maxOrderUsd !== null && limits.maxSellShares !== null ? 'live_enabled' : 'disabled',
      limits: { maxOrderUsd: limits.maxOrderUsd, maxSellShares: limits.maxSellShares, maxGtdLifetimeSeconds: MAX_GTD_LIFETIME_SECONDS },
      requirements: ['HERMES_TRADING_ENABLED=true', 'HERMES_TRADING_MAX_ORDER_USD>0', 'HERMES_TRADING_MAX_SELL_SHARES>0', 'per-order clientOrderId', 'explicit confirmation literal'],
      credentialState: 'not_disclosed; CLOB v2 validates credentials only at execution time',
    }
  }

  private requireLiveOrder(maxOrderUsd: number | null, sellShares: number | null) {
    const limits = tradingLimits(this.environment)
    if (!limits.enabled || limits.maxOrderUsd === null || limits.maxSellShares === null) {
      throw new TradingToolError('TRADING_DISABLED', '实时交易未启用；需要 HERMES_TRADING_ENABLED=true 以及两个正数风险上限。')
    }
    if (maxOrderUsd !== null && maxOrderUsd > limits.maxOrderUsd) {
      throw new TradingToolError('ORDER_LIMIT_EXCEEDED', `订单最大名义金额超过 HERMES_TRADING_MAX_ORDER_USD=${limits.maxOrderUsd}。`)
    }
    if (sellShares !== null && sellShares > limits.maxSellShares) {
      throw new TradingToolError('SELL_SHARE_LIMIT_EXCEEDED', `卖出份额超过 HERMES_TRADING_MAX_SELL_SHARES=${limits.maxSellShares}。`)
    }
  }

  private validateClientOrderId(clientOrderId: string) {
    if (!CLIENT_ORDER_ID.test(clientOrderId)) {
      throw new TradingToolError('INVALID_CLIENT_ORDER_ID', 'clientOrderId 必须为 8–128 个字符，且仅含字母、数字、点、下划线、连字符或冒号。')
    }
  }

  private requirePositive(name: string, value: number) {
    if (!Number.isFinite(value) || value <= 0) throw new TradingToolError('INVALID_ORDER_INPUT', `${name} 必须是正数。`)
  }

  private requirePrice(name: string, value: number) {
    if (!Number.isFinite(value) || value <= 0 || value >= 1) {
      throw new TradingToolError('INVALID_ORDER_INPUT', `${name} 必须严格介于 0 和 1。`)
    }
  }

  private async submit(input: {
    clientOrderId: string
    action: HermesTradingAction
    tokenId: string
    parameters: Record<string, unknown>
    perform: () => Promise<unknown>
  }) {
    this.validateClientOrderId(input.clientOrderId)
    const claimed = this.audit.claim({
      clientOrderId: input.clientOrderId, action: input.action, tokenId: input.tokenId,
      parametersJson: JSON.stringify(input.parameters),
    })
    if (!claimed.isNew) return replay(claimed.record)

    try {
      const response = await input.perform()
      const orderId = orderIdOf(response)
      if (!orderId) throw new Error('CLOB accepted response missing order id')
      const normalized = { orderId, response }
      this.audit.markSubmitted(input.clientOrderId, { orderId, responseJson: JSON.stringify(normalized) })
      return {
        clientOrderId: input.clientOrderId, action: input.action, tokenId: input.tokenId, auditStatus: 'SUBMITTED', orderId, response,
        replayed: false, externalSubmission: 'submitted',
      }
    } catch (error) {
      const details = errorDetails(error)
      this.audit.markFailure(input.clientOrderId, details)
      const code = details.status === 'UNKNOWN' ? 'ORDER_SUBMISSION_UNKNOWN' : 'ORDER_REJECTED'
      throw new TradingToolError(code, details.status === 'UNKNOWN'
        ? `下单结果未知，clientOrderId=${input.clientOrderId} 已锁定，禁止重发；请先查询或人工对账。`
        : `CLOB 拒绝该订单：${details.message}`)
    }
  }

  async fakBuy(input: { clientOrderId: string; tokenId: string; amountUsd: number; maxSpendUsd: number; maxPrice: number }) {
    this.requirePositive('amountUsd', input.amountUsd)
    this.requirePositive('maxSpendUsd', input.maxSpendUsd)
    this.requirePrice('maxPrice', input.maxPrice)
    if (input.maxSpendUsd < input.amountUsd) throw new TradingToolError('INVALID_ORDER_INPUT', 'maxSpendUsd 必须大于或等于 amountUsd。')
    this.requireLiveOrder(input.maxSpendUsd, null)
    return this.submit({
      clientOrderId: input.clientOrderId, action: 'FAK_BUY', tokenId: input.tokenId,
      parameters: { amountUsd: input.amountUsd, maxSpendUsd: input.maxSpendUsd, maxPrice: input.maxPrice },
      perform: () => this.execution.placeFakBuy({ tokenId: input.tokenId, amount: input.amountUsd, maxSpend: input.maxSpendUsd, maxPrice: input.maxPrice }),
    })
  }

  async fakSell(input: { clientOrderId: string; tokenId: string; shares: number; minPrice: number }) {
    this.requirePositive('shares', input.shares)
    this.requirePrice('minPrice', input.minPrice)
    this.requireLiveOrder(null, input.shares)
    return this.submit({
      clientOrderId: input.clientOrderId, action: 'FAK_SELL', tokenId: input.tokenId,
      parameters: { shares: input.shares, minPrice: input.minPrice },
      perform: () => this.execution.placeFakSell({ tokenId: input.tokenId, shares: input.shares, minPrice: input.minPrice }),
    })
  }

  async gtd(input: { clientOrderId: string; side: 'BUY' | 'SELL'; tokenId: string; price: number; size: number; expiration: number; postOnly: boolean }) {
    const now = Math.floor(Date.now() / 1000)
    this.requirePrice('price', input.price)
    this.requirePositive('size', input.size)
    if (!Number.isInteger(input.expiration) || input.expiration <= now + 180) {
      throw new TradingToolError('EXPIRATION_TOO_SOON', 'GTD 到期时间必须至少比当前时间晚 3 分钟。')
    }
    if (input.expiration > now + MAX_GTD_LIFETIME_SECONDS) throw new TradingToolError('EXPIRATION_TOO_FAR', 'GTD 到期时间不得超过未来 30 天。')
    this.requireLiveOrder(input.side === 'BUY' ? input.price * input.size : null, input.side === 'SELL' ? input.size : null)
    const action: HermesTradingAction = input.side === 'BUY' ? 'GTD_BUY' : 'GTD_SELL'
    const perform = input.side === 'BUY'
      ? () => this.execution.placeGtdBuy({ tokenId: input.tokenId, price: input.price, size: input.size, expiration: input.expiration, postOnly: input.postOnly })
      : () => this.execution.placeGtdSell({ tokenId: input.tokenId, price: input.price, size: input.size, expiration: input.expiration, postOnly: input.postOnly })
    return this.submit({
      clientOrderId: input.clientOrderId, action, tokenId: input.tokenId,
      parameters: { side: input.side, price: input.price, size: input.size, expiration: input.expiration, postOnly: input.postOnly }, perform,
    })
  }

  getOrder(orderId: string) { return this.execution.fetchOrder({ orderId }) }
  getOpenOrders(tokenId: string) { return this.execution.auditToken({ tokenId }) }
  reconcileOrder(input: { orderId: string; tokenId: string; requestedShares?: number }) {
    return this.execution.reconcileOrder({ orderId: input.orderId, tokenId: input.tokenId, attempts: 2, requestedShares: input.requestedShares })
  }
  cancelOrder(orderId: string) { return this.execution.cancelOrder({ orderId }) }
  cancelTokenOrders(tokenId: string) { return this.execution.cancelTokenOrders({ tokenId }) }
  currentPositions() {
    const wallet = (this.environment.POLYMARKET_FUNDER_ADDRESS || this.environment.POLYMARKET_WALLET_ADDRESS || '').trim()
    if (!wallet) throw new TradingToolError('WALLET_NOT_CONFIGURED', '未配置 POLYMARKET_FUNDER_ADDRESS 或 POLYMARKET_WALLET_ADDRESS。')
    return this.positions(wallet)
  }
}
