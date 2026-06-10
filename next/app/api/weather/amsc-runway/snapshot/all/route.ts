import { NextRequest, NextResponse } from 'next/server'
import getDatabase from '@/database/db'

export const dynamic = 'force-dynamic'

const SETTLEMENT_POINTS: Record<string, { runwayNo: string; position: string; label: string }> = {
  ZBAA: { runwayNo: '19/01', position: 'END', label: '19/01 END' },
  ZSPD: { runwayNo: '35R/17L', position: 'TDZ', label: '35R/17L TDZ' },
  ZSQD: { runwayNo: '16/34', position: 'END', label: '16/34 END' },
  ZHHH: { runwayNo: '04/22', position: 'TDZ', label: '04/22 TDZ' },
  ZUUU: { runwayNo: '02L/20R', position: 'TDZ', label: '02L/20R TDZ' },
  ZUCK: { runwayNo: '20R/02L', position: 'END', label: '20R/02L END' },
  ZGGG: { runwayNo: '02L/20R', position: 'TDZ', label: '02L/20R TDZ' },
}

type AmscRunwayPointRow = {
  id: number
  observation_id: string
  city_key: string
  amsc_city_code: string
  observed_at_utc: string
  effective_observed_at_utc: string
  effective_observed_at_local: string | null
  runway_observed_at_utc: string | null
  observed_at_local: string | null
  collected_at_local: string | null
  metar_report: string | null
  runway_no: string
  position: string
  runway_end: string
  mor: string | null
  rvr: string | null
  wind_2min_raw: string | null
  wind_2min_dir_deg: number | null
  wind_2min_speed_mps: number | null
  wind_10min_raw: string | null
  wind_10min_dir_deg: number | null
  wind_10min_speed_mps: number | null
  gust_raw: string | null
  gust_dir_deg: number | null
  gust_speed_mps: number | null
  temperature_c: number | null
  dewpoint_c: number | null
  humidity_pct: number | null
  qnh_hpa: number | null
  qfe_hpa: number | null
  crosswind_raw: string | null
  runway_component: number | null
  low_cloud: string | null
  remark: string | null
}

type Settlement = {
  runwayNo: string
  position: string
  label: string
}

function hasTable(name: string) {
  const db = getDatabase()
  const row = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name)
  return Boolean(row)
}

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

function toLocalDateKey(localDate: string) {
  return localDate.replace(/-/g, '')
}

