import type Database from 'better-sqlite3'
import { hostname } from 'node:os'
/** Same-host process lock has no time-based expiry: a stalled seller cannot lose ownership mid-POST. */
export function claimStopProcess(db: Database.Database, wallet: string, pid = process.pid, host = hostname(), alive = (other: number) => {
  try { process.kill(other,0); return true } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH' }
}) {
  db.exec('CREATE TABLE IF NOT EXISTS weather_stop_process (wallet TEXT PRIMARY KEY, host TEXT NOT NULL, pid INTEGER NOT NULL)')
  db.transaction(() => {
    const old = db.prepare('SELECT host,pid FROM weather_stop_process WHERE wallet=?').get(wallet) as { host: string; pid: number } | undefined
    if (old && (old.host !== host || alive(old.pid))) throw new Error('weather_stop_process_already_running')
    db.prepare('INSERT OR REPLACE INTO weather_stop_process VALUES (?,?,?)').run(wallet,host,pid)
  }).immediate()
}
