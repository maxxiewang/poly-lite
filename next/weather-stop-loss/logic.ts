export const ALERT_RULES = { leadCents: 30, leadMinutes: 30, dropCents: 20, dropMinutes: 5 } as const
export const EXIT_PERCENT = 80
export const EXIT_RULES = {
  rapidLeadCents: 20, rapidSeconds: 30, largeLeadCents: 40, largeSeconds: 60,
  slotSeconds: 5, minCoveragePercent: 70, maxGapSeconds: 15,
  inactiveReviewSeconds: 120, eligibleReviewSeconds: 60,
} as const
export type Alert = 'SUSTAINED_LEAD' | 'RAPID_DROP' | 'LARGE_LEAD'
export const MAX_BOOK_AGE_MS = 5_000
export type Book = { ask?: number | null; bidSize?: number; askSize?: number; bid: number | null; tick: number; minSize: number; at: number }
export function parseBook(value: unknown, token: string, now = Date.now()): Book {
  const b = value as { asset_id?: string; timestamp?: string; asks?: { price: string; size: string }[]; bids?: { price: string; size: string }[]; tick_size?: string; min_order_size?: string }
  if (!b || b.asset_id !== token || !Array.isArray(b.bids)) throw new Error('invalid_book')
  const at = Number(b.timestamp), tick = Number(b.tick_size), minSize = Number(b.min_order_size)
  if (!Number.isFinite(at) || now-at > MAX_BOOK_AGE_MS || at > now+1000) throw new Error('stale_book')
  if (![0.1,0.01,0.001,0.0001].includes(tick) || !Number.isFinite(minSize) || minSize <= 0) throw new Error('invalid_market_precision')
  let bid: number | null = null
  for (const level of b.bids) {
    const price = Number(level.price), size = Number(level.size)
    if (!Number.isFinite(price) || price <= 0 || price >= 1 || !Number.isFinite(size) || size <= 0) throw new Error('invalid_bid')
    bid = Math.max(bid ?? 0,price)
  }
  let ask: number | null = null, askSize = 0
  for (const level of b.asks ?? []) {
    const price = Number(level.price), size = Number(level.size)
    if (!(price > 0 && price < 1 && size > 0 && Number.isFinite(size))) throw new Error('invalid_ask')
    if (ask === null || price < ask) { ask = price; askSize = size }
  }
  const bidSize = b.bids.reduce((sum, level) => sum + (Number(level.price) === bid ? Number(level.size) : 0), 0)
  return { ask, bid, bidSize, askSize, tick,minSize,at }
}
export function sellShares(remaining: number, available: number) {
  const cap = Math.max(0,Math.min(remaining,available))
  // A decimal such as 5.10 scales to 509.99999999999994. Never exceed the cap.
  const nearest = Math.round(cap*100)/100
  return nearest <= cap ? nearest : Math.floor(cap*100)/100
}
export function weatherYes(p: { outcome: string; eventSlug: string; size: number }) {
  return p.outcome.toLowerCase() === 'yes' && /^highest-temperature-in-[a-z0-9-]+-on-[a-z]+-\d{1,2}-\d{4}$/.test(p.eventSlug)
    && Number.isFinite(p.size) && p.size > 0.01
}
export function orderId(value: unknown) {
  const r = value as { orderId?: string; orderID?: string } | null
  return r?.orderId || r?.orderID || null
}
