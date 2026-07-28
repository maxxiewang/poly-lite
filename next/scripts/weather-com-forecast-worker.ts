import { WeatherComForecastWorker } from '@/services/weather-com-forecast-service'

const worker = new WeatherComForecastWorker()
worker.start()

console.log('[WEATHER-COM-FORECAST] worker started; interval=5m')

function shutdown() {
  worker.stop()
  console.log('[WEATHER-COM-FORECAST] worker stopped')
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
