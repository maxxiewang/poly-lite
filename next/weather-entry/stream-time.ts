type StreamTimestamp =
  | { action: 'accept'; time: number }
  | { action: 'ignore_snapshot' | 'ignore_older_update' | 'market_gap'; reason: string; ageMs: number | null }

export function assessStreamTimestamp(timestamp: unknown, receivedAt: number, snapshot: boolean, previous?: number): StreamTimestamp {
  const time = typeof timestamp === 'number' || (typeof timestamp === 'string' && /^\d+$/.test(timestamp))
    ? Number(timestamp) : NaN
  const ageMs = receivedAt - time
  const reason = !Number.isSafeInteger(time) || time <= 0 ? 'malformed'
    : ageMs < -1_000 ? 'future'
    : previous !== undefined && time < previous ? 'out_of_order'
    : ageMs > 10_000 ? 'stale'
    : null
  if (reason === null) return { action: 'accept' as const, time }
  // A dated update older than a quote already accepted for this asset
  // cannot supersede that quote. A stale update newer than it is a gap.
  const action = snapshot && (reason === 'stale' || reason === 'out_of_order') ? 'ignore_snapshot'
    : reason === 'out_of_order' ? 'ignore_older_update'
    : 'market_gap'
  return { action, reason, ageMs: Number.isFinite(ageMs) ? ageMs : null }
}
