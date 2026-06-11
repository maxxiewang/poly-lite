import { NextRequest, NextResponse } from 'next/server'
import getDatabase from '@/database/db'
import { ensureAmscRunwayTables } from '@/services/amsc-runway-collector-service'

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

let schemaEnsured = false

type TemperatureRow = {
  id: number
  observation_id: string
  city_key: string
  amsc_city_code: string
  observed_at_utc: string
  effective_observed_at_utc: string
  effective_observed_at_local: string
  runway_observed_at_utc: string | null
  runway_no: string
  position: string
  runway_end: string
  temperature_c: number | null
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

function ensureTemperatureSchema() {
  if (schemaEnsured) return
  ensureAmscRunwayTables()
  schemaEnsured = true
}

function parseSqliteDateMs(value: string | null) {
  if (!value) return null
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

function mapSnapshotPoint(row: TemperatureRow) {
  return {
    id: row.id,
    observedAtUtc: row.effective_observed_at_utc,
    observedAtLocal: row.effective_observed_at_local,
    observedAtMs: parseSqliteDateMs(row.effective_observed_at_utc),
    observationObservedAtUtc: row.observed_at_utc,
    runwayObservedAtUtc: row.runway_observed_at_utc,
    temperatureC: row.temperature_c,
  }
}

function mapRunwayRow(row: TemperatureRow) {
  return {
    id: row.id,
    observationId: row.observation_id,
    cityKey: row.city_key,
    amscCityCode: row.amsc_city_code,
    observedAtUtc: row.effective_observed_at_utc,
    observedAtLocal: row.effective_observed_at_local,
    observedAtMs: parseSqliteDateMs(row.effective_observed_at_utc),
    observationObservedAtUtc: row.observed_at_utc,
    runwayObservedAtUtc: row.runway_observed_at_utc,
    collectedAtLocal: null,
    metarReport: null,
    runwayNo: row.runway_no,
    position: row.position,
    runwayEnd: row.runway_end,
    mor: null,
    rvr: null,
    wind2MinRaw: null,
    wind2MinDirDeg: null,
    wind2MinSpeedMps: null,
    wind10MinRaw: null,
    wind10MinDirDeg: null,
    wind10MinSpeedMps: null,
    gustRaw: null,
    gustDirDeg: null,
    gustSpeedMps: null,
    temperatureC: row.temperature_c,
    dewpointC: null,
    humidityPct: null,
    qnhHpa: null,
    qfeHpa: null,
    crosswindRaw: null,
    runwayComponent: null,
    lowCloud: null,
    remark: null,
  }
}

function emptyItem(settlement: (typeof SETTLEMENT_POINTS)[string] | null) {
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

function buildRunwaySummaries(rows: TemperatureRow[], settlement: (typeof SETTLEMENT_POINTS)[string]) {
  const latestByRunwayPosition = new Map<string, TemperatureRow>()
  for (const row of rows) {
    const key = `${row.runway_no}:${row.position}`
    const current = latestByRunwayPosition.get(key)
    const currentTime = current ? parseSqliteDateMs(current.effective_observed_at_utc) ?? 0 : 0
    const rowTime = parseSqliteDateMs(row.effective_observed_at_utc) ?? 0
    if (!current || rowTime > currentTime || (rowTime === currentTime && row.id > current.id)) {
      latestByRunwayPosition.set(key, row)
    }
  }

  const runwayNos = Array.from(new Set(Array.from(latestByRunwayPosition.values()).map((row) => row.runway_no))).sort()
  return runwayNos.map((runwayNo) => ({
    runwayNo,
    settlement: runwayNo === settlement.runwayNo,
    tdz: latestByRunwayPosition.get(`${runwayNo}:TDZ`) ? mapRunwayRow(latestByRunwayPosition.get(`${runwayNo}:TDZ`)!) : null,
    end: latestByRunwayPosition.get(`${runwayNo}:END`) ? mapRunwayRow(latestByRunwayPosition.get(`${runwayNo}:END`)!) : null,
  }))
}

const SELECT_TEMPERATURE_COLUMNS = `
  p.id,
  p.observation_id,
  p.city_key,
  p.amsc_city_code,
  p.observed_at_utc,
  COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc) AS effective_observed_at_utc,
  datetime(COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc), '+8 hours') AS effective_observed_at_local,
  p.runway_observed_at_utc,
  p.runway_no,
  p.position,
  p.runway_end,
  p.temperature_c
`

function buildItem(cityKey: string, localDateKey: string, mode: 'snapshot' | 'chart', limit: number, sparklineLimit: number) {
  const settlement = SETTLEMENT_POINTS[cityKey] ?? null
  if (!settlement) return emptyItem(null)

  const db = getDatabase()
  const settlementLimit = mode === 'chart' ? limit : Math.max(sparklineLimit, Math.min(limit, 1500))
  const settlementRowsDesc = db
    .prepare(
      `
        SELECT ${SELECT_TEMPERATURE_COLUMNS}
        FROM amsc_runway_points p
        WHERE p.city_key = ?
          AND p.runway_no = ?
          AND p.position = ?
          AND p.temperature_c IS NOT NULL
          AND p.effective_local_date_key = ?
        ORDER BY p.effective_observed_at_utc DESC, p.id DESC
        LIMIT ?
      `,
    )
    .all(cityKey, settlement.runwayNo, settlement.position, localDateKey, settlementLimit) as TemperatureRow[]

  const settlementRows = settlementRowsDesc.slice().reverse()
  let high: TemperatureRow | null = null
  for (const row of settlementRowsDesc) {
    if (row.temperature_c === null) continue
    if (!high || row.temperature_c > (high.temperature_c ?? -Infinity)) high = row
  }
  const latest = settlementRowsDesc[0] ?? null
  const snapshot = {
    settlement,
    latest: latest ? mapSnapshotPoint(latest) : null,
    high: high ? mapSnapshotPoint(high) : null,
    count: settlementRows.length,
    sparkline: settlementRows.slice(-sparklineLimit).map(mapSnapshotPoint),
  }

  if (mode === 'snapshot') return snapshot

  const seriesRows = db
    .prepare(
      `
        SELECT ${SELECT_TEMPERATURE_COLUMNS}
        FROM amsc_runway_points p
        WHERE p.city_key = ?
          AND p.position = ?
          AND p.temperature_c IS NOT NULL
          AND p.effective_local_date_key = ?
        LIMIT ?
      `,
    )
    .all(cityKey, settlement.position, localDateKey, limit) as TemperatureRow[]

  const seriesMap = new Map<string, TemperatureRow[]>()
  for (const row of seriesRows) {
    const rows = seriesMap.get(row.runway_no) ?? []
    rows.push(row)
    seriesMap.set(row.runway_no, rows)
  }

  const series = Array.from(seriesMap.entries())
    .map(([runwayNo, rows]) => ({
      key: `${runwayNo}:${settlement.position}`,
      runwayNo,
      position: settlement.position,
      settlement: runwayNo === settlement.runwayNo,
      rows: rows.map(mapRunwayRow),
    }))
    .sort((left, right) => {
      if (left.settlement) return -1
      if (right.settlement) return 1
      return left.runwayNo.localeCompare(right.runwayNo)
    })

  const summaryRows = db
    .prepare(
      `
        SELECT ${SELECT_TEMPERATURE_COLUMNS}
        FROM amsc_runway_points p
        WHERE p.city_key = ?
          AND p.position IN ('TDZ', 'END')
          AND p.temperature_c IS NOT NULL
          AND p.effective_local_date_key = ?
      `,
    )
    .all(cityKey, localDateKey) as TemperatureRow[]

  return {
    ...snapshot,
    rows: settlementRows.map(mapRunwayRow),
    series,
    runwaySummaries: buildRunwaySummaries(summaryRows, settlement),
    runwayPositionSeries: [],
  }
}

export async function GET(request: NextRequest) {
  try {
    const localDate = parseLocalDate(request.nextUrl.searchParams.get('date'))
    if (!localDate) return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })

    ensureTemperatureSchema()

    const localDateKey = toLocalDateKey(localDate)
    const mode = request.nextUrl.searchParams.get('mode') === 'chart' ? 'chart' : 'snapshot'
    const defaultLimit = mode === 'chart' ? 4000 : 1500
    const limit = Math.min(Math.max(Number(request.nextUrl.searchParams.get('limit') ?? defaultLimit), 1), 8000)
    const sparklineLimit = Math.min(Math.max(Number(request.nextUrl.searchParams.get('sparklineLimit') ?? 80), 2), 500)
    const requestedCityKeys = request.nextUrl.searchParams
      .get('cityKeys')
      ?.split(',')
      .map((item) => item.trim().toUpperCase())
      .filter(Boolean)
    const cityKeys = Array.from(new Set(requestedCityKeys?.length ? requestedCityKeys : Object.keys(SETTLEMENT_POINTS)))
    const items = Object.fromEntries(cityKeys.map((cityKey) => [cityKey, buildItem(cityKey, localDateKey, mode, limit, sparklineLimit)]))

    return NextResponse.json({ success: true, localDate, mode, items })
  } catch (error) {
    console.error('[weather:amsc-runway:temperature] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to get AMSC runway temperature',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
