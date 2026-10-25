import { weatherCities } from '../app/weather/cities'
import { localForecastTime } from '../app/api/weather-dashboard/nwp/forecast-time'
import { captureFineForecast } from '../app/api/weather-dashboard/nwp/tomorrow-fine-archive'
import { tomorrowAvailability } from '../app/api/weather-dashboard/nwp/tomorrow'

async function poll() {
  const selected = process.argv.find((arg) => arg.startsWith('--city='))?.slice(7)
  const cities = selected ? weatherCities.filter((c) => c.id === Number(selected)) : weatherCities.filter((c) => (c.experience.score ?? -1) >= 3)
  if (!cities.length) throw new Error('没有匹配城市')
  for (let index = 0; index < cities.length; index += 3) {
    await Promise.all(cities.slice(index, index + 3).map(async (city) => {
      const local = localForecastTime(new Date().toISOString(), city.timezone)!
      if (local.slice(11, 16) < '06:00' || local.slice(11, 16) >= '21:00') return
      try { await captureFineForecast(city) }
      catch { console.error(`${new Date().toISOString()} city=${city.id} five-minute archive failed`) }
    }))
  }
}
async function main() {
  if (tomorrowAvailability() !== 'ready') throw new Error('Tomorrow.io 未启用或未配置')
  if (process.argv.includes('--once')) return poll()
  while (true) {
    await poll()
    await new Promise((resolve) => setTimeout(resolve, 30_000))
  }
}
main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : '归档失败'); process.exitCode = 1 })
