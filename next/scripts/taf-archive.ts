import { refreshTafHour } from '../app/api/weather-dashboard/taf/refresh'

async function main() {
  do {
    try {
      const result = await refreshTafHour()
      if (process.argv.includes('--once') && result.failed) process.exitCode = 1
    } catch (error) {
      process.stderr.write(`TAF archive error: ${error instanceof Error ? error.message : String(error)}\n`)
      if (process.argv.includes('--once')) { process.exitCode = 1; return }
    }
    if (process.argv.includes('--once')) return
    // Initial warm-up on worker start, then hourly boundaries. No request handler starts this loop.
    const untilNextHour = 3_600_000 - Date.now() % 3_600_000
    await new Promise((resolve) => setTimeout(resolve, untilNextHour))
  } while (true)
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
