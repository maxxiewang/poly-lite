const LIVE_ORDER_STATUSES = new Set(['LIVE', 'ORDER_STATUS_LIVE'])
const TERMINAL_ORDER_STATUSES = new Set([
  'CANCELED',
  'CANCELLED',
  'INVALID',
  'MATCHED',
  'ORDER_STATUS_CANCELED',
  'ORDER_STATUS_CANCELLED',
  'ORDER_STATUS_CANCELED_MARKET_RESOLVED',
  'ORDER_STATUS_CANCELLED_MARKET_RESOLVED',
  'ORDER_STATUS_INVALID',
  'ORDER_STATUS_MATCHED',
])

export function classifyOrderStatus(status) {
  const normalized = typeof status === 'string' ? status.trim().toUpperCase() : ''
  return {
    status: normalized || null,
    isOpen: LIVE_ORDER_STATUSES.has(normalized),
    terminal: TERMINAL_ORDER_STATUSES.has(normalized),
  }
}

export function requireAcceptedOrder(response) {
  if (response?.ok !== false) return response
  const error = new Error(`${response.code || 'unknown'}: ${response.message || 'Polymarket rejected the order'}`)
  error.name = 'RequestRejectedError'
  throw error
}

export function normalizeMatchedShares(value, requestedShares, originalSize) {
  const matched = Number(value)
  if (!Number.isFinite(matched) || matched < 0) return null

  const requested = Number(requestedShares)
  if (Number.isFinite(requested) && requested >= 0) {
    if (matched <= requested + 0.000_001) return matched
    const fixedPoint = matched / 1_000_000
    return fixedPoint <= requested + 0.000_001 ? fixedPoint : null
  }

  const original = Number(originalSize)
  if (Number.isFinite(original) && original >= 1_000_000 && matched <= original) {
    return matched / 1_000_000
  }
  return matched
}

/** Require original_size to identify the unit before interpreting a live fill. */
export function normalizeConfirmedMatchedShares(value, requestedShares, originalSize) {
  const matched = Number(value)
  const requested = Number(requestedShares)
  const original = Number(originalSize)
  if (![matched, requested, original].every(Number.isFinite) || matched < 0 || requested <= 0) return null
  const tolerance = 0.000_001
  let scale
  if (Math.abs(original - requested) <= tolerance) scale = 1
  else if (Math.abs(original - requested * 1_000_000) <= 1) scale = 1_000_000
  else return null
  const shares = matched / scale
  return shares <= requested + tolerance ? shares : null
}

export async function reconcileOrderState(fetchOrder, options) {
  const orderId = options.orderId
  const attempts = Math.max(1, Math.min(5, Number(options.attempts) || 1))
  const delay = options.delay ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)))
  let result = null

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const order = await fetchOrder(orderId)
    const state = classifyOrderStatus(order.status)
    const filledShares = normalizeMatchedShares(order.sizeMatched, options.requestedShares, order.originalSize)
    const price = Number(order.price)
    result = {
      orderId,
      order,
      openOrder: state.isOpen ? order : null,
      filledShares,
      averageFillPrice: Number.isFinite(price) ? price : null,
      isOpen: state.isOpen,
      terminal: state.terminal,
      status: state.status,
      attempts: attempt,
    }
    if (state.terminal || attempt === attempts) return result
    await delay(500 * attempt)
  }

  return result
}
