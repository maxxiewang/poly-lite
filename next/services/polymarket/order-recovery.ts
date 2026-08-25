const EPSILON = 0.000_001

export type OrderRecoveryAudit = {
  openOrders: unknown[]
  trades: unknown[]
  checkedAt?: string
}

export type OrderRecoveryEvidence = {
  hasOpenOrder: boolean
  filledShares: number
  averageFillPrice: number | null
}

function recordValue(value: unknown, ...keys: string[]) {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  for (const key of keys) if (record[key] !== undefined) return record[key]
  return undefined
}

function decimalValue(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

/**
 * Uses the token's live open-order list and exact order-linked trades. An open
 * order for the same token is deliberately treated as blocking even when its
 * id differs, because submitting another order could duplicate exposure.
 */
export function orderRecoveryEvidence(audit: OrderRecoveryAudit, orderId: string): OrderRecoveryEvidence {
  const hasOpenOrder = audit.openOrders.some((order) => String(recordValue(order, 'id', 'orderId', 'order_id') ?? '') === orderId)
    || audit.openOrders.length > 0
  let filledShares = 0
  let filledNotional = 0
  for (const trade of audit.trades) {
    const takerOrderId = String(recordValue(trade, 'takerOrderId', 'taker_order_id') ?? '')
    if (takerOrderId === orderId) {
      const shares = decimalValue(recordValue(trade, 'size')) ?? 0
      const price = decimalValue(recordValue(trade, 'price')) ?? 0
      filledShares += shares
      filledNotional += shares * price
      continue
    }
    const makerOrders = recordValue(trade, 'makerOrders', 'maker_orders')
    if (!Array.isArray(makerOrders)) continue
    for (const makerOrder of makerOrders) {
      if (String(recordValue(makerOrder, 'orderId', 'order_id') ?? '') !== orderId) continue
      const shares = decimalValue(recordValue(makerOrder, 'matchedAmount', 'matched_amount')) ?? 0
      const price = decimalValue(recordValue(makerOrder, 'price')) ?? 0
      filledShares += shares
      filledNotional += shares * price
    }
  }
  return {
    hasOpenOrder,
    filledShares,
    averageFillPrice: filledShares > EPSILON ? filledNotional / filledShares : null,
  }
}

export type SellOrderFacts = {
  confirmedClosed: boolean
  filledShares: number
  remainingShares: number
  reason: 'open_order' | 'closed_with_trade' | 'closed_with_position_change' | 'closed_without_fill' | 'position_increased'
}

/** Resolve a SELL from exchange facts; database counters are intentionally absent. */
export function resolveSellOrderFacts(input: {
  requestedShares: number
  positionBefore: number
  positionAfter: number
  reconciledFilledShares?: number
  evidence: OrderRecoveryEvidence
}): SellOrderFacts {
  const requested = Math.max(0, input.requestedShares)
  const before = Math.max(0, input.positionBefore)
  const after = Math.max(0, input.positionAfter)
  const reconciled = Math.max(0, input.reconciledFilledShares ?? 0)
  const positionDelta = Math.max(0, before - after)
  const filled = Math.min(requested, Math.max(reconciled, input.evidence.filledShares, positionDelta))
  const remaining = Math.max(0, Math.min(after, before - filled))

  if (input.evidence.hasOpenOrder) {
    return { confirmedClosed: false, filledShares: filled, remainingShares: remaining, reason: 'open_order' }
  }
  if (after > before + EPSILON) {
    return { confirmedClosed: false, filledShares: filled, remainingShares: before, reason: 'position_increased' }
  }
  if (input.evidence.filledShares > EPSILON || reconciled > EPSILON) {
    return { confirmedClosed: true, filledShares: filled, remainingShares: remaining, reason: 'closed_with_trade' }
  }
  if (positionDelta > EPSILON) {
    return { confirmedClosed: true, filledShares: filled, remainingShares: remaining, reason: 'closed_with_position_change' }
  }
  return { confirmedClosed: true, filledShares: 0, remainingShares: after, reason: 'closed_without_fill' }
}
