import { scan, type Audit, type LiveRow, type Snapshot } from '../sports-arbitrage/scan'
import { openArchive, saveScan, publish, recordRows } from '../sports-arbitrage/archive'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import defaults from '../sports-arbitrage/trial.json'
import { Blocked, createExecution } from '../sports-arbitrage/execution'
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
  // Load sports-only values in this worker. Never overwrite shared environment variables.
  const file = '.env.sports.local'
  const env = { ...process.env }
  if (existsSync(file)) {
    for (const [name, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
      if (name.startsWith('SPORTS_ARB_')) env[name] = value
    }
  }
  const settings = { ...defaults, mode: env.SPORTS_ARB_MODE ?? defaults.mode }
  const liveMode = settings.mode === 'live'
  if (liveMode !== (env.SPORTS_ARB_ENABLED === 'true')) throw new Blocked('体育交易模式与开关不一致')
  const key = liveMode ? env.SPORTS_ARB_PREDICT_API_KEY : env.PREDICT_FUN_API_KEY
  if (!key) throw new Blocked('缺少对应模式的 Predict API Key')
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
  const execution = liveMode
    ? createExecution(
        db,
        (await import('../sports-arbitrage/broker')).createBroker(env),
        stop.signal,
        (pair, source) => {
          const now = Date.now()
          const signal = pair.confirmed
          const snapshot = live.snapshot(now)
          const row = snapshot?.rows.find((r) => r.id === signal.market)
          const p = row?.bookTimes?.predict
          const c = row?.bookTimes?.poly[1 - signal.quote.i]
          const quote = row?.quotes.find((q) => q.i === signal.quote.i && q.q === signal.quote.q)
          const healthy = [predict.status(live.predict.size), poly.status(live.poly.books.size)].every(
            (f) => f.connected > 0 && f.connections === f.connected,
          )
          return !!(
            healthy &&
            now - catalogAt <= 120000 &&
            snapshot?.coverage.complete &&
            row?.auditReady &&
            !row.blocked &&
            row.matched &&
            row.slug === signal.game &&
            row.conditionId === signal.condition &&
            row.question === signal.question &&
            row.protocol === source.protocol &&
            row.bps === source.bps &&
            row.polyFees?.rate === source.polyFees?.rate &&
            JSON.stringify(row.tokens) === JSON.stringify(source.tokens) &&
            JSON.stringify(row.labels) === JSON.stringify(source.labels) &&
            JSON.stringify(row.predictTokens) === JSON.stringify(source.predictTokens) &&
            p &&
            c &&
            Math.max(p, c) <= now &&
            Math.min(p, c) >= now - settings.maxBookAgeMs &&
            Math.abs(p - c) <= settings.maxSkewMs &&
            quote?.positive &&
            quote.total <= settings.maxTotalUsd &&
            quote.pnl * 100 >= settings.minRoiPercent * quote.total
          )
        },
      )
    : undefined
  const trial = createTrial(db, settings, execution)
  console.log('sports mode', settings.mode, settings.maxTotalUsd, settings.minRoiPercent)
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
    stop.abort()
    clearInterval(writer)
    clearInterval(reporter)
    predict.close()
    poly.close()
    flush()
    recordRows(db, [])
    db.prepare('DELETE FROM latest').run()
    await execution?.drain()
    db.close()
  }
}
run().catch((e) => {
  console.error('NBA stream failed', e.name, e instanceof Blocked ? e.message : e.code)
  process.exitCode = 1
})
