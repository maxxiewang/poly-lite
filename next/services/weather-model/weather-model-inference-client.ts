import type { WeatherModelTriggerType } from '@/database/repositories/weather-model-inference-repository'

export type WeatherModelInferenceRequest = {
  station: string
  timezone: string
  triggerType: WeatherModelTriggerType
  asOfUtc: string
  modelVersion: string
  metarReports: Array<{
    id: number
    raw: string
    reportType: string
    isCorrection: boolean
    observedAtUtc: string
    receivedAtUtc: string | null
    contentHash: string
  }>
  tafReports: Array<{
    id: number
    raw: string
    reportType: string
    issuedAtUtc: string | null
    collectedAtUtc: string
    contentHash: string
  }>
}

export type WeatherModelInferenceResponse = {
  success: boolean
  status: 'succeeded' | 'skipped'
  station: string
  modelVersion: string
  featureSchemaVersion: string
  localDate: string
  localHour: number
  predictedTmaxC: number | null
  roundedTmax: number | null
  maxTemperatureSoFarC: number | null
  tafIssuedAtUtc: string | null
  predictionRoute?: 'taf_metar_fusion' | 'metar'
  fusionPredictionC?: number | null
  metarPredictionC?: number | null
  tafTxC?: number | null
  newHighProbability?: number | null
  weatherRegimes?: Record<string, boolean>
  reason?: string
}

const DEFAULT_TIMEOUT_MS = 15_000

export async function requestWeatherModelInference(
  input: WeatherModelInferenceRequest,
  options: { endpoint?: string; apiKey?: string; timeoutMs?: number } = {},
) {
  const endpoint = options.endpoint ?? process.env.WEATHER_MODEL_INFERENCE_URL ?? 'http://127.0.0.1:8081'
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(new Error('Weather model inference timed out')), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  try {
    const response = await fetch(new URL('/v1/predict/tmax', endpoint), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(options.apiKey ?? process.env.WEATHER_MODEL_INFERENCE_API_KEY
          ? { Authorization: `Bearer ${options.apiKey ?? process.env.WEATHER_MODEL_INFERENCE_API_KEY}` }
          : {}),
      },
      body: JSON.stringify(input),
      signal: controller.signal,
    })
    const payload = await response.json() as WeatherModelInferenceResponse & { error?: string; detail?: string }
    if (!response.ok || !payload.success) {
      throw new Error(payload.detail || payload.error || `Inference service returned HTTP ${response.status}`)
    }
    return payload
  } finally {
    clearTimeout(timeout)
  }
}
