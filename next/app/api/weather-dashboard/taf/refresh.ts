import { weatherCities } from '@/app/weather/cities'
import { claimTafRefresh, finishTafRefresh, initializeTafArchive } from './archive'
import { fetchTafBatch } from './data'

export const TAF_BATCH_SIZE = 5
export const TAF_BATCH_GAP_MS = 5_000
export const TAF_FAILURE_GAP_MS = 30_000
export function tafHourSlot(now: Date) {
  return new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000).toISOString()
}

/** Serial batches; no immediate retries. DB claims also prevent duplicate hourly jobs after restart. */
export async function refreshTafHour(options: {
  airports?: string[]; now?: Date; sleep?: (ms: number) => Promise<void>; log?: (message: string) => void
} = {}) {
  initializeTafArchive()
  const airports = Array.from(new Set(options.airports ?? weatherCities.map((city) => city.airportCode)))
  const now = options.now ?? new Date()
  const slot = tafHourSlot(now)
  const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const log = options.log ?? ((message) => process.stdout.write(`${message}\n`))
  let attempted = 0
  let failed = 0
  let gap = TAF_BATCH_GAP_MS
  for (let index = 0; index < airports.length; index += TAF_BATCH_SIZE) {
    if (attempted) await sleep(gap)
    const batch = airports.slice(index, index + TAF_BATCH_SIZE).filter((airport) => claimTafRefresh(airport, slot, options.now ?? new Date()))
    if (!batch.length) continue
    attempted += batch.length
    try {
      const reports = await fetchTafBatch(batch)
      for (const airport of batch) finishTafRefresh(airport, slot, reports.get(airport) ?? [], null, options.now ?? new Date())
      gap = TAF_BATCH_GAP_MS
      log(`TAF slot=${slot} batch=${batch.join(',')} status=saved`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      failed += batch.length
      for (const airport of batch) finishTafRefresh(airport, slot, null, message, options.now ?? new Date())
      gap = TAF_FAILURE_GAP_MS
      log(`TAF slot=${slot} batch=${batch.join(',')} status=failed error=${message}`)
    }
  }
  return { slot, attempted, failed }
}
