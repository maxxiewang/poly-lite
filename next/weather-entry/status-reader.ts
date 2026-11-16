import { isAbsolute } from 'node:path'
import { existsSync } from 'node:fs'
import Database from 'better-sqlite3'
import type { DashboardData, EntryEvent, EntryOrder, WorkerStatus } from './status-types'

const empty = { asOf: null, status: null, orders: [], events: [], hasMoreEvents: false }
type Query = { city?: number; event?: string; before?: number; day?: string; detail?: boolean; download?: boolean }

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
    const snapshot = status ? JSON.parse(status.payload) as WorkerStatus : null
    if (snapshot) {
      if (filters.detail && filters.city && filters.day) {
        snapshot.markets = snapshot.markets.filter(market => market.cityId === filters.city && market.day === filters.day)
      } else {
        for (const market of snapshot.markets) delete market.bucketProgress
      }
    }
    const coverage = detailKey ? db.prepare(`SELECT min(at) AS earliest,max(at) AS latest,count(*) AS count
      FROM weather_entry_events WHERE city_key=?`).get(detailKey) as {earliest:string|null;latest:string|null;count:number} : undefined
    const serviceRows = detailKey ? db.prepare(`SELECT id,at,run_id AS runId,event,city_key AS cityKey,fields
      FROM weather_entry_events WHERE city_key IS NULL AND event IN
      ('worker_started','worker_stopping','market_stream_gap','market_stream_connected','market_stream_error','status_write_failed','discovery_failed','startup_failed')
      AND run_id IN (SELECT DISTINCT run_id FROM weather_entry_events WHERE city_key=?)
      ORDER BY id DESC LIMIT 100`).all(detailKey) as (Omit<EntryEvent,'fields'> & {fields:string})[] : []
    return { coverage, serviceEvents:serviceRows.map(row=>({...row,fields:JSON.parse(row.fields)})), state: status ? 'ready' : 'waiting', asOf: status?.updated_at ?? null,
      status: snapshot,
      orders: orders.map(order => ({ ...order, details: order.details ? JSON.parse(order.details) : null })),
      events: rows.slice(0, eventLimit).map(row => {
        const fields = JSON.parse(row.fields) as EntryEvent['fields']
        if (!detailKey) delete fields.historyFloorEvidence
        return { ...row, fields }
      }),
      hasMoreEvents: rows.length > eventLimit }
  } finally { db.close() }
}
