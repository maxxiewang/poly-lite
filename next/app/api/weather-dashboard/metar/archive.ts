import { getDatabase } from '@/database/db'
import type { WeatherCity } from '@/app/weather/cities'
import type { MetarRow } from '@/app/weather/metar-temperature'
import { fetchMetarBatch, metarRowsForCity } from './source'

function database() {
  const db = getDatabase()
  db.exec(`CREATE TABLE IF NOT EXISTS metar_day_archive (
    airport TEXT NOT NULL, day TEXT NOT NULL, checked INTEGER NOT NULL, reports TEXT NOT NULL,
    PRIMARY KEY (airport, day)
  )`)
  return db
}

export function readMetar(city: WeatherCity, date: string) {
  const row = database().prepare('SELECT checked, reports FROM metar_day_archive WHERE airport=? AND day=?')
    .get(city.airportCode, date) as { checked: number; reports: string } | undefined
  return { checked: row?.checked ?? null, rows: row ? JSON.parse(row.reports) as MetarRow[] : [] as MetarRow[] }
}

export function saveMetar(city: WeatherCity, date: string, rows: MetarRow[], started: number) {
  const db = database()
  db.transaction(() => {
    const previous = readMetar(city, date)
    const reports = new Map(previous.rows.map(row => [row.observedAtUtc, row]))
    for (const row of rows) {
      const existing = reports.get(row.observedAtUtc)
      if (existing && ((previous.checked ?? 0) > started || (/\bCOR\b/.test(existing.rawText) && !/\bCOR\b/.test(row.rawText)))) continue
      reports.set(row.observedAtUtc, row)
    }
    const sorted = Array.from(reports.values()).sort((a,b) => b.observedAtUtc.localeCompare(a.observedAtUtc))
    db.prepare('INSERT OR REPLACE INTO metar_day_archive VALUES (?, ?, ?, ?)')
      .run(city.airportCode, date, Math.max(previous.checked ?? 0, started), JSON.stringify(sorted))
  }).immediate()
}

const pending = new Map<string, Promise<void>>()
export async function refreshMetar(city: WeatherCity, date: string) {
  const key = city.airportCode + date
  const started = Date.now()
  const cached = readMetar(city, date)
  if (cached.checked && started - cached.checked < 60_000) return cached
  let task = pending.get(key)
  if (!task) {
    task = fetchMetarBatch([city]).then(payload => saveMetar(city, date, metarRowsForCity(payload, city, date), started))
      .finally(() => pending.delete(key))
    pending.set(key, task)
  }
  await task
  return readMetar(city, date)
}
