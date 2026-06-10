import crypto from 'crypto'

import getDatabase from '@/database/db'

const AMSC_BASE_URL = 'https://peakmets.com'
const AMSC_RUNWAY_SOURCE = 'amsc_runway'

const AMSC_CITY_CODE_BY_AIRPORT: Record<string, string> = {
  ZBAA: 'BJ',
  ZSPD: 'SH',
  ZHHH: 'WH',
  ZUUU: 'CD',
  ZGGG: 'GZ',
  ZUCK: 'CQ',
  ZSQD: 'QD',
}

type AmscRunwayPoint = {
  position?: string | null
  runwayEnd?: string | null
  mor?: string | null
  rvr?: string | null
  wind2Minute?: string | null
  wind10Minute?: string | null
  gust?: string | null
  temperatureC?: number | string | null
  dewPointC?: number | string | null
  humidityPercent?: number | string | null
  qnhHpa?: number | string | null
  qfeHpa?: number | string | null
  crosswind?: string | null
  runwayComponent?: number | string | null
  lowCloud?: string | null
  remark?: string | null
}

type AmscRunway = {
  runwayNo?: string | null
  observedAtUtc?: string | null
  metarReport?: string | null
  points?: AmscRunwayPoint[]
}

type AmscObservation = {
  observationId?: string | null
  cityCode?: string | null
  cityName?: string | null
  airportCode?: string | null
  observedAtUtc?: string | null
  collectedAt?: string | null
  runwayCount?: number | string | null
  metarReport?: string | null
  runways?: AmscRunway[]
}

type AmscSnapshotResponse = {
  code?: number
  message?: string
  data?: {
    requestId?: string
    serverTime?: string
    entitlementCode?: string
    tokenExpiresAt?: string
    dataWindow?: {
      active?: boolean
      timezone?: string
      startTime?: string
      endTime?: string
      message?: string
    }
    count?: number
    items?: Array<{
      cityCode?: string
      cityName?: string
      airportCode?: string
      observation?: AmscObservation | null
    }>
  }
}

export type AmscRunwayCollectSummary = {
  success: boolean
  total: number
  observations: number
  observationRowsInserted: number
  pointRowsInserted: number
  skippedObservations: number
  cityCodes: string[]
  error?: string
}

function requireEnv(name: string) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

function toNumber(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function toInteger(value: string | number | null | undefined) {
  const parsed = toNumber(value)
  return parsed === null ? null : Math.trunc(parsed)
}

function parseUtcDate(value: string | null | undefined) {
  if (!value) return new Date()
  const compactFraction = value.replace(/(\.\d{3})\d+/, '$1')
  const normalized = compactFraction.includes('Z') || /[+-]\d{2}:?\d{2}$/.test(compactFraction) ? compactFraction : `${compactFraction}Z`
  const parsed = new Date(normalized)
  return Number.isFinite(parsed.getTime()) ? parsed : new Date()
}

function toUtcSqlite(value: string | null | undefined) {
  return parseUtcDate(value).toISOString().slice(0, 19).replace('T', ' ')
}

function formatInTimezone(date: Date, timeZone = 'Asia/Shanghai') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const hour = values.hour === '24' ? '00' : values.hour
  return `${values.year}-${values.month}-${values.day} ${hour}:${values.minute}:${values.second}`
}

function getEffectiveLocalTimeFields(value: string | null | undefined) {
  const date = parseUtcDate(value)
  const local = formatInTimezone(date)
  return {
    effectiveObservedAtUtc: date.toISOString().slice(0, 19).replace('T', ' '),
    effectiveLocalDateKey: local.slice(0, 10).replace(/-/g, ''),
    effectiveLocalHour: Number(local.slice(11, 13)),
  }
}

function parseWind(raw: string | null | undefined) {
  if (!raw) return { dirDeg: null as number | null, speedMps: null as number | null }
  const [direction, speed] = raw.split('/')
  return {
    dirDeg: direction === 'VRB' ? null : toNumber(direction),
    speedMps: toNumber(speed),
  }
}

