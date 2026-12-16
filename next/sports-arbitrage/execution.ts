import type Database from 'better-sqlite3'
import type { LiveRow } from './scan'
import type { RecordPair } from './trial'

export type Leg = {
  send: () => Promise<string>
  verify: (id: string) => Promise<boolean>
}
export type Prepared = {
  expires: number
  costCap: number
  predictHash: string
  predict: Leg
  poly: Leg
}
export type Prepare = (pair: RecordPair, row: LiveRow) => Promise<Prepared>
export class Blocked extends Error {}
export function requireCheck(value: unknown, reason: string): asserts value {
  if (!value) throw new Blocked(reason)
}
type State = 'sending' | 'review' | 'verified'
type Attempt = {
  at: number
  condition: string
  state: State
  costCap: number
  predictOk: number
  polyOk: number
}
export type ExecutionStatus = { message: string; locked: boolean; last?: Attempt }

async function bounded<T>(promise: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Blocked('请求超时')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

// Every POST has a durable reservation. An interrupted submission deliberately
// remains locked even after a restart: no replay of possibly accepted orders.
export function createExecution(
  db: Database.Database,
  prepare: Prepare,
  stop: AbortSignal,
  current: (signal: RecordPair, row: LiveRow) => boolean,
) {
  db.pragma('synchronous = FULL')
  db.exec(`CREATE TABLE IF NOT EXISTS sports_execution(
    condition TEXT PRIMARY KEY,at INTEGER NOT NULL,state TEXT NOT NULL,costCap REAL NOT NULL,
    predictHash TEXT NOT NULL,predictId TEXT,polyId TEXT,predictOk INTEGER DEFAULT 0,polyOk INTEGER DEFAULT 0
  )`)
  const locked = () => !!db.prepare("SELECT 1 FROM sports_execution WHERE state!='verified' LIMIT 1").get()
  let running: Promise<void> | undefined
  let message = '等待达标报价'
  function status(): ExecutionStatus {
    const last = db
      .prepare(
        'SELECT at,condition,state,costCap,predictOk,polyOk FROM sports_execution ORDER BY at DESC LIMIT 1',
      )
      .get() as Attempt | undefined
    const paused = locked() && !running
    return { last, locked: paused, message: paused ? '暂停开仓 · 双边成交未核实，请人工对账' : message }
  }
  async function execute(pair: RecordPair, row: LiveRow, claim: () => boolean) {
    const { condition, quote } = pair.confirmed
    const { maxTotalUsd, minRoiPercent } = pair.config
    message = '复核账户、盘口和签名'
    const plan = await bounded(prepare(pair, row), 15000)
    const cap = plan.costCap
    requireCheck(
      cap > 0 && cap <= maxTotalUsd && quote.q >= cap * (1 + minRoiPercent / 100),
      '签名成本超预算或收益不足',
    )
    const reserved = db
      .transaction(() => {
        if (locked() || !claim()) return false
        db.prepare(
          "INSERT INTO sports_execution(condition,at,state,costCap,predictHash) VALUES(?,?,'sending',?,?)",
        ).run(condition, Date.now(), cap, plan.predictHash)
        requireCheck(!stop.aborted && Date.now() < plan.expires && current(pair, row), '信号已变化或过期')
        return true
      })
      .immediate()
    if (!reserved) {
      message = '次数或冷却限制'
      return
    }
    requireCheck(!stop.aborted && Date.now() < plan.expires, '登记后报价过期，请核对')
    message = '已登记 · 等待双边成交核对'
    async function submit(side: 'predict' | 'poly') {
      const leg = plan[side]
      const id = await bounded(leg.send(), 20000)
      requireCheck(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(id), '无有效订单号')
      db.prepare(`UPDATE sports_execution SET ${side}Id=? WHERE condition=?`).run(id, condition)
      const ok = await bounded(leg.verify(id), 35000)
      if (ok) db.prepare(`UPDATE sports_execution SET ${side}Ok=1 WHERE condition=?`).run(condition)
      return ok
    }
    const results = await Promise.allSettled([submit('predict'), submit('poly')])
    const ok = results.every((r) => r.status === 'fulfilled' && r.value === true)
    db.prepare('UPDATE sports_execution SET state=? WHERE condition=?').run(
      ok ? 'verified' : 'review',
      condition,
    )
    message = ok ? '两边足额成交已核对' : '暂停开仓 · 请人工对账'
    console.log('sports execution', condition, ok ? 'verified' : 'review')
  }
  function offer(pair: RecordPair, row: LiveRow, claim: () => boolean) {
    if (running || locked() || stop.aborted) return
    running = execute(pair, row, claim)
      .catch((err) => {
        message = err instanceof Blocked ? err.message : '实盘检查失败，未确认成交'
        console.warn('sports execution', pair.confirmed.condition, message)
      })
      .finally(() => {
        running = undefined
      })
  }
  return {
    offer,
    status,
    drain: async () => {
      await running
    },
  }
}
export type Execution = ReturnType<typeof createExecution>
