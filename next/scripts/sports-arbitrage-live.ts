import { scan, type Audit, type LiveRow, type Snapshot } from '../sports-arbitrage/scan'
import { openArchive, saveScan, publish, recordRows } from '../sports-arbitrage/archive'
import { createTrial } from '../sports-arbitrage/trial'
import { Feed } from '../sports-arbitrage/feed'
import { LiveMarkets } from '../sports-arbitrage/live'
import { setTimeout as sleep } from 'node:timers/promises'

async function run() {
  const db = openArchive()
  if (!process.argv.includes('--watch')) {
    try {
      saveScan(db, await scan())
    } finally {
      db.close()
    }
    return
  }
  const key = process.env.PREDICT_FUN_API_KEY
  if (!key) throw Error('missing Predict key')
  const trial = createTrial(db)
  const stop = new AbortController()
  process.once('SIGTERM', () => stop.abort())
  process.once('SIGINT', () => stop.abort())
  const changes: LiveRow[] = []
  const live = new LiveMarkets(
    (row) => changes.push(row),
    (side, id) => (side === 'poly' ? poly : predict).resync(id),
  )
  const handlers = { predict: live.onPredict.bind(live), poly: live.onPoly.bind(live) }
  const predict: Feed = new Feed('predict', { ...handlers, lost: (ids) => live.lost('predict', ids) }, key)
  const poly: Feed = new Feed('poly', { ...handlers, lost: (ids) => live.lost('poly', ids) })
  let catalogAt = 0
  function flush() {
    if (!changes.length) return
    const pending = changes.splice(0)
    db.transaction(() => {
      for (const row of pending) recordRows(db, [row], true)
    })()
  }
  function emit(full = false) {
    flush()
    const s: Snapshot | undefined = live.snapshot()
    if (!s) return
    if (s.at - catalogAt > 120000) {
      predict.sync([])
      poly.sync([])
      flush()
      return
    }
    s.live = {
      catalogAt,
      predict: predict.status(live.predict.size),
      poly: poly.status(live.poly.books.size),
      calculations: live.calculations,
    }
    s.trial = trial(s)
    if (full) saveScan(db, s)
    else publish(db, s)
  }
  const writer = setInterval(flush, 50)
  const reporter = setInterval(() => emit(), 2000)
  try {
    // A worker restart breaks observation continuity, even on a fast restart.
    recordRows(db, [])
    db.prepare('DELETE FROM latest').run()
    do {
      const started = Date.now()
      const audit: Audit = { predict: new Map(), poly: new Map() }
      const snapshot = await scan(key, fetch, audit)
      if (stop.signal.aborted) break
      flush()
      catalogAt = snapshot.at
      live.replace(snapshot, audit, started)
      predict.sync(snapshot.rows.map((r) => String(r.id)))
      poly.sync(snapshot.rows.flatMap((r) => r.tokens ?? []))
      emit(true)
      console.log(new Date(catalogAt).toISOString(), snapshot.rows.length, 'markets', snapshot.errors)
      const wait =
        snapshot.errors.Predict === 'HTTP 429' ? 60000 : Math.max(1000, 60000 - (Date.now() - started))
      await sleep(wait, undefined, { signal: stop.signal }).catch(() => {})
    } while (!stop.signal.aborted)
  } finally {
    clearInterval(writer)
    clearInterval(reporter)
    predict.close()
    poly.close()
    flush()
    recordRows(db, [])
    db.prepare('DELETE FROM latest').run()
    db.close()
  }
}
run().catch((e) => {
  console.error('NBA stream failed', e.name, e.code)
  process.exitCode = 1
})
