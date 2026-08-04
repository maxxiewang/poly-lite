import { WeatherModelInferenceWorker } from '@/services/weather-model/weather-model-inference-worker'

const worker = new WeatherModelInferenceWorker()
worker.start()
console.log('[WEATHER-MODEL] inference worker started')

function shutdown() {
  worker.stop()
  console.log('[WEATHER-MODEL] inference worker stopped')
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
