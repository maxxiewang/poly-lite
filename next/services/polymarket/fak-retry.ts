/**
 * A retry is safe only when CLOB explicitly confirms a zero-match FAK. It is
 * intentionally not used for network failures, rate limits or any ambiguous
 * exchange outcome: those may already have accepted or partly filled.
 */
export function isDefinitiveCLOBRejection(error: unknown) {
  const details = error as { status?: unknown; name?: unknown; message?: unknown } | null
  const status = Number(details?.status)
  return (status === 400 || (details?.status == null && details?.name === 'RequestRejectedError'))
    && typeof details?.message === 'string'
    && /no orders found to match with FAK order/i.test(details.message)
}

export function isRetryAskInRange(ask: number | null, minPrice: number, maxPrice: number) {
  return ask != null && Number.isFinite(ask) && ask >= minPrice && ask <= maxPrice
}
