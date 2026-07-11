import { marketTemperatureUnit, type MarketTemperatureUnit } from './metar-polling-schedule'

const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'
const DEFAULT_TIMEOUT_MS = 8_000
const DEFAULT_USER_AGENT = 'Polylite-METAR/1.0'

type AviationMetarJson = {
  icaoId?: unknown
  receiptTime?: unknown
  obsTime?: unknown
  reportTime?: unknown
  temp?: unknown
  dewp?: unknown
  metarType?: unknown
  rawOb?: unknown
}

export type ParsedMetarTemperatureSource = 'precision_group' | 'json' | 'main_group'

export type ParsedMetarObservation = {
  icao: string
  metarType: 'METAR' | 'SPECI' | 'UNKNOWN'
  observedAt: string
  receivedAt: string | null
  raw: string
  temperatureC: number
  temperatureF: number
  marketTemperatureUnit: MarketTemperatureUnit
  marketTemperature: number
  temperatureSource: ParsedMetarTemperatureSource
  dedupeKey: string
}

export type FetchAviationMetarOptions = {
  timeoutMs?: number
  userAgent?: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

function finiteNumber(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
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

function isoTimestamp(value: unknown) {
  if (typeof value === 'string') {
    const timestamp = Date.parse(value)
    return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null
  }
  const seconds = finiteNumber(value)
  if (seconds == null) return null
  const timestamp = seconds * 1000
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null
}

function metarType(value: unknown): ParsedMetarObservation['metarType'] {
  if (value === 'METAR' || value === 'SPECI') return value
  return 'UNKNOWN'
}

export function parseAviationMetarObservation(input: AviationMetarJson): ParsedMetarObservation | null {
  const icao = normalizedIcao(input.icaoId)
  const raw = typeof input.rawOb === 'string' ? input.rawOb.trim() : ''
  const observedAt = isoTimestamp(input.obsTime)
  if (!icao || !raw || !observedAt) return null

  const precisionTemperature = parseMetarPrecisionTemperature(raw)
  const jsonTemperature = finiteNumber(input.temp)
  const mainTemperature = parseMetarMainTemperature(raw)
  const temperatureC = precisionTemperature ?? jsonTemperature ?? mainTemperature
  if (temperatureC == null) return null

  const temperatureSource: ParsedMetarTemperatureSource =
    precisionTemperature != null ? 'precision_group' : jsonTemperature != null ? 'json' : 'main_group'
  const temperatureF = celsiusToFahrenheit(temperatureC)
  const unit = marketTemperatureUnit(icao)

  return {
    icao,
    metarType: metarType(input.metarType),
    observedAt,
    receivedAt: isoTimestamp(input.receiptTime),
    raw,
    temperatureC,
    temperatureF,
    marketTemperatureUnit: unit,
    marketTemperature: unit === 'F' ? temperatureF : temperatureC,
    temperatureSource,
    dedupeKey: `${icao}:${observedAt}:${metarType(input.metarType)}`,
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

export async function fetchLatestAviationMetars(
  icaos: ReadonlyArray<string>,
  options: FetchAviationMetarOptions = {},
): Promise<ParsedMetarObservation[]> {
  const ids = uniqueIcaos(icaos)
  if (!ids.length) return []

  const controller = new AbortController()
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs! > 0 ? options.timeoutMs! : DEFAULT_TIMEOUT_MS
  const timeout = setTimeout(() => controller.abort(new Error('AviationWeather METAR request timed out')), timeoutMs)
  const abortFromCaller = () => controller.abort(options.signal?.reason)
  options.signal?.addEventListener('abort', abortFromCaller, { once: true })

  try {
    const url = new URL(AVIATION_METAR_URL)
    url.searchParams.set('ids', ids.join(','))
    url.searchParams.set('format', 'json')
    const fetchImpl = options.fetchImpl ?? fetch
    const response = await fetchImpl(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': options.userAgent?.trim() || DEFAULT_USER_AGENT,
      },
      cache: 'no-store',
      signal: controller.signal,
    })

    if (response.status === 204) return []
    if (!response.ok) throw new Error(`AviationWeather METAR request failed: HTTP ${response.status}`)

    const payload: unknown = await response.json()
    if (!Array.isArray(payload)) throw new Error('AviationWeather METAR response is not an array')
    return latestByIcao(
      payload
        .map((item) => parseAviationMetarObservation(item as AviationMetarJson))
        .filter((item): item is ParsedMetarObservation => item != null),
    )
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', abortFromCaller)
  }
}
