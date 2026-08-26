const EPSILON = 0.000_001

function record(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function numberValue(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

function firstValue(source: Record<string, unknown> | null, ...keys: string[]) {
  if (!source) return undefined
  for (const key of keys) if (source[key] !== undefined) return source[key]
  return undefined
}

export function reverseYesExchangeOrderId(response: unknown) {
  const root = record(response)
  const nested = record(root?.order)
  const value = firstValue(root, 'orderId', 'orderID', 'order_id', 'id')
    ?? firstValue(nested, 'orderId', 'orderID', 'order_id', 'id')
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function normalizeReverseYesMatchedShares(value: unknown, requestedShares: number) {
  const parsed = numberValue(value)
  if (parsed == null || !Number.isFinite(requestedShares) || requestedShares <= 0) return null
  if (parsed <= requestedShares + EPSILON) return parsed
  const fixedPoint = parsed / 1_000_000
  return fixedPoint <= requestedShares + EPSILON ? fixedPoint : null
}

export type ReverseYesExchangeState = {
  filledShares: number
  averageFillPrice: number | null
  isOpen: boolean
  terminal: boolean
  status: string | null
}

/** Normalize both direct placement responses and the reconcile wrapper. */
export function reverseYesExchangeState(response: unknown, requestedShares: number): ReverseYesExchangeState {
  const root = record(response)
  const order = record(root?.order) ?? record(root?.openOrder) ?? root
  const rawStatus = firstValue(order, 'status', 'orderStatus') ?? firstValue(root, 'status', 'orderStatus')
  const status = typeof rawStatus === 'string' ? rawStatus.toLowerCase() : null
  const directMatched = normalizeReverseYesMatchedShares(
    firstValue(order, 'sizeMatched', 'size_matched') ?? firstValue(root, 'sizeMatched', 'size_matched'),
    requestedShares,
  ) ?? 0
  const reconciledMatched = normalizeReverseYesMatchedShares(
    firstValue(root, 'filledShares', 'filled_shares'),
    requestedShares,
  ) ?? 0
  const statusConfirmsFullFill = status === 'matched' || status === 'filled'
  const filledShares = Math.min(requestedShares, Math.max(
    directMatched,
    reconciledMatched,
    statusConfirmsFullFill ? requestedShares : 0,
  ))
  const averageFillPrice = numberValue(firstValue(root, 'averageFillPrice', 'average_fill_price'))
    ?? numberValue(firstValue(order, 'price'))
    ?? numberValue(firstValue(root, 'price'))
  const explicitOpen = firstValue(root, 'isOpen', 'is_open')
  const openOrder = record(root?.openOrder)
  const statusImpliesOpen = status === 'live' || status === 'open' || status === 'unmatched'
  const statusImpliesTerminal = status === 'matched' || status === 'filled' || status === 'cancelled'
    || status === 'canceled' || status === 'failed' || status === 'expired'
  const isOpen = typeof explicitOpen === 'boolean'
    ? explicitOpen
    : Boolean(openOrder) || statusImpliesOpen
  const explicitTerminal = firstValue(root, 'terminal')
  const terminal = typeof explicitTerminal === 'boolean'
    ? explicitTerminal
    : statusImpliesTerminal || (!isOpen && filledShares >= requestedShares - EPSILON)
  return { filledShares, averageFillPrice, isOpen, terminal, status }
}

export function reverseYesEntryRestDurationMs(attempt: number, scheduleMs: readonly number[] = [60_000, 120_000, 360_000]) {
  const index = Math.max(0, Math.min(scheduleMs.length - 1, Math.floor(attempt) - 1))
  return Math.max(1_000, scheduleMs[index] ?? 60_000)
}
