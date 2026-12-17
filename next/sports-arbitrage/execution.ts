import type Database from 'better-sqlite3'
import { withinLimits } from './filters'
import type { LiveRow } from './scan'
import { ExecutionTiming } from './timing'
import type { RecordPair } from './trial'

type Side = 'predict' | 'poly'
// true = full fill, false = unconfirmed, empty = proven terminal zero-fill.
export type Verdict = boolean | 'empty'
export type ReceiptContext = {
  account: string
  funder: string
  market: number
  condition: string
  hash: string
  ctf: string
  pid: string
  token: string
  q: number
  prior: string
  gross: string
}
export type Leg = {
  send: () => Promise<string>
  verify: (id: string) => Promise<Verdict>
}
export type Prepared = {
  context?: ReceiptContext
  expires: number
  costCap: number
  predictHash: string
  predict: Leg
  poly: Leg
}
export type Prepare = {
  (pair: RecordPair, row: LiveRow, timing?: ExecutionTiming): Promise<Prepared>
  warmup?: () => Promise<void>
  reconcile?: (ctx: ReceiptContext, side: Side, id: string | null) => Promise<Verdict>
}
export class Blocked extends Error {}
export function requireCheck(value: unknown, reason: string): asserts value {
  if (!value) throw new Blocked(reason)
}
type State = 'empty' | 'sending' | 'review' | 'verified'
type Attempt = {
  at: number
  condition: string
  state: State
  costCap: number
  predictOk: number
  polyOk: number
  predictEmpty: number
  polyEmpty: number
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
  db.transaction(() => {
    const columns = db.pragma('table_info(sports_execution)') as { name: string }[]
    for (const [name, type] of [
      ['context', 'TEXT'],
      ['predictEmpty', 'INTEGER DEFAULT 0'],
      ['polyEmpty', 'INTEGER DEFAULT 0'],
    ]) {
      if (!columns.some((c) => c.name === name))
        db.exec(`ALTER TABLE sports_execution ADD COLUMN ${name} ${type}`)
    }
  }).immediate()
  void prepare.warmup?.().catch(() => console.warn('sports warmup Predict 登录预热失败，下次检查时重试'))
  const unresolved = "state NOT IN ('verified','empty')"
  const locked = () => !!db.prepare('SELECT 1 FROM sports_execution WHERE ' + unresolved + ' LIMIT 1').get()
  let running: Promise<void> | undefined
  let observe: ((row: LiveRow) => void) | undefined
  let message = '等待达标报价'
  function status(): ExecutionStatus {
    const last = db
      .prepare(
        'SELECT at,condition,state,costCap,predictOk,polyOk,predictEmpty,polyEmpty FROM sports_execution ORDER BY at DESC LIMIT 1',
      )
      .get() as Attempt | undefined
    const paused = locked() && (!running || last?.state === 'review')
    return { last, locked: paused, message: paused ? '暂停开仓 · 双边成交未核实，请人工对账' : message }
  }
  function record(condition: string, side: Side, result: Verdict) {
    if (result !== true && result !== 'empty') return
    const column = side + (result === true ? 'Ok' : 'Empty')
    db.prepare(`UPDATE sports_execution SET ${column}=1 WHERE condition=? AND ${unresolved}`).run(condition)
  }

  function finish(condition: string) {
    const row = db
      .prepare('SELECT * FROM sports_execution WHERE condition=? AND ' + unresolved)
      .get(condition) as Attempt | undefined
    if (!row) return 'review'
    const state =
      row.predictOk && row.polyOk && !row.predictEmpty && !row.polyEmpty
        ? 'verified'
        : row.predictEmpty && row.polyEmpty && !row.predictOk && !row.polyOk
          ? 'empty'
          : 'review'
    db.prepare('UPDATE sports_execution SET state=? WHERE condition=? AND ' + unresolved).run(
      state,
      condition,
    )
    message =
      state === 'verified'
        ? '两边足额成交已核对'
        : state === 'empty'
          ? '已确认双边均未成交'
          : '暂停开仓 · 请人工对账'
    const label = (ok: number, empty: number) => (ok ? 'filled' : empty ? 'empty' : 'unknown')
    if (state !== row.state) {
      const log = state === 'review' ? console.warn : console.log
      log(
        'sports execution',
        condition,
        state,
        'Predict',
        label(row.predictOk, row.predictEmpty),
        'Poly',
        label(row.polyOk, row.polyEmpty),
        'sinceReserveMs',
        Date.now() - row.at,
      )
    }
    return state
  }
  let checking: Promise<void> | undefined
  function recheck() {
    if (!prepare.reconcile || running || checking || stop.aborted) return
    const row = db
      .prepare('SELECT * FROM sports_execution WHERE ' + unresolved + ' AND context IS NOT NULL LIMIT 1')
      .get() as
      | (Attempt & {
          context: string
          predictId: string | null
          polyId: string | null
          predictHash: string
        })
      | undefined
    if (!row) return
    const read = prepare.reconcile
    async function inspect(side: Side) {
      if (!row || row[`${side}Ok`] || row[`${side}Empty`]) return
      const ctx = JSON.parse(row.context) as ReceiptContext
      if (ctx.condition !== row.condition || ctx.hash !== row.predictHash) return
      const result = await bounded(read(ctx, side, row[`${side}Id`]), 15000)
      record(row.condition, side, result)
    }
    checking = Promise.allSettled([inspect('predict'), inspect('poly')])
      .then(() => {
        finish(row.condition)
      })
      .catch(() => console.warn('sports execution', row.condition, '对账失败，保持锁定'))
      .finally(() => {
        checking = undefined
      })
  }
  async function execute(pair: RecordPair, row: LiveRow, claim: () => boolean, timing: ExecutionTiming) {
    const { condition, quote } = pair.confirmed
    message = '复核账户、盘口和签名'
    const plan = await bounded(prepare(pair, row, timing), 15000)
    timing.enter('reserve')
    timing.costCap = plan.costCap
    const cap = plan.costCap
    requireCheck(withinLimits(quote.q, cap, pair.config), '签名成本超预算或收益不足')
    const reserved = db
      .transaction(() => {
        if (locked() || !claim()) return false
        db.prepare(
          "INSERT INTO sports_execution(condition,at,state,costCap,predictHash,context) VALUES(?,?,'sending',?,?,?)",
        ).run(
          condition,
          Date.now(),
          cap,
          plan.predictHash,
          plan.context ? JSON.stringify(plan.context) : null,
        )
        requireCheck(!stop.aborted && Date.now() < plan.expires && current(pair, row), '信号已变化或过期')
        return true
      })
      .immediate()
    if (!reserved) {
      message = '次数或冷却限制'
      return 'limited'
    }
    requireCheck(!stop.aborted && Date.now() < plan.expires, '登记后报价过期，请核对')
    timing.enter('submit')
    message = '已登记 · 等待双边成交核对'
    async function submit(side: 'predict' | 'poly') {
      const leg = plan[side]
      timing.mark(side + 'SendAt')
      timing.legs[side] = 'send_error'
      const id = await timing.measure(side + 'Post', () => bounded(leg.send(), 20000))
      requireCheck(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(id), '无有效订单号')
      timing.mark(side + 'ReceiptAt')
      timing.legs[side] = 'receipt_error'
      db.prepare(`UPDATE sports_execution SET ${side}Id=? WHERE condition=?`).run(id, condition)
      timing.legs[side] = 'verify_error'
      const verdict = await timing.measure(side + 'Verify', () => bounded(leg.verify(id), 35000))
      timing.legs[side] = verdict === true ? 'filled' : verdict === 'empty' ? 'empty' : 'unknown'
      record(condition, side, verdict)
    }
    const outcomes = await Promise.allSettled([submit('predict'), submit('poly')])
    outcomes.forEach((outcome, i) => {
      if (outcome.status === 'rejected') {
        const reason = outcome.reason instanceof Blocked ? outcome.reason.message : '回执或核对异常'
        console.warn('sports execution', condition, i === 0 ? 'Predict' : 'Poly', reason)
      }
    })
    return finish(condition)
  }
  const nextCheck = new Map<string, number>()
  function offer(pair: RecordPair, row: LiveRow, claim: () => boolean) {
    if (running || locked() || stop.aborted) return
    // Check the first tick immediately. Bound repeated preflight requests on a hot market.
    const now = Date.now()
    if ((nextCheck.get(row.conditionId) ?? 0) > now) return
    for (const [id, until] of Array.from(nextCheck)) if (until <= now) nextCheck.delete(id)
    nextCheck.set(row.conditionId, now + pair.config.minWaitMs)
    const timing = new ExecutionTiming(pair.confirmed)
    observe = (next) => timing.observe(next, pair.config)
    running = execute(pair, row, claim, timing)
      .then((result) => timing.report(result))
      .catch((err) => {
        message = err instanceof Blocked ? err.message : '实盘检查失败，未确认成交'
        timing.report(Object.keys(timing.legs).length ? 'review' : 'blocked', message)
        console.warn('sports execution', pair.confirmed.condition, message)
      })
      .finally(() => {
        observe = undefined
        running = undefined
      })
  }
  return {
    offer,
    observe: (row: LiveRow) => observe?.(row),
    status,
    recheck,
    drain: async () => {
      await Promise.all([running, checking])
    },
  }
}
export type Execution = ReturnType<typeof createExecution>
