import Database from 'better-sqlite3'
import { join } from 'node:path'
import { latestScan } from '@/sports-arbitrage/archive'

type Receipt = {
  condition: string
  market: number
  side: number
  size: number
  confirmedAt: number
  state: string
  predictOk: number
  polyOk: number
  predictEmpty: number
  polyEmpty: number
}

export type Review = NonNullable<ReturnType<typeof readReview>>

// Page-only projection. Leave the worker's schema, archive queries and live settings untouched.
export function readReview(file = join(process.cwd(), 'sports-arbitrage/state/opportunities.sqlite')) {
  let db: Database.Database | undefined
  try {
    db = new Database(file, { readonly: true, fileMustExist: true, timeout: 250 })
    const trial = latestScan(db)?.trial
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('sports_execution','live_signals')",
      )
      .all()
    const receipts =
      tables.length === 2
        ? (db
            .prepare(
              `
      SELECT e.condition,e.state,e.predictOk,e.polyOk,e.predictEmpty,e.polyEmpty,
             json_extract(s.detail,'$.confirmed.market') AS market,
             json_extract(s.detail,'$.confirmed.quote.i') AS side,
             json_extract(s.detail,'$.confirmed.quote.q') AS size,
             coalesce(json_extract(s.detail,'$.confirmed.observedAt'), json_extract(s.detail,'$.confirmed.at')) AS confirmedAt
      FROM sports_execution e JOIN live_signals s ON s.condition=e.condition
    `,
            )
            .all() as Receipt[])
        : null
    return {
      receipts,
      locked: trial?.execution?.locked ? trial.execution.message : null,
      limits: trial && { maxTotalUsd: trial.maxTotalUsd, minRoiPercent: trial.minRoiPercent },
    }
  } catch {
    return null
  } finally {
    db?.close()
  }
}
