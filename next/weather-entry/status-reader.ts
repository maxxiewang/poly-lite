import { isAbsolute } from 'node:path'
import { existsSync } from 'node:fs'
import Database from 'better-sqlite3'
import { candidates } from './markets'
import type { DashboardData, EntryEvent, EntryOrder, MechanicalSignal, WorkerStatus } from './status-types'

const empty = { asOf: null, status: null, orders: [], events: [], hasMoreEvents: false }
type Query = { city?: number; event?: string; before?: number; day?: string; detail?: boolean; download?: boolean; summary?: boolean }

function mechanicalSignals(db: Database.Database, keys: Set<string>) {
  const tableExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'weather_entry_signals'").get()
  const recorded = tableExists ? db.prepare('SELECT payload FROM weather_entry_signals WHERE city_key = ?').pluck() : undefined
  const legacy = db.prepare(`SELECT e.at, e.fields FROM weather_entry_claims c JOIN weather_entry_events e ON e.city_key = c.key
    WHERE c.key = ? AND c.signal_id = 'weather-floor65:' || c.key
      AND e.event = 'pre_submit' AND json_extract(e.fields, '$.reason') = 'ready'
      AND json_extract(e.fields, '$.signalId') = c.signal_id
      AND json_extract(e.fields, '$.token') = c.token
    ORDER BY e.id LIMIT 1`)
  const result: Record<string, MechanicalSignal> = {}
  for (const key of Array.from(keys)) {
    const payload = recorded?.get(key) as string | undefined
    const previous = payload ? undefined : legacy.get(key) as { at: string; fields: string } | undefined
    const evidence = payload ?? previous?.fields
    if (!evidence) continue
    const fields = JSON.parse(evidence) as Record<string, unknown>
    const at = previous?.at ?? fields.at
    if (typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || typeof fields.bucket !== 'string') continue
    result[key] = { at, bucket: fields.bucket, source: previous ? 'legacy_book_check' : 'signal',
      bestAsk: typeof fields.bestAsk === 'number' ? fields.bestAsk : undefined,
      bestBid: typeof fields.bestBid === 'number' ? fields.bestBid : undefined,
      spreadCents: typeof fields.spreadCents === 'number' ? fields.spreadCents : undefined,
      historyMinimum: typeof fields.historyMinimum === 'number' ? fields.historyMinimum : undefined }
  }
  return result
}

