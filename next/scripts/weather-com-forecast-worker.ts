import { WeatherComForecastWorker } from '@/services/weather-com-forecast-service'

const worker = new WeatherComForecastWorker()
worker.start()

console.log('[WEATHER-COM-FORECAST] worker started; WU interval=5m, TAF interval=5m/burst=1m')

function shutdown() {
  worker.stop()
  console.log('[WEATHER-COM-FORECAST] worker stopped')
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
