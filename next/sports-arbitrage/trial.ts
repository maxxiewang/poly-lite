import type Database from 'better-sqlite3'
import { scannablePair } from './books'
import type { LiveRow, Snapshot } from './scan'
import { trialLimits } from './trial-limits'
import settings from './trial.json'
import { withinLimits, conservativeLabel, roiLabel } from './filters'

type Config = Omit<typeof settings, 'workerEnabled'>
type Quote = LiveRow['quotes'][number]
type Picked = {
  game: string
  condition: string
  market: number
  question: string
  predict: string
  poly: string
  at: number
  observedAt?: number
  quote: Quote
}
export type RecordPair = { initial: Picked; confirmed: Picked; config: Config }
export type TrialStatus = {
  execution?: import('./execution').ExecutionStatus
  maxRolling24h: number
  maxPerGame: number
  gameCooldownMs: number
  blockedUntil: number
  games: { game: string; count: number; until: number }[]
  recent: RecordPair[]
  maxTotalUsd: number
  minRoiPercent: number
  pending: number
}

export function createTrial(
  db: Database.Database,
  config: Config = settings,
  execution?: import('./execution').Execution,
) {
  const {
    mode,
    maxPerGame,
    maxRolling24h,
    gameCooldownMs,
    globalCooldownMs,
    maxTotalUsd,
    minRoiPercent,
    minWaitMs,
    maxBookAgeMs,
    maxSkewMs,
  } = config
  if (
    mode !== (execution ? 'live' : 'paper') ||
    ![maxTotalUsd, minRoiPercent, minWaitMs, maxBookAgeMs, maxSkewMs].every(
      (x) => Number.isFinite(x) && x > 0,
    )
  )
    throw Error('Invalid trial configuration')
  const limits = {
    mode,
    maxPerGame,
    maxRolling24h,
    gameCooldownMs,
    globalCooldownMs,
    maxTotalUsd,
    minRoiPercent,
    minWaitMs,
    maxBookAgeMs,
    maxSkewMs,
  }
  const ledger = trialLimits(db, limits, !!execution)
  let lastAt = 0
  let lastSkip = -Infinity
  let pending = new Map<string, Picked>()
  function status(s: Snapshot): TrialStatus {
    const quota = ledger.read(s.at)
    return {
      maxTotalUsd,
      minRoiPercent,
      maxRolling24h,
      maxPerGame,
      gameCooldownMs,
      pending: pending.size,
      execution: execution?.status(),
      blockedUntil: quota.until,
      games: Array.from(new Set(s.rows.map((row) => row.slug).filter(Boolean)), quota.gameStatus),
      recent: quota.recent.map((r) => JSON.parse(r.detail)),
    }
  }
  function evaluate(s: Snapshot, partial: boolean, observeOnly = false) {
    const quota = ledger.read(s.at)
    if (quota.until > s.at) {
      pending.clear()
      return
    }
    if (s.at - lastAt > 3000 || s.at < lastAt) pending.clear()
    lastAt = s.at
    const next = new Map<string, Picked>()
    const ready: RecordPair[] = []
    const feeds = s.live && [s.live.predict, s.live.poly]
    if (
      s.live &&
      feeds?.every((f) => f.connected > 0) &&
      s.at - s.live.catalogAt <= 120000 &&
      s.coverage.complete
    ) {
      // LiveMarkets validates each subscription. An unrelated shard may be reconnecting.
      if (partial) {
        pending.forEach((value, key) => {
          if (value.market !== s.rows[0].id) next.set(key, value)
        })
      }
      for (const row of s.rows) {
        if (row.streamCatalogAt == null && feeds.some((f) => f.connected !== f.connections)) continue
        if ((execution || Object.keys(s.errors).length) && !row.auditReady) continue
        if (!row.slug || !row.matched || !row.linked || row.blocked || !row.tokens) continue
        for (const q of row.quotes) {
          const predictAt = row.bookTimes?.predict,
            polyAt = row.bookTimes?.poly[1 - q.i]
          if (
            !scannablePair(row, q.i, s.at, limits) ||
            !predictAt ||
            !polyAt ||
            !q.positive ||
            !withinLimits(q.q, q.costCap, limits)
          )
            continue
          if (!quota.allows(row.slug, row.conditionId)) break
          const key = JSON.stringify([
            row.slug,
            row.id,
            row.conditionId,
            row.tokens,
            row.labels,
            row.polyOutcomes,
            row.predictTokens,
            row.protocol,
            row.bps,
            row.polyFees,
            row.delay,
            row.polyDelayMs,
            row.question,
            q.i,
            q.q,
          ])
          const current = {
            game: row.slug,
            condition: row.conditionId,
            market: row.id,
            question: row.question,
            predict: (row.directions ?? row.labels)[q.i],
            poly: (row.directions ?? row.labels)[1 - q.i],
            at: s.at,
            // The archived WS event can precede trial dispatch by a few milliseconds.
            observedAt: partial && execution ? row.observedAt : undefined,
            quote: q,
          }
          const initial = pending.get(key) ?? current
          const wait = Math.max(minWaitMs, row.delay ?? 0, row.polyDelayMs ?? 0)
          // Live execution always refetches both books. Paper has no broker, so still sample again.
          const stream = row.streamCatalogAt != null
          const confirmed = stream
            ? execution
              ? partial
              : s.at >= initial.at + wait
            : Math.min(polyAt, predictAt) >= initial.at + wait
          if (!observeOnly && confirmed) ready.push({ initial, confirmed: current, config: limits })
          if (!observeOnly || pending.has(key)) next.set(key, initial)
        }
      }
    }
    pending = next
    const profit = ({ confirmed: { quote } }: RecordPair) => quote.q - quote.costCap!
    ready.sort((a, b) => profit(b) - profit(a) || a.confirmed.market - b.confirmed.market)
    const winner = ready[0]
    if (winner) {
      const { game, condition } = winner.confirmed
      const claim = () =>
        ledger.claim({ at: execution ? Date.now() : s.at, game, condition, detail: JSON.stringify(winner) })
      if (execution) execution.offer(winner, s.rows.find((row) => row.id === winner.confirmed.market)!, claim)
      else claim()
      pending.clear()
    }
  }
  return Object.assign(
    (s: Snapshot) => {
      evaluate(s, false)
      return status(s)
    },
    {
      report(s: Snapshot) {
        // Retire stale/invalid signals without allowing the dashboard timer to submit.
        evaluate(s, false, true)
        return status(s)
      },
      update(s: Snapshot, row: LiveRow) {
        if (!row.quotes.some((q) => q.positive && withinLimits(q.q, q.costCap, limits))) {
          // Sample only opportunities rejected by the stricter cap, never log every WS tick.
          if (execution && s.at - lastSkip >= 30000) {
            const rejected = row.quotes.find((q) => q.positive && withinLimits(q.q, q.total, limits))
            if (rejected) {
              lastSkip = s.at
              console.log(
                'sports skip',
                row.conditionId,
                '净份',
                rejected.q,
                '预计',
                roiLabel(rejected),
                '保守',
                conservativeLabel(rejected),
                '成本上限',
                rejected.costCap?.toFixed(6) ?? '不可核算',
              )
            }
          }
          if (!pending.size) return
        }
        evaluate({ ...s, rows: [row] }, true)
      },
    },
  )
}