export function readDashboard(filename: string | undefined, filters: Query = {}): DashboardData {
  if (!filename || !isAbsolute(filename)) return { ...empty, state: 'unconfigured' }
  if (!existsSync(filename)) return { ...empty, state: 'waiting' }
  const db = new Database(filename, { readonly: true, fileMustExist: true, timeout: 1000 })
  try {
    const tables = db.prepare("SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('weather_entry_claims', 'weather_entry_events', 'weather_entry_worker_status')").get() as { count: number }
    if (tables.count !== 3) return { ...empty, state: 'waiting' }
    const status = db.prepare('SELECT updated_at, payload FROM weather_entry_worker_status WHERE singleton = 1').get() as
      { updated_at: string; payload: string } | undefined
    const detailKey = filters.detail && filters.city && filters.day ? `${filters.city}:${filters.day}` : undefined
    const snapshot = status ? JSON.parse(status.payload) as WorkerStatus : null
    if (snapshot) {
      if (detailKey) {
        snapshot.markets = snapshot.markets.filter(market => market.cityId === filters.city && market.day === filters.day)
      } else {
        for (const market of snapshot.markets) delete market.bucketProgress
      }
    }
    const signalKeys = new Set(candidates().filter(({ city }) => !filters.city || city.id === filters.city)
      .map(({ city, day }) => `${city.id}:${filters.day ?? day}`))
    for (const market of snapshot?.markets ?? []) {
      if ((!filters.city || market.cityId === filters.city) && (!filters.day || market.day === filters.day)) signalKeys.add(market.key)
    }
    const summary = { state: status ? 'ready' as const : 'waiting' as const, asOf: status?.updated_at ?? null,
      status: snapshot, mechanicalSignals: mechanicalSignals(db, signalKeys) }
    if (filters.summary && !detailKey) return { ...empty, ...summary }
    const conditions: string[] = []
    const values: (number | string)[] = []
    if (detailKey) { conditions.push('city_key = ?'); values.push(detailKey) }
    else {
      if (filters.city) { conditions.push('city_key LIKE ?'); values.push(`${filters.city}:%`) }
      if (filters.day) { conditions.push('city_key LIKE ?'); values.push(`%:${filters.day}`) }
    }
    if (filters.event) { conditions.push('event = ?'); values.push(filters.event) }
    if (filters.before) { conditions.push('id < ?'); values.push(filters.before) }
    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''
    const eventLimit = filters.download && detailKey ? 20000 : 100
    const rows = db.prepare(`SELECT id, at, run_id AS runId, event, city_key AS cityKey, fields
      FROM weather_entry_events ${where} ORDER BY id DESC LIMIT ?`).all(...values, eventLimit + 1) as
      (Omit<EntryEvent, 'fields'> & { fields: string })[]
    const orderConditions: string[] = []
    const orderValues: string[] = []
    if (detailKey) { orderConditions.push('key = ?'); orderValues.push(detailKey) }
    else {
      if (filters.city) { orderConditions.push('key LIKE ?'); orderValues.push(`${filters.city}:%`) }
      if (filters.day) { orderConditions.push('key LIKE ?'); orderValues.push(`%:${filters.day}`) }
    }
    const orderWhere = orderConditions.length ? 'WHERE ' + orderConditions.join(' AND ') : ''
    const orders = db.prepare(`SELECT key, signal_id AS signalId, status, order_id AS orderId, reserved AS maxSpendUsd,
      updated_at AS updatedAt, details FROM weather_entry_claims ${orderWhere} ORDER BY updated_at DESC LIMIT 200`).all(...orderValues) as
      (Omit<EntryOrder, 'details'> & { details: string | null })[]
    const gtdQuery = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='weather_entry_gtd'").get()
      ? db.prepare('SELECT price, shares, expires_at AS expiresAt, status, order_id AS orderId, details FROM weather_entry_gtd WHERE key=?')
      : undefined
    for (const order of orders) {
      const leg = gtdQuery?.get(order.key) as (Omit<NonNullable<EntryOrder['gtd']>, 'details'> & { details: string | null }) | undefined
      if (leg) order.gtd = { ...leg, details: leg.details ? JSON.parse(leg.details) : null }
    }
    const coverage = detailKey ? db.prepare(`SELECT min(at) AS earliest,max(at) AS latest,count(*) AS count
      FROM weather_entry_events WHERE city_key=?`).get(detailKey) as {earliest:string|null;latest:string|null;count:number} : undefined
    const serviceRows = detailKey ? db.prepare(`SELECT id,at,run_id AS runId,event,city_key AS cityKey,fields
      FROM weather_entry_events WHERE city_key IS NULL AND event IN
      ('worker_started','worker_stopping','market_stream_gap','market_stream_connected','market_stream_error','status_write_failed','discovery_failed','startup_failed')
      AND run_id IN (SELECT DISTINCT run_id FROM weather_entry_events WHERE city_key=?)
      ORDER BY id DESC LIMIT 100`).all(detailKey) as (Omit<EntryEvent,'fields'> & {fields:string})[] : []
    return { ...summary, coverage, serviceEvents: serviceRows.map(row => ({ ...row, fields: JSON.parse(row.fields) })),
      orders: orders.map(order => ({ ...order, details: order.details ? JSON.parse(order.details) : null })),
      events: rows.slice(0, eventLimit).map(row => {
        const fields = JSON.parse(row.fields) as EntryEvent['fields']
        if (!detailKey) delete fields.historyFloorEvidence
        return { ...row, fields }
      }),
      hasMoreEvents: rows.length > eventLimit }
  } finally { db.close() }
}
