import type Database from 'better-sqlite3'
import type { LiveRow, Snapshot } from './scan'
import { trialLimits } from './trial-limits'
import settings from './trial.json'
import { valueOfQuote } from './filters'

type Config = typeof settings
type Quote = LiveRow['quotes'][number]
type Picked = {
  game: string
  condition: string
  market: number
  question: string
  predict: string
  poly: string
  at: number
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
  let pending = new Map<string, Picked>()
  return (s: Snapshot): TrialStatus => {
    let quota = ledger.read(s.at)
    const status = (): TrialStatus => ({
      maxTotalUsd,
      minRoiPercent,
      maxPerGame,
      maxRolling24h,
      gameCooldownMs,
      pending: pending.size,
      execution: execution?.status(),
      blockedUntil: quota.until,
      games: Array.from(new Set(s.rows.map((row) => row.slug).filter(Boolean)), quota.gameStatus),
      recent: quota.recent.map((r) => JSON.parse(r.detail)),
    })
    if (quota.until > s.at) {
      pending.clear()
      return status()
    }
    if (s.at - lastAt > 3000 || s.at < lastAt) pending.clear()
    lastAt = s.at
    const next = new Map<string, Picked>()
    const ready: RecordPair[] = []
    const feeds = s.live && [s.live.predict, s.live.poly]
    if (
      s.live &&
      feeds?.every((f) => f.connected > 0 && f.connected === f.connections) &&
      s.at - s.live.catalogAt <= 120000 &&
      s.coverage.complete
    ) {
      for (const row of s.rows) {
        if ((execution || Object.keys(s.errors).length) && !row.auditReady) continue
        if (!row.slug || !row.matched || !row.linked || row.blocked || !row.tokens) continue
        for (const q of row.quotes) {
          const predictAt = row.bookTimes?.predict,
            polyAt = row.bookTimes?.poly[1 - q.i]
          if (
            !predictAt ||
            !polyAt ||
            Math.abs(polyAt - predictAt) > maxSkewMs ||
            s.at < Math.max(polyAt, predictAt) ||
            s.at - Math.min(polyAt, predictAt) > maxBookAgeMs ||
            !q.positive ||
            !(q.total > 0 && q.total <= maxTotalUsd && q.pnl > 0 && valueOfQuote(q, 'roi') >= minRoiPercent)
          )
            continue
          if (!quota.allows(row.slug, row.conditionId)) break
          const key = JSON.stringify([
            row.slug,
            row.id,
            row.conditionId,
            row.tokens,
            row.labels,
            row.question,
            q.i,
            q.q,
          ])
          const current = {
            game: row.slug,
            condition: row.conditionId,
            market: row.id,
            question: row.question,
            predict: row.labels[q.i],
            poly: row.labels[1 - q.i],
            at: s.at,
            quote: q,
          }
          const initial = pending.get(key) ?? current
          const wait = Math.max(minWaitMs, row.delay ?? 0, row.polyDelayMs ?? 0)
          if (Math.min(polyAt, predictAt) >= initial.at + wait)
            ready.push({ initial, confirmed: current, config: limits })
          next.set(key, initial)
        }
      }
    }
    pending = next
    // Pick the best modeled dollar gain inside the budget and ROI floor.
    ready.sort(
      (a, b) => b.confirmed.quote.pnl - a.confirmed.quote.pnl || a.confirmed.market - b.confirmed.market,
    )
    const winner = ready[0]
    if (winner) {
      const { game, condition } = winner.confirmed
      const claim = () =>
        ledger.claim({ at: execution ? Date.now() : s.at, game, condition, detail: JSON.stringify(winner) })
      if (execution) execution.offer(winner, s.rows.find((row) => row.id === winner.confirmed.market)!, claim)
      else claim()
      pending.clear()
      quota = ledger.read(s.at)
    }
    return status()
  }
}
