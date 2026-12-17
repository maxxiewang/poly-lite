import type { Period, Opportunity } from '@/sports-arbitrage/archive'
import type { Review } from './review'

// An order for the same condition can belong to another direction, size or price interval.
export function receiptFor(p: Period, review: Review | null) {
  const r = review?.receipts?.find(
    (r) =>
      r.condition === p.market.conditionId &&
      r.market === p.market.id &&
      r.side === p.first.i &&
      r.size === p.first.q &&
      r.confirmedAt >= p.firstAt &&
      (p.endAt != null ? r.confirmedAt < p.endAt : r.confirmedAt <= p.lastAt),
  )
  if (!r) return null
  if (r.state === 'verified' && r.predictOk === 1 && r.polyOk === 1 && !r.predictEmpty && !r.polyEmpty)
    return '双边足额成交'
  if (r.state === 'empty' && r.predictEmpty && r.polyEmpty && !r.predictOk && !r.polyOk) return '双边未成交'
  if (r.predictOk && r.polyEmpty) return '仅 Predict 成交'
  if (r.polyOk && r.predictEmpty) return '仅 Poly 成交'
  return '成交待核实'
}

// A grouped opportunity can include multiple sizes. Only its matched live size passed preflight.
export function reviewCounts(items: Opportunity[], review: Review) {
  let checked = 0
  let filled = 0
  for (const item of items) {
    const receipts = item.periods.map((p) => receiptFor(p, review))
    if (receipts.some(Boolean)) checked++
    if (receipts.includes('双边足额成交')) filled++
  }
  return { checked, filled }
}
