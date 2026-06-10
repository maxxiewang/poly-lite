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

type SnapshotPointRow = {
  id: number
  observed_at_utc: string
  observed_at_local: string | null
  observation_observed_at_utc: string
  runway_observed_at_utc: string | null
  temperature_c: number | null
}

type CountRow = {
  count: number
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

function mapPoint(row: SnapshotPointRow) {
  return {
    id: row.id,
    observedAtUtc: row.observed_at_utc,
    observedAtLocal: row.observed_at_local,
    observedAtMs: parseSqliteDateMs(row.observed_at_utc),
    observationObservedAtUtc: row.observation_observed_at_utc,
    runwayObservedAtUtc: row.runway_observed_at_utc,
    temperatureC: row.temperature_c,
  }
}

export async function GET(request: NextRequest) {
  try {
    const cityKey = request.nextUrl.searchParams.get('cityKey')?.trim().toUpperCase()
    const localDate = parseLocalDate(request.nextUrl.searchParams.get('date'))
    const sparklineLimit = Math.min(Math.max(Number(request.nextUrl.searchParams.get('sparklineLimit') ?? 80), 2), 180)

    if (!cityKey) return NextResponse.json({ success: false, error: 'cityKey is required' }, { status: 400 })
    if (!localDate) return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })

    const settlement = SETTLEMENT_POINTS[cityKey]
    if (!settlement) {
      return NextResponse.json({ success: true, cityKey, localDate, settlement: null, latest: null, high: null, count: 0, sparkline: [] })
    }
    if (!hasTable('amsc_runway_points') || !hasTable('amsc_runway_observations')) {
      return NextResponse.json({ success: true, cityKey, localDate, settlement, latest: null, high: null, count: 0, sparkline: [] })
    }

    const db = getDatabase()
    const localDateKey = toLocalDateKey(localDate)
    const baseWhere = `
      FROM amsc_runway_points p
      LEFT JOIN amsc_runway_observations o
        ON o.observation_id = p.observation_id
       AND o.city_key = p.city_key
      WHERE p.city_key = ?
        AND p.runway_no = ?
        AND p.position = ?
        AND p.temperature_c IS NOT NULL
        AND p.effective_local_date_key = ?
        AND p.effective_local_hour BETWEEN 7 AND 19
    `
    const args = [cityKey, settlement.runwayNo, settlement.position, localDateKey] as const

    const latest = db
      .prepare(
        `
          SELECT
            p.id,
            COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc) AS observed_at_utc,
            datetime(COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc), '+8 hours') AS observed_at_local,
            p.observed_at_utc AS observation_observed_at_utc,
            p.runway_observed_at_utc,
            p.temperature_c
          ${baseWhere}
          ORDER BY p.effective_observed_at_utc DESC, p.id DESC
          LIMIT 1
        `,
      )
      .get(...args) as SnapshotPointRow | undefined

    const high = db
      .prepare(
        `
          SELECT
            p.id,
            COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc) AS observed_at_utc,
            datetime(COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc), '+8 hours') AS observed_at_local,
            p.observed_at_utc AS observation_observed_at_utc,
            p.runway_observed_at_utc,
            p.temperature_c
          ${baseWhere}
          ORDER BY p.temperature_c DESC, p.effective_observed_at_utc DESC, p.id DESC
          LIMIT 1
        `,
      )
      .get(...args) as SnapshotPointRow | undefined

    const countRow = db.prepare(`SELECT COUNT(*) AS count ${baseWhere}`).get(...args) as CountRow | undefined

    const sparklineRows = db
      .prepare(
        `
          SELECT id, observed_at_utc, observed_at_local, observation_observed_at_utc, runway_observed_at_utc, temperature_c
          FROM (
            SELECT
              p.id,
              COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc) AS observed_at_utc,
              datetime(COALESCE(p.effective_observed_at_utc, p.runway_observed_at_utc, p.observed_at_utc), '+8 hours') AS observed_at_local,
              p.observed_at_utc AS observation_observed_at_utc,
              p.runway_observed_at_utc,
              p.temperature_c
            ${baseWhere}
            ORDER BY p.effective_observed_at_utc DESC, p.id DESC
            LIMIT ?
          )
          ORDER BY observed_at_utc ASC, id ASC
        `,
      )
      .all(...args, sparklineLimit) as SnapshotPointRow[]

    return NextResponse.json({
      success: true,
      cityKey,
      localDate,
      settlement,
      latest: latest ? mapPoint(latest) : null,
      high: high ? mapPoint(high) : null,
      count: countRow?.count ?? 0,
      sparkline: sparklineRows.map(mapPoint),
    })
  } catch (error) {
    console.error('[weather:amsc-runway:snapshot] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to get AMSC runway snapshot',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    )
  }
}
