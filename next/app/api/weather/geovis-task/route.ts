import { NextRequest, NextResponse } from 'next/server'
import getDatabase from '@/database/db'
import { weatherCollectionTaskRepository } from '@/database/repositories/weather-collection-task-repository'
import { weatherObservationRepository } from '@/database/repositories/weather-observation-repository'

export const dynamic = 'force-dynamic'

type CityRow = {
  airport_code: string
  name_cn: string
  name_en: string | null
  geovis_area_code: string | null
  geovis_label: string | null
}

type GeovisObservationRow = {
  id: number
  city_key: string
  source: string
  temp_c: number | null
  rh_pct: number | null
  pressure_hpa: number | null
  weather_code: string | null
  weather_text: string | null
  payload_json: string | null
  source_time_raw: string | null
  observed_at_utc: string | null
  observed_at_local: string | null
  created_at: string
}

const G_NOW_DISPLAY_INTERVAL_MS = 6 * 60 * 1000

function getChinaLocalDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function parseLocalDate(value: string | null) {
  if (!value) return getChinaLocalDate()
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
}

function formatChinaDate(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

function getChinaDayRange(localDate: string) {
  const start = new Date(`${localDate}T00:00:00+08:00`)
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return {
    localStart: `${localDate} 00:00:00`,
    localEnd: `${formatChinaDate(end)} 00:00:00`,
    utcStart: start.toISOString().slice(0, 19).replace('T', ' '),
    utcEnd: end.toISOString().slice(0, 19).replace('T', ' '),
  }
}

function parseSqliteDateMs(value: string | null) {
  if (!value) return null
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

function getDedupKey(row: GeovisObservationRow) {
  const observedMinute = (row.observed_at_local || row.created_at || '').slice(0, 16)
  return [
    observedMinute,
    row.temp_c ?? '',
    row.rh_pct ?? '',
    row.pressure_hpa ?? '',
    row.weather_code ?? '',
    row.weather_text ?? '',
  ].join('|')
}

function getRowTimestampMs(row: GeovisObservationRow) {
  return parseSqliteDateMs(row.observed_at_utc) ?? parseSqliteDateMs(row.observed_at_local) ?? parseSqliteDateMs(row.created_at) ?? 0
}

function getCity(cityKey: string) {
  const db = getDatabase()
  return db
    .prepare(
      `
        SELECT airport_code, name_cn, name_en, geovis_area_code, geovis_label
        FROM weather_cities
        WHERE UPPER(airport_code) = ?
          AND is_active = 1
        LIMIT 1
      `,
    )
    .get(cityKey) as CityRow | undefined
}

function getRows(cityKey: string, localDate: string) {
  weatherObservationRepository.ensureTables()
  const db = getDatabase()
  const dayRange = getChinaDayRange(localDate)
  const rows = db
    .prepare(
      `
        SELECT
          id, city_key, source, temp_c, rh_pct, pressure_hpa,
          weather_code, weather_text, payload_json, source_time_raw,
          observed_at_utc, observed_at_local, created_at
        FROM weather_observations
        WHERE UPPER(city_key) = ?
          AND source = 'geovis'
          AND (
            (observed_at_utc IS NOT NULL AND observed_at_utc >= ? AND observed_at_utc < ?)
            OR (observed_at_utc IS NULL AND observed_at_local IS NOT NULL AND observed_at_local >= ? AND observed_at_local < ?)
            OR (observed_at_utc IS NULL AND observed_at_local IS NULL AND created_at >= ? AND created_at < ?)
          )
        ORDER BY observed_at_utc ASC, created_at ASC, id ASC
      `,
    )
    .all(
      cityKey,
      dayRange.utcStart,
      dayRange.utcEnd,
      dayRange.localStart,
      dayRange.localEnd,
      dayRange.utcStart,
      dayRange.utcEnd,
    ) as GeovisObservationRow[]

  const dedupedRows = rows.reduce<GeovisObservationRow[]>((items, row) => {
    const previous = items.at(-1)
    if (previous && getDedupKey(previous) === getDedupKey(row)) return items
    items.push(row)
    return items
  }, [])

  const sampledRows = dedupedRows.reduce<GeovisObservationRow[]>((items, row) => {
    const timestamp = getRowTimestampMs(row)
    const previousTimestamp = items.length ? getRowTimestampMs(items[items.length - 1]) : 0
    if (!items.length || !timestamp || !previousTimestamp || timestamp - previousTimestamp >= G_NOW_DISPLAY_INTERVAL_MS) {
      items.push(row)
    }
    return items
  }, [])

  return sampledRows.map((row) => ({
    id: row.id,
    cityKey: row.city_key,
    source: row.source,
    tempC: row.temp_c,
    dewpointC: null,
    spreadC: null,
    realTempC: null,
    rhPct: row.rh_pct,
    pressureHpa: row.pressure_hpa,
    windDirDeg: null,
    windSpeedMps: null,
    cloudCoverPct: null,
    precip1hMm: null,
    visibilityM: null,
    weatherCode: row.weather_code,
    weatherText: row.weather_text,
    windDesc: null,
    windSpeedDesc: null,
    sourceTimeRaw: row.source_time_raw,
    observedAtUtc: row.observed_at_utc,
    observedAtLocal: row.observed_at_local,
    observedAtMs: parseSqliteDateMs(row.observed_at_utc),
    createdAt: row.created_at,
    createdAtMs: parseSqliteDateMs(row.created_at),
    payloadJson: row.payload_json,
  }))
}

export async function GET(request: NextRequest) {
  try {
    const cityKey = request.nextUrl.searchParams.get('cityKey')?.trim().toUpperCase()
    const localDate = parseLocalDate(request.nextUrl.searchParams.get('date'))
    if (!cityKey) return NextResponse.json({ success: false, error: 'cityKey is required' }, { status: 400 })
    if (!localDate) return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })

    const city = getCity(cityKey)
    if (!city) return NextResponse.json({ success: false, error: 'City not found' }, { status: 404 })

    const task = weatherCollectionTaskRepository.getTaskByCity(cityKey)
    const rows = getRows(cityKey, localDate)

    return NextResponse.json({
      success: true,
      city,
      localDate,
      task: task && task.collector_key === 'geovis_basic' ? task : null,
      enabled: task?.collector_key === 'geovis_basic' ? task.enabled === 1 : false,
      rows,
      count: rows.length,
    })
  } catch (error) {
    console.error('[weather:geovis-task] GET failed', error)
    return NextResponse.json({ success: false, error: 'Failed to get GEOVIS task', detail: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { cityKey?: string; enabled?: boolean }
    const cityKey = body.cityKey?.trim().toUpperCase()
    if (!cityKey) return NextResponse.json({ success: false, error: 'cityKey is required' }, { status: 400 })

    const city = getCity(cityKey)
    if (!city) return NextResponse.json({ success: false, error: 'City not found' }, { status: 404 })
    if (!city.geovis_area_code) {
      return NextResponse.json({ success: false, error: '当前城市没有 geovis_area_code，不能开启 G-NOW' }, { status: 400 })
    }

    weatherCollectionTaskRepository.upsertTask({
      city_key: city.airport_code,
      city_name: city.name_cn || city.name_en || city.airport_code,
      collector_key: 'geovis_basic',
      enabled: Boolean(body.enabled),
      interval_minutes: 6,
      note: 'Manual G-NOW GEOVIS basic collector',
      config_json: JSON.stringify({
        geovis_area_code: city.geovis_area_code,
        geovis_label: city.geovis_label,
      }),
    })

    const task = weatherCollectionTaskRepository.getTaskByCity(cityKey)
    return NextResponse.json({
      success: true,
      city,
      task,
      enabled: task?.collector_key === 'geovis_basic' ? task.enabled === 1 : false,
    })
  } catch (error) {
    console.error('[weather:geovis-task] POST failed', error)
    return NextResponse.json({ success: false, error: 'Failed to update GEOVIS task', detail: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }
}
