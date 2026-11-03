export function assessStreamTimestamp(timestamp: unknown, receivedAt: number, snapshot: boolean, previous?: number) {
  const time = typeof timestamp === 'number' || (typeof timestamp === 'string' && /^\d+$/.test(timestamp))
    ? Number(timestamp) : NaN
  const ageMs = receivedAt - time
  const reason = !Number.isSafeInteger(time) || time <= 0 ? 'malformed'
    : ageMs < -1_000 ? 'future'
    : ageMs > 10_000 ? 'stale'
    : previous !== undefined && time < previous ? 'out_of_order'
    : null
  if (reason === null) return { action: 'accept' as const, time }
  return { action: snapshot && (reason === 'stale' || reason === 'out_of_order')
    ? 'ignore_snapshot' as const : 'market_gap' as const, reason, ageMs: Number.isFinite(ageMs) ? ageMs : null }
}
