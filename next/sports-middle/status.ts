import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const STATE_DIR = resolve(process.cwd(), 'sports-middle/state')
export const PAUSE_FILE = resolve(STATE_DIR, 'paused.json')
const STATUS_FILE = resolve(STATE_DIR, 'status.json')

export type SportsMiddleStatus = {
  mode: 'scanning' | 'paused' | 'error'
  updatedAt: string
  pid?: number
  checkedAt?: string
  events?: number
  logicalPairs?: number
  pricedPairs?: number
  eligibleCount?: number
  games?: Array<{ eventSlug: string; title: string; logicalPairs: number;
    totalPairs?: number; spreadPairs?: number }>
  candidates?: Array<{ quoteLegs?: import('./core').PairQuote['legs']; allInCost?: number; pairId: string; eventSlug: string; kind: string; middle: number;
    middleRange?: [number, number];
    legs: [string, string]; marketIds: [string, string]; prices: [number, number]; cappedAllInCost: number }>
  message?: string
}

export function readStatus(): SportsMiddleStatus | null {
  try { return JSON.parse(readFileSync(STATUS_FILE, 'utf8')) as SportsMiddleStatus }
  catch { return null }
}

export function writeStatus(patch: Omit<Partial<SportsMiddleStatus>, 'updatedAt'> & Pick<SportsMiddleStatus, 'mode'>) {
  mkdirSync(STATE_DIR, { recursive: true })
  const data = { ...readStatus(), ...patch, pid: process.pid, updatedAt: new Date().toISOString() }
  const temporary = `${STATUS_FILE}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify(data, null, 2), { mode: 0o600 })
  renameSync(temporary, STATUS_FILE)
}

export type TradeSummary = { pairId?: string; status?: string; fills?: [number, number];
  orderIds?: [string | null, string | null]; unwindOrderId?: string | null; reason?: string; modifiedAt: string }

export function readDashboardState() {
  const status = readStatus()
  const updated = status ? Date.parse(status.updatedAt) : NaN
  let processAlive = false
  if (status?.pid && Number.isInteger(status.pid)) {
    try { process.kill(status.pid, 0); processAlive = true } catch { /* worker process is gone */ }
  }
  const workerOnline = processAlive && Number.isFinite(updated) && Date.now() - updated < 90_000
  let paused = false
  try { paused = existsSync(PAUSE_FILE) } catch { /* no state directory */ }
  let recentTrades: TradeSummary[] = []
  try {
    recentTrades = readdirSync(STATE_DIR).filter(name => /^[a-f0-9]{64}\.json$/.test(name))
      .map(name => ({ name, modifiedAt: statSync(resolve(STATE_DIR, name)).mtime.toISOString() }))
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).slice(0, 20)
      .map(item => {
        try {
          const row = JSON.parse(readFileSync(resolve(STATE_DIR, item.name), 'utf8')) as Omit<TradeSummary, 'modifiedAt'>
          return { pairId: row.pairId, status: row.status, fills: row.fills, orderIds: row.orderIds,
            unwindOrderId: row.unwindOrderId, reason: row.reason, modifiedAt: item.modifiedAt }
        } catch { return { status: 'unreadable', modifiedAt: item.modifiedAt } }
      })
  } catch { /* no state directory */ }
  return { status, workerOnline, paused, recentTrades }
}
