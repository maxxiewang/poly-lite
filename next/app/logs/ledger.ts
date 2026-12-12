import Database from 'better-sqlite3'
import { statSync } from 'node:fs'

type Leg = { status: string; order_id: string | null; details: string | null }
type Claim = Leg & { signal_id: string; reserved: number; updated_at: string; token: string }
type Gtd = Leg & { shares: number; price: number; expires_at: number }
type Event = { id: number; run_id: string; at: string; event: string; fields: string }

export function readLedger(file: string, keys: string[]) {
  if (!statSync(file, { throwIfNoEntry: false })) return null
  const db = new Database(file, { readonly: true, fileMustExist: true, timeout: 1000 })
  try {
    return db.transaction(() => {
      const claim = db.prepare('SELECT * FROM weather_entry_claims WHERE key=?')
      const gtd = db.prepare('SELECT * FROM weather_entry_gtd WHERE key=?')
      const attempt = db.prepare("SELECT id,run_id,at,event,fields FROM weather_entry_events WHERE city_key=? AND event='dsh_order_attempt' AND run_id=? ORDER BY id DESC LIMIT 1")
      const skipped = db.prepare("SELECT 1 FROM weather_entry_events WHERE city_key=? AND event='gtd_skipped' AND run_id=? LIMIT 1")
      const events = db.prepare('SELECT id,run_id,at,event,fields FROM weather_entry_events WHERE city_key=? ORDER BY at,id')
      return new Map(keys.map(key => {
        const fak = claim.get(key) as Claim | undefined
        return [key, {
          fak, gtd: gtd.get(key) as Gtd | undefined,
          attempt: fak && attempt.get(key, fak.signal_id) as Event | undefined,
          skipped: !!(fak && skipped.get(key, fak.signal_id)),
          events: events.all(key) as Event[],
        }] as const
      }))
    })()
  } finally { db.close() }
}

export function fields(raw?: string | null): Record<string, unknown> {
  try {
    const value = JSON.parse(raw ?? 'null')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch { return {} }
}

export function legStatus(leg: Leg) {
  const d = fields(leg.details)
  if (leg.status === 'unknown') return '结果未知，待核对'
  if (leg.status === 'closed' && typeof d.filledShares === 'number') {
    return d.filledShares === 0 ? '已结束 · 零成交' : `已结束 · 成交 ${d.filledShares} 份`
  }
  if (leg.status === 'rejected' || d.error === 'rejected') return '已拒绝'
  if (d.stage === 'prepare') return '提交前失败'
  return ({ closed:'已结束', acknowledged:'已获回执', claimed:'已登记' })[leg.status as 'closed'|'acknowledged'|'claimed'] ?? leg.status
}
