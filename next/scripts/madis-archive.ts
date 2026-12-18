import { setTimeout as sleep } from 'node:timers/promises'
import { collectDueMadisHours } from '../weather-madis/collector'

async function main() {
  const once = process.argv.includes('--once')
  const shutdown = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => shutdown.abort())
  do {
    const started = Date.now()
    try {
      const result = await collectDueMadisHours(started, shutdown.signal)
      if (result.checked) process.stdout.write(`${new Date().toISOString()} MADIS checked=${result.checked} failed=${result.failed}\n`)
      if (once && result.failed) process.exitCode = 1
    } catch (error) {
      process.stderr.write(`MADIS archive error: ${error instanceof Error ? error.message : String(error)}\n`)
      if (once) process.exitCode = 1
    }
    if (once || shutdown.signal.aborted) return
    try { await sleep(Math.max(1000, 60_000 - (Date.now() - started)), undefined, { signal: shutdown.signal }) }
    catch (error) { if (!shutdown.signal.aborted) throw error }
  } while (!shutdown.signal.aborted)
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
