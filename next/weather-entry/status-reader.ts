import { isAbsolute } from 'node:path'
import { existsSync } from 'node:fs'
import Database from 'better-sqlite3'
import type { DashboardData, EntryEvent, EntryOrder, WorkerStatus } from './status-types'

const empty = { asOf: null, status: null, reservedUsd: 0, orders: [], events: [], hasMoreEvents: false }
type Query = { city?: number; event?: string; before?: number; day?: string; detail?: boolean }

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
    const eventLimit = detailKey ? 20 : 100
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
    const orders = db.prepare(`SELECT key, signal_id AS signalId, status, order_id AS orderId, reserved,
      updated_at AS updatedAt, details FROM weather_entry_claims ${orderWhere} ORDER BY updated_at DESC LIMIT 200`).all(...orderValues) as
      (Omit<EntryOrder, 'details'> & { details: string | null })[]
    const totals = db.prepare('SELECT coalesce(sum(reserved), 0) AS reserved FROM weather_entry_claims').get() as { reserved: number }
    const snapshot = status ? JSON.parse(status.payload) as WorkerStatus : null
    if (snapshot) {
      if (filters.detail && filters.city && filters.day) {
        snapshot.markets = snapshot.markets.filter(market => market.cityId === filters.city && market.day === filters.day)
      } else {
        for (const market of snapshot.markets) delete market.bucketProgress
      }
    }
    return { state: status ? 'ready' : 'waiting', asOf: status?.updated_at ?? null,
      status: snapshot, reservedUsd: totals.reserved,
      orders: orders.map(order => ({ ...order, details: order.details ? JSON.parse(order.details) : null })),
      events: rows.slice(0, eventLimit).map(row => {
        const fields = JSON.parse(row.fields) as EntryEvent['fields']
        if (!detailKey) delete fields.historyFloorEvidence
        return { ...row, fields }
      }),
      hasMoreEvents: rows.length > eventLimit }
  } finally { db.close() }
}
