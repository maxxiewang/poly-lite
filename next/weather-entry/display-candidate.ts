import type { BucketProgress } from './status-types'

const LAST_SEEN_MAX_AGE_MS = 10 * 60_000

export function isNearThreshold(ask: number, threshold: number) {
  return Math.abs(threshold - ask) <= .20 + 1e-9
}

export function displayCandidate(buckets: BucketProgress[], threshold: number, now: number) {
  const waiting = buckets.find(bucket => bucket.reason === 'waiting_history_floor')
  if (waiting) return waiting
  const candidates = buckets.flatMap(bucket => {
    const price = bucket.ask ?? bucket.lastSeenAsk
    if (price == null || !isNearThreshold(price, threshold)) return []
    if (bucket.ask === null && (bucket.lastSeenAt == null || now - bucket.lastSeenAt > LAST_SEEN_MAX_AGE_MS)) return []
    const priority = bucket.reason === 'awaiting_cross' ? 0 : price < threshold ? 1 : 2
    return [{ bucket, priority, distance: Math.abs(threshold - price) }]
  })
  candidates.sort((a, b) => a.distance - b.distance || a.priority - b.priority ||
    Number(a.bucket.ask === null) - Number(b.bucket.ask === null) || b.bucket.samples - a.bucket.samples ||
    a.bucket.label.localeCompare(b.bucket.label))
  return candidates[0]?.bucket ?? null
}
