import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'
import { WeatherShadowWatcher } from '@/services/weather-shadow/weather-shadow-watcher'

weatherShadowService.start()

console.log('[WEATHER-SHADOW] worker started')
console.log('[WEATHER-SHADOW] live watcher enabled', {
  regions: process.env.WEATHER_SHADOW_REGIONS ?? 'all',
  lookbackMs: process.env.WEATHER_SHADOW_LOOKBACK_MS ?? '35000',
  priorLookbackMs: process.env.WEATHER_SHADOW_PRIOR_LOOKBACK_MS ?? '60000',
  followups: process.env.WEATHER_SHADOW_FOLLOWUPS ?? '30,120',
})

const watcher = new WeatherShadowWatcher((error) => {
  weatherShadowService.setError(error)
  if (error) console.error('[WEATHER-SHADOW]', error)
}, (details) => {
  weatherShadowService.updateDetails(details)
})

watcher
  .start()
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    weatherShadowService.setError(message)
    console.error('[WEATHER-SHADOW] watcher failed to start', error)
  })

const interval = setInterval(() => {
  const status = weatherShadowService.getStatus()
  console.log('[WEATHER-SHADOW] heartbeat', status)
}, 60_000)

const shutdown = () => {
  clearInterval(interval)
  watcher.stop()
  weatherShadowService.stop()
  console.log('[WEATHER-SHADOW] worker stopped')
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
