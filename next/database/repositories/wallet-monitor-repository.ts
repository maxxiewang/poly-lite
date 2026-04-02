import getDatabase from '../db'

export interface WalletMonitorState {
  address: string
  last_check_at: number
  updated_at: string
}

let tablesInitialized = false

export class WalletMonitorRepository {
  ensureTables() {
    if (tablesInitialized) return
    tablesInitialized = true
    const db = getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS wallet_monitor_state (
        address TEXT PRIMARY KEY,
        last_check_at INTEGER DEFAULT 0,
        updated_at TEXT DEFAULT (datetime('now'))
      )
    `)
  }

  getState(address: string): WalletMonitorState | undefined {
    const db = getDatabase()
    return db.prepare('SELECT * FROM wallet_monitor_state WHERE address = ?').get(address) as WalletMonitorState | undefined
  }

  updateLastCheckAt(address: string, lastCheckAt: number) {
    const db = getDatabase()
    db.prepare(`
      INSERT INTO wallet_monitor_state (address, last_check_at, updated_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(address) DO UPDATE SET
        last_check_at = excluded.last_check_at,
        updated_at = excluded.updated_at
    `).run(address, lastCheckAt)
  }
}

export const walletMonitorRepository = new WalletMonitorRepository()
