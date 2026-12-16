import type Database from 'better-sqlite3'

export type Limits = {
  maxPerGame: number
  maxRolling24h: number
  gameCooldownMs: number
  globalCooldownMs: number
}
type Entry = { at: number; game: string; condition: string; detail: string }
const day = 24 * 60 * 60 * 1000

// Quotas are shared by workers using the same archive. A condition consumes one
// slot regardless of direction, share size, reconnects or repeated price updates.
export function trialLimits(db: Database.Database, limits: Limits, live = false) {
  const { maxPerGame, maxRolling24h, gameCooldownMs, globalCooldownMs } = limits
  if (
    ![maxPerGame, maxRolling24h, gameCooldownMs, globalCooldownMs].every(
      (x) => Number.isSafeInteger(x) && x > 0,
    )
  )
    throw Error('Invalid trial limits')
  const table = live ? 'live_signals' : 'paper_signals'
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${table} (
      at INTEGER NOT NULL, game TEXT NOT NULL, condition TEXT PRIMARY KEY, detail TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ${table}_time ON ${table}(at);
    CREATE INDEX IF NOT EXISTS ${table}_game ON ${table}(game,at);
  `)
  const history = db.prepare(`SELECT * FROM ${table} WHERE at > ? ORDER BY at DESC`)
  const gameHistory = db.prepare(`SELECT count(*) AS n, max(at) AS last FROM ${table} WHERE game=?`)
  const seen = db.prepare(`SELECT 1 FROM ${table} WHERE condition=?`)
  const insert = db.prepare(
    `INSERT INTO ${table}(at,game,condition,detail) VALUES(@at,@game,@condition,@detail)`,
  )
  function read(at: number) {
    const recent = history.all(at - day) as Entry[]
    const until = Math.max(
      (recent[0]?.at ?? -Infinity) + globalCooldownMs,
      (recent[maxRolling24h - 1]?.at ?? -Infinity) + day,
    )
    const games = new Map<string, { n: number; last: number | null }>()
    function gameStatus(game: string) {
      let row = games.get(game)
      if (!row) {
        row = gameHistory.get(game) as { n: number; last: number | null }
        games.set(game, row)
      }
      return { game, count: row.n, until: row.last === null ? 0 : row.last + gameCooldownMs }
    }
    function allows(game: string, condition: string) {
      if (!game || !condition || at < until) return false
      const status = gameStatus(game)
      return status.count < maxPerGame && status.until <= at && !seen.get(condition)
    }
    return { recent, until: Math.max(0, until), gameStatus, allows }
  }
  const claim = db.transaction((entry: Entry) => {
    if (!read(entry.at).allows(entry.game, entry.condition)) return false
    insert.run(entry)
    return true
  })
  return { read, claim: (entry: Entry) => claim.immediate(entry) }
}
