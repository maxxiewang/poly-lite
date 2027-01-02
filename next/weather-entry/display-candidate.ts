import type { BucketProgress, WatchedCityDay, WorkerStatus } from './status-types'
import { FLOOR } from './strategy'
import { entryConditions } from './condition-status'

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

export function marketWatchLight(market: WatchedCityDay | null, status: WorkerStatus | null | undefined, unavailable: boolean):
  { color: 'green' | 'yellow' | 'red' | 'gray'; label: string } {
  const decision = market?.decision
  if (decision?.event === 'order_result_unknown' || decision?.event === 'reconcile_failed' ||
    decision?.event === 'reconcile_manual_review' || (decision?.event === 'order_reconciled' && decision.reason === 'pending')) {
    return { color: 'yellow', label: '成交待核对' }
  }
  if (decision?.event === 'order_acknowledged') return { color: 'gray', label: '等待对账' }
  if (decision?.event === 'order_queued' || (decision?.event === 'order_claim' && decision.reason === 'claimed')) {
    return { color: 'gray', label: '执行中' }
  }
  if (market?.consumed || market?.outcome === 'summarized' ||
    (decision?.event === 'order_reconciled' && ['full', 'partial', 'zero'].includes(decision.reason ?? ''))) {
    return { color: 'red', label: '本日结束' }
  }
  if (unavailable || status?.phase === 'blocked' || status?.phase === 'stopped') return { color: 'yellow', label: '任务状态异常' }
  if (!status || status.phase === 'starting') return { color: 'gray', label: '等待任务启动' }
  if (!market) return { color: 'yellow', label: '未发现市场' }
  if (!market.accepting) return { color: 'gray', label: '等待开放' }
  if (!status.connected) return { color: 'yellow', label: '行情未连接' }
  if (!market.quotedCount) return { color: 'yellow', label: '等待有效报价' }

  const candidate = market.closest
  if (!candidate) return { color: 'gray', label: '盯盘中' }
  if (candidate.ask === null) return { color: 'yellow', label: '等待实时报价' }
  if (candidate.samples !== (candidate.minutes ?? 60) || candidate.minimum === null) return { color: 'yellow', label: '历史价不足' }
  if (candidate.minimum < FLOOR) return { color: 'yellow', label: '历史价未达标' }
  if (status.maxPrice !== null && Math.max(candidate.ask, market.threshold) >= status.maxPrice) {
    return { color: 'yellow', label: '买价超限' }
  }
  if (candidate.ask >= market.threshold && decision?.bucket === candidate.label &&
    (decision.event === 'execution_skipped' || (decision.event === 'pre_submit' && decision.reason !== 'ready'))) {
    return { color: 'yellow', label: decision.reason === 'bid_at_or_below_60' ? '等待买一恢复' : decision.reason === 'spread_above_cap' ? '等待价差收窄' : decision.reason === 'ask_above_cap' ? '等待价格回落' : '等待条件复查' }
  }
  if (candidate.ask < market.threshold) return { color: 'yellow', label: '卖一未达门槛' }
  const checks = entryConditions(candidate, market.threshold, status.maxPrice, status.maxSpreadCents, Date.now())
  if (checks[3].state === 'fail') return { color: 'yellow', label: '等待买一恢复' }
  if (checks[4].state === 'fail') return { color: 'yellow', label: '价差不合格' }
  if (checks.some(check => check.state !== 'pass')) return { color: 'yellow', label: '等待条件复查' }
  return { color: 'green', label: '五项通过，待复查' }
}
