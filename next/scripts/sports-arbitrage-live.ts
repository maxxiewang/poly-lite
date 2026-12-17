import { startupError, tradingBlock, writeWorker, type WorkerStatus } from '../sports-arbitrage/worker-status'
import { scan, type Audit, type LiveRow, type Snapshot } from '../sports-arbitrage/scan'
import { openArchive, saveScan, publish, recordRows } from '../sports-arbitrage/archive'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import defaults from '../sports-arbitrage/trial.json'
import { Blocked, createExecution } from '../sports-arbitrage/execution'
import { withinLimits } from '../sports-arbitrage/filters'
import { createTrial } from '../sports-arbitrage/trial'
import { Feed } from '../sports-arbitrage/feed'
import { scannablePair } from '../sports-arbitrage/books'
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
  const state: WorkerStatus = { started: Date.now(), at: Date.now(), phase: 'starting' }
  function report(phase: WorkerStatus['phase']) {
    state.at = Date.now()
    state.phase = phase
    writeWorker(db, state)
  }
  report('starting')
  try {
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
    const sportsKey = env.SPORTS_ARB_PREDICT_API_KEY?.trim()
    const originalKey = env.PREDICT_FUN_API_KEY?.trim()
    const key = liveMode ? sportsKey || originalKey : originalKey || sportsKey
    if (!key) throw new Blocked('缺少 Predict 行情 API Key，无法扫描')
    state.blocked = tradingBlock(settings.mode, env)
    report('scanning')
    const stop = new AbortController()
    process.once('SIGTERM', () => stop.abort())
    process.once('SIGINT', () => stop.abort())
    const changes: LiveRow[] = []
    let catalog: Snapshot | undefined
    const live = new LiveMarkets(
      (row) => {
        execution?.observe(row)
        changes.push(row)
      },
      (side, id) => (side === 'poly' ? poly : predict).resync(id),
      (row) => {
        if (!trial || !catalog || stop.signal.aborted) return
        trial.update({ ...catalog, at: Date.now(), live: feedStatus() }, row)
      },
      (side, id, now) => (side === 'poly' ? poly : predict).healthy(id, now),
    )
    const handlers = { predict: live.onPredict.bind(live), poly: live.onPoly.bind(live) }
    const predict: Feed = new Feed('predict', { ...handlers, lost: (ids) => live.lost('predict', ids) }, key)
    const poly: Feed = new Feed('poly', { ...handlers, lost: (ids) => live.lost('poly', ids) })
    let execution: ReturnType<typeof createExecution> | undefined
    let trial: ReturnType<typeof createTrial> | undefined
    try {
      if (!state.blocked) {
        execution = liveMode
          ? createExecution(
              db,
              await (await import('../sports-arbitrage/broker')).createBroker(env, live),
              stop.signal,
              (pair, source) => {
                const now = Date.now()
                const signal = pair.confirmed
                const row = live.currentRow(signal.market)
                const quote = row?.quotes.find((q) => q.i === signal.quote.i && q.q === signal.quote.q)
                const token = row?.tokens?.[1 - signal.quote.i]
                return !!(
                  token &&
                  predict.healthy(String(signal.market), now) &&
                  poly.healthy(token, now) &&
                  now - catalogAt <= 120000 &&
                  catalog?.coverage.complete &&
                  row?.auditReady &&
                  !row.blocked &&
                  row.matched &&
                  row.slug === signal.game &&
                  row.conditionId === signal.condition &&
                  row.question === signal.question &&
                  row.protocol === source.protocol &&
                  row.delay === source.delay &&
                  row.polyDelayMs === source.polyDelayMs &&
                  row.bps === source.bps &&
                  row.predictFlags?.isNegRisk === source.predictFlags?.isNegRisk &&
                  row.predictFlags?.isYieldBearing === source.predictFlags?.isYieldBearing &&
                  row.polyFees?.rate === source.polyFees?.rate &&
                  JSON.stringify(row.tokens) === JSON.stringify(source.tokens) &&
                  JSON.stringify(row.labels) === JSON.stringify(source.labels) &&
                  JSON.stringify(row.predictTokens) === JSON.stringify(source.predictTokens) &&
                  JSON.stringify(row.polyOutcomes) === JSON.stringify(source.polyOutcomes) &&
                  scannablePair(row, signal.quote.i, now, settings) &&
                  quote?.positive &&
                  withinLimits(quote.q, quote.costCap, settings)
                )
              },
            )
          : undefined
        trial = createTrial(db, settings, execution)
      }
    } catch (error) {
      state.blocked = startupError(error)
    }
    if (state.blocked) console.warn('sports scan only', state.blocked)
    report('scanning')
    console.log(
      'sports mode',
      state.blocked ? 'scan-only' : settings.mode,
      settings.maxTotalUsd,
      settings.minRoiPercent,
    )
    let catalogAt = 0
    const feedStatus = () => ({
      catalogAt,
      predict: predict.status(live.predict.size),
      poly: poly.status(live.poly.books.size),
      calculations: live.calculations,
    })
    const flush = () => {
      if (!changes.length) return
      const pending = changes.splice(0)
      db.transaction(() => {
        for (const row of pending) recordRows(db, [row], true)
      })()
    }
    const emit = (full = false) => {
      const s: Snapshot | undefined = live.snapshot()
      flush()
      if (!s) {
        report('scanning')
        return
      }
      if (s.at - catalogAt > 120000) {
        predict.sync([])
        poly.sync([])
        flush()
        report('running')
        return
      }
      s.live = feedStatus()
      s.trial = trial?.report(s)
      if (full) saveScan(db, s)
      else publish(db, s)
      report('running')
    }
    // Recovery is independent of discovery, WS health and the dashboard.
    execution?.recheck()
    const verifier = setInterval(() => execution?.recheck(), 5000)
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
        catalog = undefined
        catalogAt = snapshot.at
        live.replace(snapshot, audit, started)
        predict.sync(snapshot.rows.map((r) => String(r.id)))
        poly.sync(snapshot.rows.flatMap((r) => r.tokens ?? []))
        catalog = snapshot
        emit(true)
        console.log(new Date(catalogAt).toISOString(), snapshot.rows.length, 'markets', snapshot.errors)
        const wait =
          snapshot.errors.Predict === 'HTTP 429' ? 60000 : Math.max(1000, 60000 - (Date.now() - started))
        await sleep(wait, undefined, { signal: stop.signal }).catch(() => {})
      } while (!stop.signal.aborted)
    } finally {
      stop.abort()
      clearInterval(verifier)
      clearInterval(writer)
      clearInterval(reporter)
      predict.close()
      poly.close()
      flush()
      recordRows(db, [])
      db.prepare('DELETE FROM latest').run()
      await execution?.drain()
    }
    report('stopped')
  } catch (error) {
    state.blocked = startupError(error)
    report('failed')
    throw error
  } finally {
    db.close()
  }
}
run().catch((e) => {
  console.error('NBA stream failed', e.name, e instanceof Blocked ? e.message : e.code)
  process.exitCode = 1
})
