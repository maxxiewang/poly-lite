import { createHash } from 'node:crypto'

import { marketTemperatureUnit, type MarketTemperatureUnit } from './metar-polling-schedule'

const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'
const IEM_METAR_URL = 'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py'
const SKYVIEWER_STANDARD_METAR_URL = 'https://standard.data-api.skyviewor.host/v1/metar/observation'
const SKYVIEWER_ZSJN_STATION = 'ZSJN'
const DEFAULT_TIMEOUT_MS = 12_000
const DEFAULT_RETRIES = 2
const DEFAULT_USER_AGENT = 'Polylite-METAR/1.0'

export type ParsedMetarTemperatureSource = 'precision_group' | 'main_group'

export type ParsedMetarObservation = {
  icao: string
  metarType: 'METAR' | 'SPECI' | 'UNKNOWN'
  isCorrection: boolean
  observedAt: string
  receivedAt: string | null
  raw: string
  temperatureC: number
  temperatureF: number
  marketTemperatureUnit: MarketTemperatureUnit
  marketTemperature: number
  temperatureSource: ParsedMetarTemperatureSource
  identityKey: string
  contentHash: string
  dedupeKey: string
}

export type FetchAviationMetarOptions = {
  timeoutMs?: number
  userAgent?: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  hours?: number
  retries?: number
  retryDelayMs?: number
}

type SkyviewerMetarResponse = {
  code?: number
  message?: string
  data?: {
    records?: Array<{
      observation_time?: string
      raw_metar?: string
    }>
  }
}

function normalizedIcao(value: unknown) {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toUpperCase()
  return /^[A-Z0-9]{4}$/.test(normalized) ? normalized : null
}

function signedTenths(sign: string, digits: string) {
  const value = Number(digits) / 10
  return sign === '1' ? -value : value
}

export function parseMetarPrecisionTemperature(raw: string) {
  const match = raw.match(/(?:^|\s)T([01])(\d{3})([01])(\d{3})(?=\s|$)/)
  return match ? signedTenths(match[1], match[2]) : null
}

function parseWholeTemperature(token: string) {
  if (!/^(?:M?\d{2})$/.test(token)) return null
  return token.startsWith('M') ? -Number(token.slice(1)) : Number(token)
}

export function parseMetarMainTemperature(raw: string) {
  const match = raw.match(/(?:^|\s)(M?\d{2})\/(?:M?\d{2}|\/\/)(?=\s|$)/)
  return match ? parseWholeTemperature(match[1]) : null
}

export function celsiusToFahrenheit(temperatureC: number) {
  return (temperatureC * 9) / 5 + 32
}

function metarObservationTime(day: string, hour: string, minute: string, referenceAt: Date) {
  const candidates = [-1, 0, 1].map((monthOffset) =>
    new Date(
      Date.UTC(
        referenceAt.getUTCFullYear(),
        referenceAt.getUTCMonth() + monthOffset,
        Number(day),
        Number(hour),
        Number(minute),
      ),
    ),
  )
  const referenceMs = referenceAt.getTime()
  return candidates.reduce((closest, candidate) =>
    Math.abs(candidate.getTime() - referenceMs) < Math.abs(closest.getTime() - referenceMs) ? candidate : closest,
  )
}

export function parseAviationRawMetarObservation(rawText: string, receivedAt = new Date()): ParsedMetarObservation | null {
  const raw = rawText.trim()
  const header = raw.match(/^(METAR|SPECI)(?:\s+(COR))?\s+([A-Z0-9]{4})\s+(\d{2})(\d{2})(\d{2})Z\b/)
  if (!header) return null

  const [, rawMetarType, correction, rawIcao, day, hour, minute] = header
  const metarType: ParsedMetarObservation['metarType'] = rawMetarType === 'SPECI' ? 'SPECI' : 'METAR'
  const icao = normalizedIcao(rawIcao)
  if (!icao) return null
  const observedAt = metarObservationTime(day, hour, minute, receivedAt).toISOString()
  const precisionTemperature = parseMetarPrecisionTemperature(raw)
  const mainTemperature = parseMetarMainTemperature(raw)
  const temperatureC = precisionTemperature ?? mainTemperature
  if (temperatureC == null) return null

  const temperatureSource: ParsedMetarTemperatureSource = precisionTemperature != null ? 'precision_group' : 'main_group'
  const temperatureF = celsiusToFahrenheit(temperatureC)
  const unit = marketTemperatureUnit(icao)
  const identityKey = `${icao}:${observedAt}:${metarType}`
  const contentHash = createHash('sha256').update(raw).digest('hex')

  return {
    icao,
    metarType,
    isCorrection: correction === 'COR' || /\sCOR(?:\s|$)/.test(raw),
    observedAt,
    receivedAt: receivedAt.toISOString(),
    raw,
    temperatureC,
    temperatureF,
    marketTemperatureUnit: unit,
    marketTemperature: unit === 'F' ? temperatureF : temperatureC,
    temperatureSource,
    identityKey,
    contentHash,
    dedupeKey: `${identityKey}:${contentHash}`,
  }
}

