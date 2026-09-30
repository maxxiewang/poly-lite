import { weatherCities, type WeatherCity } from '../app/weather/cities'
import { forecastArchiveSlot } from '../app/api/weather-dashboard/nwp/qweather-archive-schedule'
import { claimTomorrowPoll, failTomorrowPoll, saveTomorrowPoll } from '../app/api/weather-dashboard/nwp/tomorrow-archive'
import { fetchTomorrowHourly, tomorrowAvailability } from '../app/api/weather-dashboard/nwp/tomorrow'

const ELIGIBLE_CITIES = weatherCities.filter((city) => (city.experience.score ?? -1) >= 3)

async function pollCity(city: WeatherCity, date: string, slotUtc: string) {
  try {
    if (!claimTomorrowPoll(city.id, date, slotUtc)) return
    const model = await fetchTomorrowHourly(city, date, true)
    const status = saveTomorrowPoll(city.id, date, slotUtc, model.points)
    process.stdout.write(`${new Date().toISOString()} city=${city.id} slot=${slotUtc} status=${status}\n`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    try { failTomorrowPoll(city.id, slotUtc, message) } catch { /* Keep the original failure visible. */ }
    process.stderr.write(`${new Date().toISOString()} city=${city.id} slot=${slotUtc} error=${message}\n`)
  }
}

async function runDue() {
  const now = new Date()
  const due = ELIGIBLE_CITIES.flatMap((city) => {
    const slot = forecastArchiveSlot(city, now)
    return slot ? [{ city, ...slot }] : []
  })
  for (let index = 0; index < due.length; index += 3) {
    await Promise.all(due.slice(index, index + 3).map(({ city, date, slotUtc }) => pollCity(city, date, slotUtc)))
  }
}

async function main() {
  if (tomorrowAvailability() !== 'ready') throw new Error('Tomorrow.io hourly archive disabled: API keys are not configured')
  if (process.argv.includes('--once')) return runDue()
  while (true) {
    await runDue()
    await new Promise((resolve) => setTimeout(resolve, 15_000))
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
