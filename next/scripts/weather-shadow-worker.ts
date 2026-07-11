import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'
import { MetarPollingWorker } from '@/services/weather-shadow/metar-polling-worker'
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

const metarPollingEnabled = (process.env.WEATHER_SHADOW_METAR_POLL_ENABLED ?? 'false').toLowerCase() === 'true'
const metarPollingWorker = new MetarPollingWorker({
  polling: {
    regions: (process.env.WEATHER_SHADOW_REGIONS ?? 'all')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter((value): value is 'asia' | 'europe' | 'americas' | 'other' | 'all' =>
        value === 'asia' || value === 'europe' || value === 'americas' || value === 'other' || value === 'all',
      ),
    localActiveStartHour: Number(process.env.WEATHER_SHADOW_LOCAL_ACTIVE_START_HOUR ?? 8),
    localActiveEndHour: Number(process.env.WEATHER_SHADOW_LOCAL_ACTIVE_END_HOUR ?? 19),
  },
  pollIntervalMs: Number(process.env.WEATHER_SHADOW_METAR_POLL_INTERVAL_MS ?? 60_000),
  noAskCap: Number(process.env.WEATHER_SHADOW_METAR_MAX_NO_ASK ?? 0.98),
  getMarketSnapshots: () => watcher.getMetarMarketSnapshots(),
  onError: (error) => console.error('[METAR-POLL]', error.message),
  onCandidates: (candidates) => {
    for (const candidate of candidates) {
      console.log('[METAR-POLL] candidate', {
        status: candidate.status,
        reason: candidate.reason,
        targetBucket: candidate.bucket.label,
        noAsk: candidate.line.noBestAsk,
        noAskCap: candidate.noAskCap,
        observedAt: candidate.observation.observedAt,
        metarType: candidate.observation.metarType,
      })
    }
  },
})

watcher
  .start()
  .then(() => {
    if (!metarPollingEnabled) return
    metarPollingWorker.start()
    console.log('[METAR-POLL] candidate-only worker started')
  })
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
  metarPollingWorker.stop()
  watcher.stop()
  weatherShadowService.stop()
  console.log('[WEATHER-SHADOW] worker stopped')
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
