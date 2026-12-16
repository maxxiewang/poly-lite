import { scan } from '../sports-arbitrage/scan'
import { openArchive, saveScan } from '../sports-arbitrage/archive'
import { setTimeout as sleep } from 'node:timers/promises'

async function run() {
  const watch = process.argv.includes('--watch')
  const db = openArchive()
  const stop = new AbortController()
  process.once('SIGTERM', () => stop.abort())
  process.once('SIGINT', () => stop.abort())
  try {
    do {
      const snapshot = await scan()
      saveScan(db, snapshot)
      console.log(new Date(snapshot.at).toISOString(), snapshot.coverage, snapshot.errors)
      if (!watch || stop.signal.aborted) break
      await sleep(snapshot.errors.Predict === 'HTTP 429' ? 60000 : 20000, undefined, {
        signal: stop.signal,
      }).catch(() => {})
    } while (!stop.signal.aborted)
  } finally {
    db.close()
  }
}
run().catch((e) => {
  console.error('NBA scan failed', e.name, e.code)
  process.exitCode = 1
})
