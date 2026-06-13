import { weatherShadowService } from '@/services/weather-shadow/weather-shadow-service'

weatherShadowService.start()

console.log('[WEATHER-SHADOW] worker started')
console.log('[WEATHER-SHADOW] phase 1: schema/API/worker skeleton is active; live signal watcher is not wired yet')

const interval = setInterval(() => {
  const status = weatherShadowService.getStatus()
  console.log('[WEATHER-SHADOW] heartbeat', status)
}, 60_000)

const shutdown = () => {
  clearInterval(interval)
  weatherShadowService.stop()
  console.log('[WEATHER-SHADOW] worker stopped')
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
