import { DEFAULT_PRICE_RULES } from '../sports-middle/core'
import { discoverSportsEvents, fetchSportsEvent, scanEvents } from '../sports-middle/data'

async function main() {
  const args = process.argv.slice(2)
  const eventIndex = args.indexOf('--event')
  const eventSlug = eventIndex >= 0 ? args[eventIndex + 1] : null
  if (eventIndex >= 0 && !eventSlug) throw new Error('--event requires an event slug')
  const horizonIndex = args.indexOf('--hours')
  const hours = horizonIndex >= 0 ? Number(args[horizonIndex + 1]) : 8
  if (!Number.isFinite(hours) || hours <= 0 || hours > 48) throw new Error('--hours must be between 0 and 48')
  const events = eventSlug ? [await fetchSportsEvent(eventSlug)] : await discoverSportsEvents(Date.now(), hours)
  const result = await scanEvents(events, DEFAULT_PRICE_RULES)
  process.stdout.write(`${JSON.stringify({ ...result, rules: DEFAULT_PRICE_RULES }, null, 2)}\n`)
}

main().catch(error => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1 })
