import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'
import { tomorrowForecastRepository } from '@/database/repositories/tomorrow-forecast-repository'
import { tomorrowOutlookRepository, type TomorrowOutlookRow } from '@/database/repositories/tomorrow-outlook-repository'
import { metarCityLocalDate } from '@/services/metar-trader/metar-temperature-state'

export const dynamic = 'force-dynamic'

function serialize(row: TomorrowOutlookRow) {
  return {
    id: row.id,
    cityId: row.city_id,
    icao: row.icao,
    localDate: row.local_date,
    metarObservedAtUtc: row.metar_observed_at_utc,
    metarObservedAtLocal: row.metar_observed_at_local,
    metarTempC: row.metar_temp_c,
    metarRaw: row.metar_raw,
    metarTemperatureSource: row.metar_temperature_source,
    nextReportAtUtc: row.next_report_at_utc,
    nextReportAtLocal: row.next_report_at_local,
    tomorrowRunId: row.tomorrow_run_id,
    requestedAtUtc: row.requested_at_utc,
    modelCurrentTempC: row.model_current_temp_c,
    modelNextTempC: row.model_next_temp_c,
    modelDeltaC: row.model_delta_c,
    anchoredNextTempC: row.anchored_next_temp_c,
    intervalMaxTempC: row.interval_max_temp_c,
    intervalMinTempC: row.interval_min_temp_c,
    cloudCoverCurrentPct: row.cloud_cover_current_pct,
    cloudCoverNextPct: row.cloud_cover_next_pct,
    precipitationProbabilityMaxPct: row.precipitation_probability_max_pct,
    windSpeedCurrentMps: row.wind_speed_current_mps,
    windSpeedNextMps: row.wind_speed_next_mps,
    direction: row.direction,
    status: row.status,
    algorithmVersion: row.algorithm_version,
    error: row.error,
    actualMetarObservedAtUtc: row.actual_metar_observed_at_utc,
    actualMetarTempC: row.actual_metar_temp_c,
    actualDeltaC: row.actual_delta_c,
    actualDirection: row.actual_direction,
    directionHit: row.direction_hit == null ? null : Boolean(row.direction_hit),
    verifiedAtUtc: row.verified_at_utc,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function minuteRows(runId: number | null) {
  if (!runId) return []
  const stored = tomorrowForecastRepository.getRawJson(runId)
  if (!stored?.raw_json) return []
  try {
    const payload = JSON.parse(stored.raw_json) as {
      timelines?: { minutely?: Array<{ time?: string; values?: Record<string, number | null> }> }
    }
    return (payload.timelines?.minutely ?? []).map((row) => ({
      time: row.time ?? '',
      temperature: row.values?.temperature ?? null,
      cloudCover: row.values?.cloudCover ?? null,
      precipitationProbability: row.values?.precipitationProbability ?? null,
      windSpeed: row.values?.windSpeed ?? null,
    }))
  } catch {
    return []
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const cityId = Number(searchParams.get('cityId'))
    const city = cities.find((entry) => entry.id === cityId)
    if (!city) return NextResponse.json({ success: false, error: '城市不存在' }, { status: 400 })
    const localDate = searchParams.get('date') || metarCityLocalDate(city, new Date())
    const limit = Math.min(Math.max(Number(searchParams.get('limit')) || 100, 1), 300)
    const rows = tomorrowOutlookRepository.getByCityDate(city.id, localDate, limit)
    const runIds = Array.from(new Set(rows.flatMap((row) => row.tomorrow_run_id == null ? [] : [row.tomorrow_run_id])))
    const runsById = new Map(tomorrowForecastRepository.getRunsByIds(runIds).map((run) => [run.id, run]))
    const pointsByRunId = new Map<number, ReturnType<typeof tomorrowForecastRepository.getPointsForRuns>>()
    for (const point of tomorrowForecastRepository.getPointsForRuns(runIds)) {
      const points = pointsByRunId.get(point.run_id) ?? []
      points.push(point)
      pointsByRunId.set(point.run_id, points)
    }
    const hourlyVersions = rows.flatMap((row) => {
      if (!row.tomorrow_run_id) return []
      const run = runsById.get(row.tomorrow_run_id)
      if (!run) return []
      return [{
        outlookId: row.id,
        tomorrowRunId: run.id,
        metarObservedAtUtc: row.metar_observed_at_utc,
        metarObservedAtLocal: row.metar_observed_at_local,
        metarTempC: row.metar_temp_c,
        requestedAtUtc: run.requested_at_utc,
        requestedAtLocal: run.requested_at_local,
        apiKeySlot: run.api_key_slot,
        todayHighTempC: run.today_high_temp_c,
        peakTempC: run.peak_temp_c,
        peakTimeLocal: run.peak_time_local,
        points: (pointsByRunId.get(run.id) ?? []).map((point) => ({
          time: point.forecast_time_utc,
          localTime: point.forecast_time_local,
          temperature: point.temp_c,
          apparent: point.apparent_c,
        })),
      }]
    })
    const selectedId = Number(searchParams.get('outlookId'))
    const selected = rows.find((row) => row.id === selectedId) ?? rows[0] ?? null
    const verified = rows.filter((row) => row.direction_hit != null)
    const directionStats = (['up', 'flat', 'down'] as const).map((direction) => {
      const directionRows = verified.filter((row) => row.direction === direction)
      const hitCount = directionRows.filter((row) => row.direction_hit === 1).length
      return { direction, count: directionRows.length, hitCount, hitRate: directionRows.length ? hitCount / directionRows.length : null }
    })

    return NextResponse.json({
      success: true,
      city: { id: city.id, nameEn: city.nameEn, nameCn: city.nameCn, airportCode: city.airportCode, timezone: city.timezone },
      localDate,
      latest: rows[0] ? serialize(rows[0]) : null,
      rows: rows.map(serialize),
      hourlyVersions,
      selectedMinuteRows: selected ? minuteRows(selected.tomorrow_run_id) : [],
      stats: {
        verifiedCount: verified.length,
        hitCount: verified.filter((row) => row.direction_hit === 1).length,
        hitRate: verified.length ? verified.filter((row) => row.direction_hit === 1).length / verified.length : null,
        byDirection: directionStats,
      },
    })
  } catch (error) {
    return NextResponse.json(
      { success: false, error: 'Tomorrow下一报走势加载失败', detail: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    )
  }
}