function buildPayloadHash(value: unknown) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function ensureAmscRunwayTables() {
  const db = getDatabase()
  db.exec(`
    CREATE TABLE IF NOT EXISTS amsc_runway_observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      city_key TEXT NOT NULL,
      amsc_city_code TEXT NOT NULL,
      city_name TEXT,
      source TEXT NOT NULL DEFAULT '${AMSC_RUNWAY_SOURCE}',
      observation_id TEXT NOT NULL,
      observed_at_utc TEXT NOT NULL,
      observed_at_local TEXT,
      collected_at_local TEXT,
      runway_count INTEGER,
      metar_report TEXT,
      request_id TEXT,
      server_time_raw TEXT,
      server_time_utc TEXT,
      entitlement_code TEXT,
      token_expires_at TEXT,
      data_window_active INTEGER,
      data_window_timezone TEXT,
      data_window_start TEXT,
      data_window_end TEXT,
      payload_hash TEXT,
      payload_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(city_key, observation_id)
    );

    CREATE INDEX IF NOT EXISTS idx_amsc_runway_obs_city_time
      ON amsc_runway_observations(city_key, observed_at_utc DESC);

    CREATE INDEX IF NOT EXISTS idx_amsc_runway_obs_city_observation
      ON amsc_runway_observations(city_key, observation_id);

    CREATE INDEX IF NOT EXISTS idx_amsc_runway_obs_source_time
      ON amsc_runway_observations(source, observed_at_utc DESC);

    CREATE TABLE IF NOT EXISTS amsc_runway_points (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      observation_id TEXT NOT NULL,
      city_key TEXT NOT NULL,
      amsc_city_code TEXT NOT NULL,
      observed_at_utc TEXT NOT NULL,
      effective_observed_at_utc TEXT,
      effective_local_date_key TEXT,
      effective_local_hour INTEGER,
      runway_no TEXT NOT NULL,
      runway_observed_at_utc TEXT,
      position TEXT NOT NULL,
      runway_end TEXT NOT NULL,
      mor TEXT,
      rvr TEXT,
      wind_2min_raw TEXT,
      wind_2min_dir_deg REAL,
      wind_2min_speed_mps REAL,
      wind_10min_raw TEXT,
      wind_10min_dir_deg REAL,
      wind_10min_speed_mps REAL,
      gust_raw TEXT,
      gust_dir_deg REAL,
      gust_speed_mps REAL,
      temperature_c REAL,
      dewpoint_c REAL,
      humidity_pct REAL,
      qnh_hpa REAL,
      qfe_hpa REAL,
      crosswind_raw TEXT,
      runway_component REAL,
      low_cloud TEXT,
      remark TEXT,
      payload_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(observation_id, runway_no, position, runway_end)
    );

    CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_city_time
      ON amsc_runway_points(city_key, observed_at_utc DESC);

    CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_observation
      ON amsc_runway_points(observation_id);

    CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_city_runway
      ON amsc_runway_points(city_key, runway_no, position, runway_end, observed_at_utc DESC);

  `)

  const columns = new Set(
    (db.prepare(`PRAGMA table_info(amsc_runway_points)`).all() as Array<{ name: string }>).map((column) => column.name),
  )
  let needsBackfill = false
  if (!columns.has('effective_observed_at_utc')) {
    db.exec(`ALTER TABLE amsc_runway_points ADD COLUMN effective_observed_at_utc TEXT;`)
    needsBackfill = true
  }
  if (!columns.has('effective_local_date_key')) {
    db.exec(`ALTER TABLE amsc_runway_points ADD COLUMN effective_local_date_key TEXT;`)
    needsBackfill = true
  }
  if (!columns.has('effective_local_hour')) {
    db.exec(`ALTER TABLE amsc_runway_points ADD COLUMN effective_local_hour INTEGER;`)
    needsBackfill = true
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_city_runway_local_time
      ON amsc_runway_points(city_key, runway_no, position, effective_local_date_key, effective_local_hour, effective_observed_at_utc DESC);

    CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_city_position_local_time
      ON amsc_runway_points(city_key, position, effective_local_date_key, effective_local_hour, effective_observed_at_utc DESC);

    CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_city_runway_date_time
      ON amsc_runway_points(city_key, runway_no, position, effective_local_date_key, effective_observed_at_utc ASC);

    CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_city_position_date_runway_time
      ON amsc_runway_points(city_key, position, effective_local_date_key, runway_no, effective_observed_at_utc ASC);

    CREATE INDEX IF NOT EXISTS idx_amsc_runway_points_city_date_runway_position_time
      ON amsc_runway_points(city_key, effective_local_date_key, runway_no, position, effective_observed_at_utc DESC);
  `)
  if (needsBackfill) {
    db.exec(`
    UPDATE amsc_runway_points
    SET
      effective_observed_at_utc = COALESCE(runway_observed_at_utc, observed_at_utc),
      effective_local_date_key = strftime('%Y%m%d', datetime(COALESCE(runway_observed_at_utc, observed_at_utc), '+8 hours')),
      effective_local_hour = CAST(strftime('%H', datetime(COALESCE(runway_observed_at_utc, observed_at_utc), '+8 hours')) AS INTEGER)
    WHERE effective_observed_at_utc IS NULL
       OR effective_local_date_key IS NULL
       OR effective_local_hour IS NULL;
  `)
  }
}

export function getAmscRunwayCityCodes() {
  const db = getDatabase()
  const rows = db.prepare(`
    SELECT airport_code
    FROM weather_cities
    WHERE country = '中国'
      AND is_active = 1
      AND airport_code IS NOT NULL
    ORDER BY sort_order, id
  `).all() as Array<{ airport_code: string }>

  return rows
    .map((row) => AMSC_CITY_CODE_BY_AIRPORT[row.airport_code])
    .filter((cityCode): cityCode is string => Boolean(cityCode))
}

export async function collectAmscRunwaySnapshot(cityCodes = getAmscRunwayCityCodes()): Promise<AmscRunwayCollectSummary> {
  const startTime = Date.now()
  const uniqueCityCodes = Array.from(new Set(cityCodes.map((code) => code.trim().toUpperCase()).filter(Boolean)))

  try {
    ensureAmscRunwayTables()
    if (!uniqueCityCodes.length) {
      return {
        success: true,
        total: 0,
        observations: 0,
        observationRowsInserted: 0,
        pointRowsInserted: 0,
        skippedObservations: 0,
        cityCodes: [],
      }
    }

    const token = requireEnv('AMSC_API_KEY')
    const url = new URL('/api/open/v1/runway-observations/snapshot', AMSC_BASE_URL)
    url.searchParams.set('cityCodes', uniqueCityCodes.join(','))

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'User-Agent': 'poly-lite-amsc-runway-collector/1.0',
      },
    })
    const text = await response.text()
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`)
    }

    const payload = JSON.parse(text) as AmscSnapshotResponse
    if (payload.code !== 200 || !payload.data) {
      throw new Error(`API code=${payload.code ?? 'unknown'} message=${payload.message ?? ''}`)
    }

    const data = payload.data
    const items = data.items ?? []
    const db = getDatabase()
    const insertObservation = db.prepare(`
      INSERT OR IGNORE INTO amsc_runway_observations (
        city_key, amsc_city_code, city_name, source,
        observation_id, observed_at_utc, observed_at_local, collected_at_local,
        runway_count, metar_report,
        request_id, server_time_raw, server_time_utc,
        entitlement_code, token_expires_at,
        data_window_active, data_window_timezone, data_window_start, data_window_end,
        payload_hash, payload_json
      )
      VALUES (?, ?, ?, '${AMSC_RUNWAY_SOURCE}', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const insertPoint = db.prepare(`
      INSERT OR IGNORE INTO amsc_runway_points (
        observation_id, city_key, amsc_city_code, observed_at_utc,
        effective_observed_at_utc, effective_local_date_key, effective_local_hour,
        runway_no, runway_observed_at_utc, position, runway_end,
        mor, rvr,
        wind_2min_raw, wind_2min_dir_deg, wind_2min_speed_mps,
        wind_10min_raw, wind_10min_dir_deg, wind_10min_speed_mps,
        gust_raw, gust_dir_deg, gust_speed_mps,
        temperature_c, dewpoint_c, humidity_pct, qnh_hpa, qfe_hpa,
        crosswind_raw, runway_component, low_cloud, remark, payload_json
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    let observationRowsInserted = 0
    let pointRowsInserted = 0
    let observations = 0

    const insertRows = db.transaction(() => {
      for (const item of items) {
        const observation = item.observation
        if (!observation?.observationId || !observation.airportCode || !observation.cityCode || !observation.observedAtUtc) {
          continue
        }

        observations += 1
        const cityKey = observation.airportCode
        const amscCityCode = observation.cityCode
        const observedAtUtc = toUtcSqlite(observation.observedAtUtc)
        const observedDate = parseUtcDate(observation.observedAtUtc)
        const payloadHash = buildPayloadHash(observation)
        const obsResult = insertObservation.run(
          cityKey,
          amscCityCode,
          observation.cityName ?? item.cityName ?? null,
          observation.observationId,
          observedAtUtc,
          formatInTimezone(observedDate),
          observation.collectedAt ?? null,
          toInteger(observation.runwayCount),
          observation.metarReport ?? null,
          data.requestId ?? null,
          data.serverTime ?? null,
          data.serverTime ? toUtcSqlite(data.serverTime) : null,
          data.entitlementCode ?? null,
          data.tokenExpiresAt ?? null,
          data.dataWindow?.active === true ? 1 : data.dataWindow?.active === false ? 0 : null,
          data.dataWindow?.timezone ?? null,
          data.dataWindow?.startTime ?? null,
          data.dataWindow?.endTime ?? null,
          payloadHash,
          JSON.stringify(observation),
        )
        observationRowsInserted += Number(obsResult.changes)

        for (const runway of observation.runways ?? []) {
          const runwayNo = runway.runwayNo ?? ''
          if (!runwayNo) continue
          const runwayObservedAtUtc = runway.observedAtUtc ? toUtcSqlite(runway.observedAtUtc) : null
          const effectiveTime = getEffectiveLocalTimeFields(runway.observedAtUtc ?? observation.observedAtUtc)
          for (const point of runway.points ?? []) {
            const position = point.position ?? ''
            const runwayEnd = point.runwayEnd ?? ''
            if (!position || !runwayEnd) continue
            const wind2 = parseWind(point.wind2Minute)
            const wind10 = parseWind(point.wind10Minute)
            const gust = parseWind(point.gust)
            const pointResult = insertPoint.run(
              observation.observationId,
              cityKey,
              amscCityCode,
              observedAtUtc,
              effectiveTime.effectiveObservedAtUtc,
              effectiveTime.effectiveLocalDateKey,
              effectiveTime.effectiveLocalHour,
              runwayNo,
              runwayObservedAtUtc,
              position,
              runwayEnd,
              point.mor ?? null,
              point.rvr ?? null,
              point.wind2Minute ?? null,
              wind2.dirDeg,
              wind2.speedMps,
              point.wind10Minute ?? null,
              wind10.dirDeg,
              wind10.speedMps,
              point.gust ?? null,
              gust.dirDeg,
              gust.speedMps,
              toNumber(point.temperatureC),
              toNumber(point.dewPointC),
              toNumber(point.humidityPercent),
              toNumber(point.qnhHpa),
              toNumber(point.qfeHpa),
              point.crosswind ?? null,
              toNumber(point.runwayComponent),
              point.lowCloud ?? null,
              point.remark ?? null,
              JSON.stringify(point),
            )
            pointRowsInserted += Number(pointResult.changes)
          }
        }
      }
    })
    insertRows()

    const skippedObservations = Math.max(observations - observationRowsInserted, 0)
    const duration = Date.now() - startTime
    console.log(
      `[AMSC-RUNWAY] snapshot 完成: cities=${uniqueCityCodes.join(',')} obs=${observationRowsInserted}/${observations} points=${pointRowsInserted} skipped=${skippedObservations} (${duration}ms)`,
    )

    return {
      success: true,
      total: items.length,
      observations,
      observationRowsInserted,
      pointRowsInserted,
      skippedObservations,
      cityCodes: uniqueCityCodes,
    }
  } catch (error) {
    const duration = Date.now() - startTime
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[AMSC-RUNWAY] snapshot 失败: cities=${uniqueCityCodes.join(',')} (${duration}ms): ${message}`)
    return {
      success: false,
      total: uniqueCityCodes.length,
      observations: 0,
      observationRowsInserted: 0,
      pointRowsInserted: 0,
      skippedObservations: 0,
      cityCodes: uniqueCityCodes,
      error: message,
    }
  }
}
