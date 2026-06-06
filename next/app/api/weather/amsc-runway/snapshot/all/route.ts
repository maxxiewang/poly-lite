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
  city_key: string
  observed_at_utc: string
  observed_at_local: string | null
  observation_observed_at_utc: string
  runway_observed_at_utc: string | null
  temperature_c: number | null
}

type CountRow = {
  city_key: string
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
    const localDate = parseLocalDate(request.nextUrl.searchParams.get('date'))
    const sparklineLimit = Math.min(Math.max(Number(request.nextUrl.searchParams.get('sparklineLimit') ?? 80), 2), 180)
    const requestedCityKeys = request.nextUrl.searchParams
      .get('cityKeys')
      ?.split(',')
      .map((item) => item.trim().toUpperCase())
      .filter(Boolean)

    if (!localDate) return NextResponse.json({ success: false, error: 'date must be YYYY-MM-DD' }, { status: 400 })

    const cityKeys = Array.from(new Set(requestedCityKeys?.length ? requestedCityKeys : Object.keys(SETTLEMENT_POINTS)))
    const emptyItems = Object.fromEntries(
      cityKeys.map((cityKey) => [
        cityKey,
        {
          settlement: SETTLEMENT_POINTS[cityKey] ?? null,
          latest: null,
          high: null,
          count: 0,
          sparkline: [],
        },
      ]),
    )

    if (!hasTable('amsc_runway_points') || !hasTable('amsc_runway_observations')) {
      return NextResponse.json({ success: true, localDate, items: emptyItems })
    }

    const querySpecs = cityKeys
      .map((cityKey) => ({ cityKey, settlement: SETTLEMENT_POINTS[cityKey] }))
      .filter((item): item is { cityKey: string; settlement: NonNullable<(typeof item)['settlement']> } => Boolean(item.settlement))

    if (!querySpecs.length) {
      return NextResponse.json({ success: true, localDate, items: emptyItems })
    }

    const db = getDatabase()
    const valuesSql = querySpecs.map(() => '(?, ?, ?)').join(', ')
    const specArgs = querySpecs.flatMap((item) => [item.cityKey, item.settlement.runwayNo, item.settlement.position])
    const baseCte = `
      WITH settlement(city_key, runway_no, position) AS (VALUES ${valuesSql}),
      filtered AS (
        SELECT
          p.id,
          UPPER(p.city_key) AS city_key,
          COALESCE(p.runway_observed_at_utc, p.observed_at_utc) AS observed_at_utc,
          datetime(COALESCE(p.runway_observed_at_utc, p.observed_at_utc), '+8 hours') AS observed_at_local,
          p.observed_at_utc AS observation_observed_at_utc,
          p.runway_observed_at_utc,
          p.temperature_c
        FROM amsc_runway_points p
        INNER JOIN settlement s
          ON s.city_key = UPPER(p.city_key)
         AND s.runway_no = p.runway_no
         AND s.position = p.position
        WHERE p.temperature_c IS NOT NULL
          AND date(datetime(COALESCE(p.runway_observed_at_utc, p.observed_at_utc), '+8 hours')) = ?
          AND CAST(strftime('%H', datetime(COALESCE(p.runway_observed_at_utc, p.observed_at_utc), '+8 hours')) AS INTEGER) BETWEEN 7 AND 19
      )
    `

    const latestRows = db
      .prepare(
        `
          ${baseCte}
          SELECT id, city_key, observed_at_utc, observed_at_local, observation_observed_at_utc, runway_observed_at_utc, temperature_c
          FROM (
            SELECT *, ROW_NUMBER() OVER (PARTITION BY city_key ORDER BY observed_at_utc DESC, id DESC) AS rn
            FROM filtered
          )
          WHERE rn = 1
        `,
      )
      .all(...specArgs, localDate) as SnapshotPointRow[]

    const highRows = db
      .prepare(
        `
          ${baseCte}
          SELECT id, city_key, observed_at_utc, observed_at_local, observation_observed_at_utc, runway_observed_at_utc, temperature_c
          FROM (
            SELECT *, ROW_NUMBER() OVER (PARTITION BY city_key ORDER BY temperature_c DESC, observed_at_utc DESC, id DESC) AS rn
            FROM filtered
          )
          WHERE rn = 1
        `,
      )
      .all(...specArgs, localDate) as SnapshotPointRow[]

    const countRows = db
      .prepare(
        `
          ${baseCte}
          SELECT city_key, COUNT(*) AS count
          FROM filtered
          GROUP BY city_key
        `,
      )
      .all(...specArgs, localDate) as CountRow[]

    const sparklineRows = db
      .prepare(
        `
          ${baseCte}
          SELECT id, city_key, observed_at_utc, observed_at_local, observation_observed_at_utc, runway_observed_at_utc, temperature_c
          FROM (
            SELECT *, ROW_NUMBER() OVER (PARTITION BY city_key ORDER BY observed_at_utc DESC, id DESC) AS rn
            FROM filtered
          )
          WHERE rn <= ?
          ORDER BY city_key ASC, observed_at_utc ASC, id ASC
        `,
      )
      .all(...specArgs, localDate, sparklineLimit) as SnapshotPointRow[]

    const latestByCity = new Map(latestRows.map((row) => [row.city_key, row]))
    const highByCity = new Map(highRows.map((row) => [row.city_key, row]))
    const countByCity = new Map(countRows.map((row) => [row.city_key, row.count]))
    const sparklineByCity = new Map<string, SnapshotPointRow[]>()
    for (const row of sparklineRows) {
      const rows = sparklineByCity.get(row.city_key) ?? []
      rows.push(row)
      sparklineByCity.set(row.city_key, rows)
    }

    const items = Object.fromEntries(
      cityKeys.map((cityKey) => {
        const settlement = SETTLEMENT_POINTS[cityKey] ?? null
        return [
          cityKey,
          {
            settlement,
            latest: latestByCity.get(cityKey) ? mapPoint(latestByCity.get(cityKey)!) : null,
            high: highByCity.get(cityKey) ? mapPoint(highByCity.get(cityKey)!) : null,
            count: countByCity.get(cityKey) ?? 0,
            sparkline: (sparklineByCity.get(cityKey) ?? []).map(mapPoint),
          },
        ]
      }),
    )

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
