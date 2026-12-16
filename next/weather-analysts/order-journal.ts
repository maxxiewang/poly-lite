import type Database from 'better-sqlite3'
import { OrderJournal } from '../weather-entry/journal'

export function isDshTimeout(category: unknown) {
  return (
    category === 'network_timeout' ||
    category === 'warm_queue_timeout' ||
    category === 'warm_execution_timeout'
  )
}

// Only constructed with the DSH worker's own entry-orders.sqlite.
export class DshOrderJournal extends OrderJournal {
  constructor(private readonly ledger: Database.Database) {
    super(ledger)
  }

  // Do not release a claim between signals. Replace it atomically only when a
  // newly published decision follows a proven pre-dispatch timeout.
  claimAfterTimeout(key: string, runId: string, token: string, publishedAt: number) {
    return this.ledger
      .transaction(() => {
        const prior = this.ledger
          .prepare(
            `SELECT signal_id, updated_at,
          json_extract(details,'$.errorCategory') AS category
        FROM weather_entry_claims
        WHERE key=? AND status='closed' AND reserved=0 AND order_id IS NULL
          AND json_valid(details) AND json_extract(details,'$.stage')='prepare'
          AND NOT EXISTS (SELECT 1 FROM weather_entry_gtd WHERE key=?)
          AND NOT EXISTS (SELECT 1 FROM weather_entry_events WHERE city_key=? AND event='dsh_order_attempt')`,
          )
          .get(key, key, key) as { signal_id: string; updated_at: string; category: string } | undefined
        if (
          !prior ||
          !isDshTimeout(prior.category) ||
          prior.signal_id === runId ||
          !(publishedAt > Date.parse(prior.updated_at))
        )
          return false
        const now = new Date().toISOString()
        this.ledger
          .prepare(
            `UPDATE weather_entry_claims SET signal_id=?, token=?, status='claimed',
        updated_at=?, details=NULL WHERE key=?`,
          )
          .run(runId, token, now, key)
        this.recordEvent(now, runId, 'dsh_prepare_recovered', {
          cityDay: key,
          previousRun: prior.signal_id,
          previousAt: prior.updated_at,
          previousError: prior.category,
        })
        return true
      })
      .immediate()
  }
}
