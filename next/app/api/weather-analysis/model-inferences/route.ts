import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { weatherModelInferenceRepository, type WeatherModelInferenceRow } from '@/database/repositories/weather-model-inference-repository'

export const dynamic = 'force-dynamic'

function localDateInTimeZone(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function localTimestamp(value: string | null, timeZone: string) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(date).replace(',', '')
}

function serializeInference(row: WeatherModelInferenceRow, timeZone: string) {
  const triggerAtUtc = row.trigger_observed_at_utc || row.trigger_received_at_utc || row.created_at
  let response: Record<string, unknown> = {}
  try { response = JSON.parse(row.response_json || '{}') as Record<string, unknown> } catch { response = {} }
  return {
    id: row.id,
    stationIcao: row.station_icao,
    localDate: row.local_date,
    localHour: row.local_hour,
    triggerType: row.trigger_type,
    triggerAtUtc,
    triggerAtLocal: localTimestamp(triggerAtUtc, timeZone),
    modelVersion: row.model_version,
    featureSchemaVersion: row.feature_schema_version,
    predictedTmaxC: row.predicted_tmax_c,
    roundedTmax: row.rounded_tmax,
    maxTemperatureSoFarC: row.max_temperature_so_far_c,
    predictionRoute: response.predictionRoute ?? null,
    fusionPredictionC: response.fusionPredictionC ?? null,
    metarPredictionC: response.metarPredictionC ?? null,
    tafTxC: response.tafTxC ?? null,
    newHighProbability: response.newHighProbability ?? null,
    status: row.status,
    latencyMs: row.latency_ms,
    error: row.error,
    createdAt: row.created_at,
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const configuredStations = new Set(
      (process.env.WEATHER_MODEL_STATIONS ?? 'ZBAA')
        .split(',')
        .map((station) => station.trim().toUpperCase())
        .filter(Boolean),
    )
    const requestedCityIds = searchParams.get('cityIds')
      ?.split(',').map((value) => Number(value)).filter(Number.isFinite)
    if (requestedCityIds?.length) {
      const requested = new Set(requestedCityIds)
      const latestByCityId: Record<string, ReturnType<typeof serializeInference> | null> = {}
      for (const city of cities) {
        if (!requested.has(city.id) || !city.airportCode) continue
        const station = city.airportCode.trim().toUpperCase()
        if (!configuredStations.has(station)) continue
        const row = weatherModelInferenceRepository.getLatestSuccessfulForDate(
          station, localDateInTimeZone(city.timezone),
        )
        latestByCityId[String(city.id)] = row ? serializeInference(row, city.timezone) : null
      }
      return NextResponse.json({ success: true, latestByCityId })
    }

    const cityId = Number(searchParams.get('cityId'))
    const city = cities.find((entry) => entry.id === cityId)
    if (!city?.airportCode) {
      return NextResponse.json({ success: false, error: '未找到城市或机场代码' }, { status: 400 })
    }

    const station = city.airportCode.trim().toUpperCase()
    const localDate = searchParams.get('date') || localDateInTimeZone(city.timezone)
    if (!configuredStations.has(station)) {
      return NextResponse.json({ success: true, configured: false, station, localDate, rows: [] })
    }

    const rows = weatherModelInferenceRepository.listInferencesForDate(station, localDate, 200)
      .map((row) => serializeInference(row, city.timezone))

    return NextResponse.json({ success: true, configured: true, station, localDate, rows })
  } catch (error) {
    console.error('[weather-analysis][model-inferences] failed', error)
    return NextResponse.json({
      success: false,
      error: '无法获取最高温模型推理记录',
      detail: error instanceof Error ? error.message : String(error),
    }, { status: 500 })
  }
}