function uniqueIcaos(icaos: ReadonlyArray<string>) {
  return Array.from(new Set(icaos.map((icao) => normalizedIcao(icao)).filter((icao): icao is string => icao != null)))
}

function latestByIcao(rows: ParsedMetarObservation[]) {
  const latest = new Map<string, ParsedMetarObservation>()
  for (const row of rows) {
    const current = latest.get(row.icao)
    if (!current || Date.parse(row.observedAt) > Date.parse(current.observedAt)) latest.set(row.icao, row)
  }
  return Array.from(latest.values())
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function fetchAviationMetarHistory(
  icaos: ReadonlyArray<string>,
  options: FetchAviationMetarOptions = {},
): Promise<ParsedMetarObservation[]> {
  const ids = uniqueIcaos(icaos)
  if (!ids.length) return []

  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs! > 0 ? options.timeoutMs! : DEFAULT_TIMEOUT_MS
  const retries = Number.isFinite(options.retries) ? Math.max(0, Math.min(5, Math.floor(options.retries!))) : DEFAULT_RETRIES
  const retryDelayMs = Number.isFinite(options.retryDelayMs) ? Math.max(0, options.retryDelayMs!) : 500
  const url = new URL(AVIATION_METAR_URL)
  url.searchParams.set('ids', ids.join(','))
  url.searchParams.set('format', 'raw')
  if (Number.isFinite(options.hours) && options.hours != null && options.hours > 0) {
    url.searchParams.set('hours', String(Math.min(Math.floor(options.hours), 24)))
  }
  const fetchImpl = options.fetchImpl ?? fetch
  let lastError: unknown = null

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (options.signal?.aborted) throw options.signal.reason
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(new Error('AviationWeather METAR request timed out')), timeoutMs)
    const abortFromCaller = () => controller.abort(options.signal?.reason)
    options.signal?.addEventListener('abort', abortFromCaller, { once: true })
    const startedAt = Date.now()
    try {
      const response = await fetchImpl(url, {
        headers: {
          Accept: 'text/plain',
          'User-Agent': options.userAgent?.trim() || DEFAULT_USER_AGENT,
        },
        cache: 'no-store',
        signal: controller.signal,
      })
      if (response.status === 204) return []
      if (!response.ok) throw new Error(`AviationWeather METAR request failed: HTTP ${response.status}`)

      const receivedAt = new Date()
      const payload = await response.text()
      return payload
        .split(/\r?\n/)
        .map((line) => parseAviationRawMetarObservation(line, receivedAt))
        .filter((item): item is ParsedMetarObservation => item != null)
        .sort((left, right) => Date.parse(left.observedAt) - Date.parse(right.observedAt))
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason
      lastError = error
      console.warn(
        `[AVIATION-METAR-FETCH] stations=${ids.join(',')} attempt=${attempt + 1}/${retries + 1} duration_ms=${Date.now() - startedAt} error=${error instanceof Error ? error.message : String(error)}`,
      )
    } finally {
      clearTimeout(timeout)
      options.signal?.removeEventListener('abort', abortFromCaller)
    }
    if (attempt < retries) await wait(retryDelayMs * (attempt + 1))
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

/**
 * Paid China-only production fallback. This is intentionally limited to ZSJN:
 * call it only after AviationWeather has returned no usable observations.
 */
export async function fetchSkyviewerZsjnMetarHistory(options: { hours?: number; timeoutMs?: number } = {}) {
  const apiKey = process.env.SKYVIEWER_API_KEY?.trim()
  if (!apiKey) throw new Error('Skyviewer ZSJN fallback is not configured')
  const endAt = new Date()
  const hours = Math.max(24, Math.min(72, Math.floor(options.hours ?? 26)))
  const startAt = new Date(endAt.getTime() - hours * 60 * 60_000)
  const url = new URL(SKYVIEWER_STANDARD_METAR_URL)
  url.searchParams.set('stations', SKYVIEWER_ZSJN_STATION)
  url.searchParams.set('start_time', startAt.toISOString())
  url.searchParams.set('end_time', endAt.toISOString())
  url.searchParams.set('elements', 'all')
  url.searchParams.set('include_speci', 'true')

  const response = await fetch(url, {
    cache: 'no-store',
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(options.timeoutMs ?? 12_000),
  })
  const payload = await response.json() as SkyviewerMetarResponse
  if (!response.ok || payload.code !== 0) {
    throw new Error(`Skyviewer ZSJN METAR request failed: ${payload.message || `HTTP ${response.status}`}`)
  }
  const receivedAt = new Date()
  return (payload.data?.records ?? [])
    .map((record) => typeof record.raw_metar === 'string'
      ? parseAviationRawMetarObservation(record.raw_metar, record.observation_time ? new Date(record.observation_time) : receivedAt)
      : null)
    .filter((row): row is ParsedMetarObservation => row != null)
    .sort((left, right) => Date.parse(left.observedAt) - Date.parse(right.observedAt))
}

function iemUtcDateParameters(prefix: '1' | '2', value: Date) {
  return {
    [`year${prefix}`]: String(value.getUTCFullYear()),
    [`month${prefix}`]: String(value.getUTCMonth() + 1),
    [`day${prefix}`]: String(value.getUTCDate()),
  }
}

export function parseIemMetarCsv(payload: string, receivedAt = new Date()) {
  const rows: ParsedMetarObservation[] = []
  for (const line of payload.split(/\r?\n/).slice(1)) {
    const firstComma = line.indexOf(',')
    const secondComma = firstComma < 0 ? -1 : line.indexOf(',', firstComma + 1)
    if (secondComma < 0) continue
    const validText = line.slice(firstComma + 1, secondComma).trim()
    const rawText = line.slice(secondComma + 1).trim()
    if (!rawText) continue
    const validAt = new Date(`${validText.replace(' ', 'T')}:00Z`)
    const referenceAt = Number.isNaN(validAt.getTime()) ? receivedAt : validAt
    const normalizedRaw = /^(?:METAR|SPECI)\s/.test(rawText) ? rawText : `METAR ${rawText}`
    const parsed = parseAviationRawMetarObservation(normalizedRaw, referenceAt)
    if (parsed) rows.push({ ...parsed, receivedAt: receivedAt.toISOString() })
  }
  return rows.sort((left, right) => Date.parse(left.observedAt) - Date.parse(right.observedAt))
}

export async function fetchIemMetarHistory(
  icao: string,
  options: { hours?: number; endAt?: Date; timeoutMs?: number } = {},
) {
  const station = normalizedIcao(icao)
  if (!station) return []
  const endAt = options.endAt ?? new Date()
  const hours = Math.max(24, Math.min(72, Math.floor(options.hours ?? 27)))
  const startAt = new Date(endAt.getTime() - hours * 60 * 60_000)
  // IEM's second date is exclusive at 00Z, so include the following UTC day.
  const exclusiveEnd = new Date(Date.UTC(
    endAt.getUTCFullYear(), endAt.getUTCMonth(), endAt.getUTCDate() + 1,
  ))
  const url = new URL(IEM_METAR_URL)
  const parameters: Record<string, string> = {
    station,
    data: 'metar',
    tz: 'Etc/UTC',
    format: 'onlycomma',
    latlon: 'no',
    elev: 'no',
    missing: 'empty',
    trace: 'empty',
    direct: 'no',
    ...iemUtcDateParameters('1', startAt),
    ...iemUtcDateParameters('2', exclusiveEnd),
  }
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value)
  url.searchParams.append('report_type', '1')
  url.searchParams.append('report_type', '2')
  const response = await fetch(url, {
    cache: 'no-store',
    headers: { Accept: 'text/plain', 'User-Agent': DEFAULT_USER_AGENT },
    signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
  })
  if (!response.ok) throw new Error(`IEM METAR request failed: HTTP ${response.status}`)
  const payload = await response.text()
  if (!payload.startsWith('station,valid,metar')) {
    throw new Error(`IEM METAR returned unexpected payload: ${payload.replace(/\s+/g, ' ').slice(0, 160)}`)
  }
  return parseIemMetarCsv(payload, new Date())
    .filter((row) => Date.parse(row.observedAt) >= startAt.getTime() && Date.parse(row.observedAt) <= endAt.getTime())
}

export async function fetchLatestAviationMetars(
  icaos: ReadonlyArray<string>,
  options: FetchAviationMetarOptions = {},
): Promise<ParsedMetarObservation[]> {
  const rows = await fetchAviationMetarHistory(icaos, options)
  return latestByIcao(rows)
}
