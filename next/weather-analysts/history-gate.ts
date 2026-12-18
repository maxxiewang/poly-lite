import { historicalWindow, HISTORY_MAX_AGE_MS, type HistoryPoint } from '../weather-entry/price-history'
import type { EntryCondition } from '../weather-entry/condition-status'

export const DSH_HISTORY_MINUTES = 30
export const DSH_HISTORY_FLOOR = 0.65
export const DSH_HISTORY_RULE = 'DSH 强制：前30分钟全部 > 65¢'
const HISTORY_CACHE_MS = 120_000

export function dshHistoryQueryCoversTime(endSeconds: number, asOf: number) {
  // The price-history adapter timestamps each minute at its last second and excludes the query end.
  const lastCompletedBucketEnd = Math.floor((asOf - 59_001) / 60_000) * 60 + 59
  return lastCompletedBucketEnd < endSeconds
}

/** The independent DSH gate uses the same as-of minute coverage as mechanical entry, with a strict floor and a shorter window. */
export function dshHistoryGate(points: readonly HistoryPoint[] | null, asOf: number, fetchedAt: number | null, issue?: string) {
  const window = points && fetchedAt !== null ? historicalWindow(points, asOf, fetchedAt, undefined, DSH_HISTORY_MINUTES * 60_000) : null
  const coveredMinutes = window?.samples ?? 0
  const minimum = window?.minimum ?? null
  const minimumCents = minimum === null ? null : Number((minimum * 100).toFixed(4))
  const latestAt = window?.newestAt ?? null
  const fresh = fetchedAt !== null && asOf - fetchedAt <= HISTORY_CACHE_MS
    && latestAt !== null && asOf - latestAt <= HISTORY_MAX_AGE_MS
  const state: EntryCondition['state'] = issue || !fresh || coveredMinutes !== DSH_HISTORY_MINUTES || minimum === null
    ? 'unknown' : minimum > DSH_HISTORY_FLOOR ? 'pass' : 'fail'
  const detail = issue ?? `有效 ${coveredMinutes}/${DSH_HISTORY_MINUTES}，最低 ${minimumCents === null ? '—' : `${minimumCents}¢`}${fresh ? '' : '，历史缺失或过期'}`
  return {
    name: '② 历史底线', rule: DSH_HISTORY_RULE, state, detail,
    coveredMinutes, minimumCents, newestAt: latestAt === null ? null : new Date(latestAt).toISOString(),
    historyAsOf: new Date(asOf).toISOString(), checkedAt: fetchedAt === null ? null : new Date(fetchedAt).toISOString(),
  }
}

export type DshHistoryGate = ReturnType<typeof dshHistoryGate>

export function dshHistoryGateFresh(gate: DshHistoryGate, now: number) {
  const checkedAt = gate.checkedAt === null ? NaN : Date.parse(gate.checkedAt)
  const newestAt = gate.newestAt === null ? NaN : Date.parse(gate.newestAt)
  return checkedAt <= now && newestAt < now && now - checkedAt <= HISTORY_CACHE_MS && now - newestAt <= HISTORY_MAX_AGE_MS
}
