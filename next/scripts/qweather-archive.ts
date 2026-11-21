import { setTimeout as sleep } from 'node:timers/promises'
import { weatherCities, type WeatherCity } from '../app/weather/cities'
import { qweatherArchiveSlot } from '../app/api/weather-dashboard/nwp/qweather-archive-schedule'
import { claimQWeatherPoll, failQWeatherPoll, saveQWeatherPoll } from '../app/api/weather-dashboard/nwp/qweather-archive'
import { fetchQWeatherHourly, qweatherAvailability } from '../app/api/weather-dashboard/nwp/qweather'

const ELIGIBLE_CITIES = weatherCities.filter((city) => (city.experience.score ?? -1) >= 3)

async function pollCity(city: WeatherCity, date: string, slotUtc: string) {
  try {
    if (!claimQWeatherPoll(city.id, date, slotUtc)) return
    const model = await fetchQWeatherHourly(city, date, true)
    const status = saveQWeatherPoll(city.id, date, slotUtc, model.points)
    process.stdout.write(`${new Date().toISOString()} city=${city.id} slot=${slotUtc} status=${status}\n`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    try { failQWeatherPoll(city.id, slotUtc, message) } catch { /* Keep the original failure visible. */ }
    process.stderr.write(`${new Date().toISOString()} city=${city.id} slot=${slotUtc} error=${message}\n`)
  }
}

async function runDue(signal?: AbortSignal) {
  const now = new Date()
  const due = ELIGIBLE_CITIES.flatMap((city) => {
    const slot = qweatherArchiveSlot(city, now)
    return slot ? [{ city, ...slot }] : []
  })
  for (let index = 0; index < due.length && !signal?.aborted; index += 3) {
    await Promise.all(due.slice(index, index + 3).map(({ city, date, slotUtc }) => pollCity(city, date, slotUtc)))
  }
}

async function main() {
  if (qweatherAvailability() !== 'ready') throw new Error('QWeather archive disabled: QWeather JWT configuration is incomplete')
  if (process.argv.includes('--once')) return runDue()
  const shutdown = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => shutdown.abort())
  }
  while (!shutdown.signal.aborted) {
    await runDue(shutdown.signal)
    try {
      await sleep(15_000, undefined, { signal: shutdown.signal })
    } catch (error) {
      if (!shutdown.signal.aborted) throw error
    }
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