function parseSqliteDateMs(value: string | null) {
  if (!value) return null
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

function mapRunwayRow(row: AmscRunwayPointRow) {
  return {
    id: row.id,
    observationId: row.observation_id,
    cityKey: row.city_key,
    amscCityCode: row.amsc_city_code,
    observedAtUtc: row.effective_observed_at_utc,
    observedAtLocal: row.effective_observed_at_local ?? row.observed_at_local,
    observedAtMs: parseSqliteDateMs(row.effective_observed_at_utc),
    observationObservedAtUtc: row.observed_at_utc,
    runwayObservedAtUtc: row.runway_observed_at_utc,
    collectedAtLocal: row.collected_at_local,
    metarReport: row.metar_report,
    runwayNo: row.runway_no,
    position: row.position,
    runwayEnd: row.runway_end,
    mor: row.mor,
    rvr: row.rvr,
    wind2MinRaw: row.wind_2min_raw,
    wind2MinDirDeg: row.wind_2min_dir_deg,
    wind2MinSpeedMps: row.wind_2min_speed_mps,
    wind10MinRaw: row.wind_10min_raw,
    wind10MinDirDeg: row.wind_10min_dir_deg,
    wind10MinSpeedMps: row.wind_10min_speed_mps,
    gustRaw: row.gust_raw,
    gustDirDeg: row.gust_dir_deg,
    gustSpeedMps: row.gust_speed_mps,
    temperatureC: row.temperature_c,
    dewpointC: row.dewpoint_c,
    humidityPct: row.humidity_pct,
    qnhHpa: row.qnh_hpa,
    qfeHpa: row.qfe_hpa,
    crosswindRaw: row.crosswind_raw,
    runwayComponent: row.runway_component,
    lowCloud: row.low_cloud,
    remark: row.remark,
  }
}

function mapSnapshotPoint(row: AmscRunwayPointRow) {
  return {
    id: row.id,
    observedAtUtc: row.effective_observed_at_utc,
    observedAtLocal: row.effective_observed_at_local ?? row.observed_at_local,
    observedAtMs: parseSqliteDateMs(row.effective_observed_at_utc),
    observationObservedAtUtc: row.observed_at_utc,
    runwayObservedAtUtc: row.runway_observed_at_utc,
    temperatureC: row.temperature_c,
  }
}

const SELECT_RUNWAY_POINT_COLUMNS = `
  p.id,
  p.observation_id,
  p.city_key,
  p.amsc_city_code,
  p.observed_at_utc,
  COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc) AS effective_observed_at_utc,
  datetime(COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc), '+8 hours') AS effective_observed_at_local,
  p.runway_observed_at_utc,
  o.observed_at_local,
  o.collected_at_local,
  o.metar_report,
  p.runway_no,
  p.position,
  p.runway_end,
  p.mor,
  p.rvr,
  p.wind_2min_raw,
  p.wind_2min_dir_deg,
  p.wind_2min_speed_mps,
  p.wind_10min_raw,
  p.wind_10min_dir_deg,
  p.wind_10min_speed_mps,
  p.gust_raw,
  p.gust_dir_deg,
  p.gust_speed_mps,
  p.temperature_c,
  p.dewpoint_c,
  p.humidity_pct,
  p.qnh_hpa,
  p.qfe_hpa,
  p.crosswind_raw,
  p.runway_component,
  p.low_cloud,
  p.remark
`

const SELECT_RUNWAY_TEMPERATURE_COLUMNS = `
  p.id,
  p.observation_id,
  p.city_key,
  p.amsc_city_code,
  p.observed_at_utc,
  COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc) AS effective_observed_at_utc,
  datetime(COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc), '+8 hours') AS effective_observed_at_local,
  p.runway_observed_at_utc,
  NULL AS observed_at_local,
  NULL AS collected_at_local,
  NULL AS metar_report,
  p.runway_no,
  p.position,
  p.runway_end,
  NULL AS mor,
  NULL AS rvr,
  NULL AS wind_2min_raw,
  NULL AS wind_2min_dir_deg,
  NULL AS wind_2min_speed_mps,
  NULL AS wind_10min_raw,
  NULL AS wind_10min_dir_deg,
  NULL AS wind_10min_speed_mps,
  NULL AS gust_raw,
  NULL AS gust_dir_deg,
  NULL AS gust_speed_mps,
  p.temperature_c,
  NULL AS dewpoint_c,
  NULL AS humidity_pct,
  NULL AS qnh_hpa,
  NULL AS qfe_hpa,
  NULL AS crosswind_raw,
  NULL AS runway_component,
  NULL AS low_cloud,
  NULL AS remark
`

function buildEmptyItem(settlement: Settlement | null) {
  return {
    settlement,
    latest: null,
    high: null,
    count: 0,
    sparkline: [],
    rows: [],
    series: [],
    runwaySummaries: [],
    runwayPositionSeries: [],
  }
}

function buildCityItem(cityKey: string, localDate: string, limit: number, includeDetails: boolean, detailFields: 'temperature' | 'full', detailMode: 'chart' | 'full') {
  const settlement = SETTLEMENT_POINTS[cityKey] ?? null
  if (!settlement) return buildEmptyItem(null)

  const db = getDatabase()
  const localDateKey = toLocalDateKey(localDate)
  const detailColumns = detailFields === 'full' ? SELECT_RUNWAY_POINT_COLUMNS : SELECT_RUNWAY_TEMPERATURE_COLUMNS
  const detailFrom = detailFields === 'full'
    ? `
        FROM amsc_runway_points p
        LEFT JOIN amsc_runway_observations o
          ON o.observation_id = p.observation_id
         AND o.city_key = p.city_key
      `
    : `
        FROM amsc_runway_points p
      `
  const settlementRows = db
    .prepare(
      `
        SELECT ${detailColumns}
        ${detailFrom}
        WHERE p.city_key = ?
          AND p.runway_no = ?
          AND p.position = ?
          AND p.temperature_c IS NOT NULL
          AND p.effective_local_date_key = ?
        ORDER BY p.effective_observed_at_utc ASC, p.id ASC
        LIMIT ?
      `,
    )
    .all(cityKey, settlement.runwayNo, settlement.position, localDateKey, limit) as AmscRunwayPointRow[]
  const rows = settlementRows
  const latest = rows.at(-1) ?? null
  const high = [...rows].sort((left, right) => (right.temperature_c ?? -Infinity) - (left.temperature_c ?? -Infinity) || (parseSqliteDateMs(right.effective_observed_at_utc) ?? 0) - (parseSqliteDateMs(left.effective_observed_at_utc) ?? 0))[0] ?? null
  const sparkline = rows.slice(-80)
  const snapshot = {
    settlement,
    latest: latest ? mapSnapshotPoint(latest) : null,
    high: high ? mapSnapshotPoint(high) : null,
    count: rows.length,
    sparkline: sparkline.map(mapSnapshotPoint),
  }

  if (!includeDetails) return snapshot

  const settlementPositionRows = db
    .prepare(
      `
        SELECT ${detailColumns}
        ${detailFrom}
        WHERE p.city_key = ?
          AND p.position = ?
          AND p.temperature_c IS NOT NULL
          AND p.effective_local_date_key = ?
        LIMIT ?
      `,
    )
    .all(cityKey, settlement.position, localDateKey, Math.max(limit, 2400)) as AmscRunwayPointRow[]

  const seriesMap = new Map<string, AmscRunwayPointRow[]>()
  for (const row of settlementPositionRows) {
    const rowsForRunway = seriesMap.get(row.runway_no) ?? []
    rowsForRunway.push(row)
    seriesMap.set(row.runway_no, rowsForRunway)
  }
  const series = Array.from(seriesMap.entries())
    .map(([runwayNo, rowsForRunway]) => ({
      key: `${runwayNo}:${settlement.position}`,
      runwayNo,
      position: settlement.position,
      settlement: runwayNo === settlement.runwayNo,
      rows: rowsForRunway.map(mapRunwayRow),
    }))
    .sort((left, right) => {
      if (left.settlement) return -1
      if (right.settlement) return 1
      return left.runwayNo.localeCompare(right.runwayNo)
    })

  if (detailMode === 'chart') {
    return {
      ...snapshot,
      rows: rows.map(mapRunwayRow),
      series,
      runwaySummaries: [],
      runwayPositionSeries: [],
    }
  }

  const positionRows = db
    .prepare(
      `
        SELECT ${detailColumns}
        ${detailFrom}
        WHERE p.city_key = ?
          AND p.position IN ('TDZ', 'END')
          AND p.temperature_c IS NOT NULL
          AND p.effective_local_date_key = ?
        LIMIT ?
      `,
    )
    .all(cityKey, localDateKey, Math.max(limit, 4000)) as AmscRunwayPointRow[]
  const filteredPositionRows = positionRows

  const latestByRunwayPosition = new Map<string, AmscRunwayPointRow>()
  for (const row of filteredPositionRows) {
    const key = `${row.runway_no}:${row.position}`
    const current = latestByRunwayPosition.get(key)
    const currentTime = current ? parseSqliteDateMs(current.effective_observed_at_utc) ?? 0 : 0
    const rowTime = parseSqliteDateMs(row.effective_observed_at_utc) ?? 0
    if (!current || rowTime > currentTime || (rowTime === currentTime && row.id > current.id)) {
      latestByRunwayPosition.set(key, row)
    }
  }
  const runwayNos = Array.from(new Set(Array.from(latestByRunwayPosition.values()).map((row) => row.runway_no))).sort()
  const runwaySummaries = runwayNos.map((runwayNo) => ({
    runwayNo,
    settlement: runwayNo === settlement.runwayNo,
    tdz: latestByRunwayPosition.get(`${runwayNo}:TDZ`) ? mapRunwayRow(latestByRunwayPosition.get(`${runwayNo}:TDZ`)!) : null,
    end: latestByRunwayPosition.get(`${runwayNo}:END`) ? mapRunwayRow(latestByRunwayPosition.get(`${runwayNo}:END`)!) : null,
  }))

  const positionSeriesMap = new Map<string, AmscRunwayPointRow[]>()
  for (const row of filteredPositionRows) {
    const key = `${row.runway_no}:${row.position}`
    const rowsForPosition = positionSeriesMap.get(key) ?? []
    rowsForPosition.push(row)
    positionSeriesMap.set(key, rowsForPosition)
  }
  const runwayPositionSeries = Array.from(positionSeriesMap.entries())
    .map(([key, rowsForPosition]) => {
      const [runwayNo, position] = key.split(':')
      return {
        key,
        runwayNo,
        position,
        settlement: runwayNo === settlement.runwayNo && position === settlement.position,
        rows: rowsForPosition
          .sort((left, right) => (parseSqliteDateMs(left.effective_observed_at_utc) ?? 0) - (parseSqliteDateMs(right.effective_observed_at_utc) ?? 0) || left.id - right.id)
          .map(mapRunwayRow),
      }
    })
    .sort((left, right) => {
      if (left.runwayNo !== right.runwayNo) return left.runwayNo.localeCompare(right.runwayNo)
      return left.position.localeCompare(right.position)
    })

  return {
    ...snapshot,
    rows: rows.map(mapRunwayRow),
    series,
    runwaySummaries,
    runwayPositionSeries,
  }
}

export async function GET(request: NextRequest) {
  try {
    const localDate = parseLocalDate(request.nextUrl.searchParams.get('date'))
    const limit = Math.min(Math.max(Number(request.nextUrl.searchParams.get('limit') ?? 1200), 1), 4000)
    const includeDetails = request.nextUrl.searchParams.get('includeDetails') === '1'
    const detailFields = request.nextUrl.searchParams.get('detailFields') === 'full' ? 'full' : 'temperature'
    const detailMode = request.nextUrl.searchParams.get('detailMode') === 'full' ? 'full' : 'chart'
    const requestedCityKeys = request.nextUrl.searchParams
      .get('cityKeys')
      ?.split(',')
      .map((item) => item.trim().toUpperCase())
      .filter(Boolean)

    if (!localDate) return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })

    const cityKeys = Array.from(new Set(requestedCityKeys?.length ? requestedCityKeys : Object.keys(SETTLEMENT_POINTS)))
    if (!hasTable('amsc_runway_points') || !hasTable('amsc_runway_observations')) {
      const items = Object.fromEntries(cityKeys.map((cityKey) => [cityKey, buildEmptyItem(SETTLEMENT_POINTS[cityKey] ?? null)]))
      return NextResponse.json({ success: true, localDate, items })
    }

    const items = Object.fromEntries(cityKeys.map((cityKey) => [cityKey, buildCityItem(cityKey, localDate, limit, includeDetails, detailFields, detailMode)]))
    return NextResponse.json({ success: true, localDate, items })
  } catch (error) {
    console.error('[weather:amsc-runway:snapshot:all] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to get AMSC runway snapshots',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
