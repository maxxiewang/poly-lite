import { readFile } from 'fs/promises'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'

import { WEATHER_BACKTEST_FILES, parseWeatherBacktestStudy, type WeatherBacktestHighlight } from '@/app/weather/backtest-studies'
import { weatherCities, type WeatherCity } from '@/app/weather/cities'
import { nwsHigh, parseNwsObservations, type NwsObservation } from '@/app/weather/nws-observations'
import { summarizeTaf } from '@/app/weather/taf'
import { loadTafReports } from './taf/data'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'
const SYNOPTIC_TIMESERIES_URL = 'https://api.synopticdata.com/v2/stations/timeseries'
const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
// Only ZSQD has had its market resolution station and metric unit checked against the rules.
const NWS_SETTLEMENT_CITY_ID = 49

type AviationMetarRecord = { icaoId?: string; reportTime?: string; rawOb?: string }
type GammaMarket = {
  id?: string
  question?: string
  slug?: string
  groupItemTitle?: string
  outcomePrices?: string | unknown[]
  volume?: number | string
  volumeNum?: number
  liquidity?: number | string
  liquidityNum?: number
  active?: boolean
  closed?: boolean
  archived?: boolean
  acceptingOrders?: boolean
  updatedAt?: string
}
type GammaEvent = { title?: string; slug?: string; updatedAt?: string; markets?: GammaMarket[] }

function numberOrNull(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function parseTemperature(rawText: string) {
  const match = rawText.match(/\s(M?\d{2})\/(M?\d{2})\s/)
  if (!match) return { tempC: null, dewpointC: null }
  const parse = (token: string) => numberOrNull(token.startsWith('M') ? `-${token.slice(1)}` : token)
  return { tempC: parse(match[1]), dewpointC: parse(match[2]) }
}

function localParts(date: Date, timezone: string) {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(date).map((part) => [part.type, part.value]),
  )
  return { year: values.year, month: values.month, day: values.day, hour: values.hour === '24' ? '00' : values.hour, minute: values.minute }
}

function localDate(date: Date, timezone: string) {
  const parts = localParts(date, timezone)
  return `${parts.year}-${parts.month}-${parts.day}`
}

function eventDateSlug(date: Date, timezone: string) {
  const parts = localParts(date, timezone)
  const month = new Intl.DateTimeFormat('en-US', { timeZone: timezone, month: 'long' }).format(date).toLowerCase()
  return `${month}-${Number(parts.day)}-${parts.year}`
}

function parseOutcomePrices(value: GammaMarket['outcomePrices']) {
  const raw = typeof value === 'string' ? (() => { try { return JSON.parse(value) } catch { return [] } })() : value
  return Array.isArray(raw) ? { yesPrice: numberOrNull(raw[0]), noPrice: numberOrNull(raw[1]) } : { yesPrice: null, noPrice: null }
}

type MetarRow = { observedAtUtc: string; observedAtLocal: string; tempC: number | null; dewpointC: number | null; rawText: string }
type NwsResult = { status: 'available' | 'empty' | 'failed' | 'unconfigured' | 'stale'; rows: NwsObservation[]; fetchedAt: string | null }
type WeatherCard = ReturnType<typeof makeCityCard>
type MarketResult = { event: GammaEvent | null; error: string | null; fetchedAt: string | null }
type DashboardSnapshot = { success: true; generatedAt: string; source: { metar: string; nws: string; markets: string }; cards: WeatherCard[] }
type TimedCache<T> = { fetchedAt: number; value: T }

const METAR_FRESH_TTL_MS = 60_000
const METAR_STALE_TTL_MS = 20 * 60_000
const MARKET_FRESH_TTL_MS = 45_000
const DASHBOARD_FRESH_TTL_MS = 20_000
const NWS_FRESH_TTL_MS = 60_000
const NWS_STALE_TTL_MS = 20 * 60_000
const METAR_BATCH_SIZE = 20
const MARKET_CONCURRENCY = 6

const runtimeState = globalThis as typeof globalThis & {
  __weatherDashboardMetarCache?: Map<string, TimedCache<MetarRow[]>>
  __weatherDashboardMarketCache?: Map<string, TimedCache<MarketResult>>
  __weatherDashboardSnapshot?: TimedCache<DashboardSnapshot>
  __weatherDashboardInFlight?: Promise<DashboardSnapshot>
  __weatherDashboardNwsCache?: TimedCache<NwsObservation[]>
}
const metarCache = runtimeState.__weatherDashboardMetarCache ?? new Map<string, TimedCache<MetarRow[]>>()
const marketCache = runtimeState.__weatherDashboardMarketCache ?? new Map<string, TimedCache<MarketResult>>()
runtimeState.__weatherDashboardMetarCache = metarCache
runtimeState.__weatherDashboardMarketCache = marketCache

function cacheValue<T>(entry: TimedCache<T> | undefined, maxAgeMs: number) {
  return entry && Date.now() - entry.fetchedAt <= maxAgeMs ? entry.value : null
}

function airportCode(record: AviationMetarRecord) {
  return record.icaoId?.trim().toUpperCase()
    || record.rawOb?.match(/^(?:(?:METAR|SPECI)\s+)?(?:COR\s+)?([A-Z0-9]{4})\b/i)?.[1]?.toUpperCase()
    || null
}

function metarRowsForCity(payload: AviationMetarRecord[], city: WeatherCity) {
  const date = localDate(new Date(), city.timezone)
  return payload
    .filter((record) => airportCode(record) === city.airportCode)
    .map((record) => {
      const observedAt = new Date(record.reportTime || '')
      if (Number.isNaN(observedAt.getTime()) || !record.rawOb) return null
      const parts = localParts(observedAt, city.timezone)
      return {
        observedAtUtc: observedAt.toISOString(),
        observedAtLocal: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`,
        localDate: `${parts.year}-${parts.month}-${parts.day}`,
        ...parseTemperature(record.rawOb),
        rawText: record.rawOb,
      }
    })
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .filter((row) => row.localDate === date)
    .sort((left, right) => right.observedAtUtc.localeCompare(left.observedAtUtc))
    .map(({ localDate: _localDate, ...row }) => row)
}

async function fetchMetarBatch(cities: WeatherCity[]) {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const ids = cities.map((city) => city.airportCode).join(',')
      const response = await fetch(`${AVIATION_METAR_URL}?ids=${encodeURIComponent(ids)}&format=json&hours=24`, {
        cache: 'no-store', signal: AbortSignal.timeout(8_000),
      })
      if (!response.ok) throw new Error(`AviationWeather ${response.status}`)
      return await response.json() as AviationMetarRecord[]
    } catch (error) {
      lastError = error
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 350))
    }
  }
  throw lastError instanceof Error ? lastError : new Error('AviationWeather unavailable')
}

async function loadMetarRows() {
  const rows = new Map<number, MetarRow[]>()
  const errors = new Map<number, string>()
  const freshness = new Map<number, { fetchedAt: string | null; staleFallback: boolean }>()
  const pending: WeatherCity[] = []
  for (const city of weatherCities) {
    const cached = cacheValue(metarCache.get(city.airportCode), METAR_FRESH_TTL_MS)
    if (cached) {
      rows.set(city.id, cached)
      freshness.set(city.id, { fetchedAt: new Date(metarCache.get(city.airportCode)!.fetchedAt).toISOString(), staleFallback: false })
    }
    else pending.push(city)
  }
  const groups = Array.from({ length: Math.ceil(pending.length / METAR_BATCH_SIZE) }, (_, index) => pending.slice(index * METAR_BATCH_SIZE, (index + 1) * METAR_BATCH_SIZE))
  await Promise.all(groups.map(async (group) => {
    try {
      const payload = await fetchMetarBatch(group)
      for (const city of group) {
        const cityRows = metarRowsForCity(payload, city)
        metarCache.set(city.airportCode, { fetchedAt: Date.now(), value: cityRows })
        rows.set(city.id, cityRows)
        freshness.set(city.id, { fetchedAt: new Date(metarCache.get(city.airportCode)!.fetchedAt).toISOString(), staleFallback: false })
      }
    } catch {
      for (const city of group) {
        const stale = cacheValue(metarCache.get(city.airportCode), METAR_STALE_TTL_MS)
        if (stale) {
          rows.set(city.id, stale)
          freshness.set(city.id, { fetchedAt: new Date(metarCache.get(city.airportCode)!.fetchedAt).toISOString(), staleFallback: true })
          errors.set(city.id, 'METAR 刷新失败，当前为旧缓存')
        }
        else {
          rows.set(city.id, [])
          freshness.set(city.id, { fetchedAt: null, staleFallback: false })
          errors.set(city.id, 'METAR 暂不可用')
        }
      }
    }
  }))
  return { rows, errors, freshness }
}

async function loadNwsRows(city: WeatherCity, forceRefresh: boolean): Promise<NwsResult> {
  const token = process.env.SYNOPTIC_API_TOKEN?.trim()
  if (!token) return { status: 'unconfigured', rows: [], fetchedAt: null }
  const cached = runtimeState.__weatherDashboardNwsCache
  const today = localDate(new Date(), city.timezone)
  // A cache from before the station's local midnight must never supply today's high.
  const sameDay = cached && localDate(new Date(cached.fetchedAt), city.timezone) === today
  const fresh = !forceRefresh && sameDay ? cacheValue(cached, NWS_FRESH_TTL_MS) : null
  if (fresh) return { status: fresh.length ? 'available' : 'empty', rows: fresh, fetchedAt: new Date(cached!.fetchedAt).toISOString() }

  try {
    const query = new URLSearchParams({
      stid: city.airportCode,
      recent: '4320', // The WRH page's default window is 72 hours; filter to the airport's local date below.
      vars: 'air_temp',
      units: 'metric',
      obtimezone: 'UTC',
      showemptystations: '1',
      hfmetars: '1',
      token,
    })
    const response = await fetch(`${SYNOPTIC_TIMESERIES_URL}?${query}`, { cache: 'no-store', signal: AbortSignal.timeout(8_000) })
    if (!response.ok) throw new Error(`Synoptic ${response.status}`)
    const rows = parseNwsObservations(await response.json(), city.airportCode, city.timezone, today)
    const fetchedAt = Date.now()
    runtimeState.__weatherDashboardNwsCache = { fetchedAt, value: rows }
    return { status: rows.length ? 'available' : 'empty', rows, fetchedAt: new Date(fetchedAt).toISOString() }
  } catch {
    const stale = sameDay ? cacheValue(cached, NWS_STALE_TTL_MS) : null
    return stale
      ? { status: 'stale', rows: stale, fetchedAt: new Date(cached!.fetchedAt).toISOString() }
      : { status: 'failed', rows: [], fetchedAt: null }
  }
}

async function loadMarket(city: WeatherCity, signal: AbortSignal): Promise<MarketResult> {
  const now = new Date()
  const slug = `highest-temperature-in-${city.nameEn.toLowerCase().replace(/\s+/g, '-')}-on-${eventDateSlug(now, city.timezone)}`
  const cached = cacheValue(marketCache.get(slug), MARKET_FRESH_TTL_MS)
  if (cached) return cached
  try {
    const response = await fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, {
      cache: 'no-store', signal,
    })
    if (!response.ok) throw new Error(`Gamma ${response.status}`)
    const value = { event: (await response.json() as GammaEvent[])[0] ?? null, error: null, fetchedAt: new Date().toISOString() }
    marketCache.set(slug, { fetchedAt: Date.now(), value })
    return value
  } catch {
    return { event: null, error: '盘口暂不可用', fetchedAt: null }
  }
}

async function loadBacktestHighlights() {
  const highlights = new Map<number, WeatherBacktestHighlight>()
  await Promise.all(Object.entries(WEATHER_BACKTEST_FILES).map(async ([cityId, filename]) => {
    try {
      const reportPath = path.join(process.cwd(), '..', 'output', 'weather', filename)
      const study = parseWeatherBacktestStudy(JSON.parse(await readFile(reportPath, 'utf8')))
      if (!study) return
      const selected = study.selected_by_full_sample_stake_proxy_pnl
      highlights.set(Number(cityId), {
        checkpoint_local: selected.checkpoint_local,
        threshold_cents: selected.threshold_cents,
        hit_rate: selected.hit_rate,
        total_stake_proxy_pnl_usd: selected.total_stake_proxy_pnl_usd,
      })
    } catch {
      // The live weather card remains available even if an optional study file is unavailable.
    }
  }))
  return highlights
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, mapper: (item: T) => Promise<R>) {
  const results = new Array<R>(items.length)
  let nextIndex = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++
      results[index] = await mapper(items[index])
    }
  }))
  return results
}

function makeCityCard(city: WeatherCity, metarRows: MetarRow[], metarError: string | undefined, marketResult: MarketResult, backtest: WeatherBacktestHighlight | null, metarFreshness: { fetchedAt: string | null; staleFallback: boolean }, nwsResult: NwsResult | null) {
  const now = new Date()
  const date = localDate(now, city.timezone)
  const slug = `highest-temperature-in-${city.nameEn.toLowerCase().replace(/\s+/g, '-')}-on-${eventDateSlug(now, city.timezone)}`
  const eventHref = `https://polymarket.com/event/${slug}`
  const errors = [metarError, marketResult.error, !marketResult.error && !marketResult.event ? '当地日期暂无 Polymarket 天气市场' : null].filter((item): item is string => Boolean(item))
  const event = marketResult.event
  const allMarkets = (event?.markets ?? [])
    .filter((market) => market.active && !market.closed && !market.archived)
    .map((market, index) => ({
      id: market.id || `${city.id}-${index}`,
      label: market.groupItemTitle || market.question || '未命名档位',
      ...parseOutcomePrices(market.outcomePrices),
      volume: numberOrNull(market.volumeNum ?? market.volume),
      liquidity: numberOrNull(market.liquidityNum ?? market.liquidity),
      acceptingOrders: Boolean(market.acceptingOrders),
      updatedAt: market.updatedAt || event?.updatedAt || null,
      index,
    }))
    // Keep the focus-weather ranking: highest displayed Yes price first, then
    // volume and liquidity. Only the three strongest displayed outcomes are
    // part of the lightweight homepage.
    .sort((left, right) =>
      (right.yesPrice ?? -1) - (left.yesPrice ?? -1)
      || (right.volume ?? -1) - (left.volume ?? -1)
      || (right.liquidity ?? -1) - (left.liquidity ?? -1)
      || left.index - right.index,
    )
    .map(({ index: _index, ...market }) => market)

  return {
    city, date, eventHref, eventTitle: event?.title || null, metarRows,
    nws: nwsResult ? { ...nwsResult, high: nwsHigh(nwsResult.rows), stationId: city.airportCode, sourceHref: `https://www.weather.gov/wrh/timeseries?site=${city.airportCode.toLowerCase()}&units=metric` } : null,
    markets: allMarkets.slice(0, 3), allMarkets, errors, backtest,
    dataQuality: {
      marketFetchedAt: marketResult.fetchedAt,
      metarFetchedAt: metarFreshness.fetchedAt,
      metarStaleFallback: metarFreshness.staleFallback,
      nwsFetchedAt: nwsResult?.fetchedAt ?? null,
      nwsStatus: nwsResult?.status ?? null,
      marketCoverage: 'all_active_non_archived_markets',
      priceBasis: 'Gamma outcomePrices; display prices, not executable bid/ask or depth',
      metarTimeBasis: 'observedAtUtc currently uses provider reportTime; distinct observation/publication timestamps are not yet exposed',
    },
  }
}

async function buildDashboard(forceRefresh: boolean): Promise<DashboardSnapshot> {
  const marketController = new AbortController()
  const marketTimeout = setTimeout(() => marketController.abort(), 10_000)
  const metarTask = loadMetarRows()
  const marketTask = mapWithConcurrency(weatherCities, MARKET_CONCURRENCY, (city) => loadMarket(city, marketController.signal))
  const backtestTask = loadBacktestHighlights()
  const nwsCity = weatherCities.find((city) => city.id === NWS_SETTLEMENT_CITY_ID)
  const nwsTask = nwsCity ? loadNwsRows(nwsCity, forceRefresh) : Promise.resolve(null)
  const tafTask = loadTafReports(weatherCities.map((city) => city.airportCode), forceRefresh)
  const [{ rows, errors, freshness }, markets, backtestHighlights, nwsResult, tafResult] = await Promise.all([metarTask, marketTask, backtestTask, nwsTask, tafTask]).finally(() => clearTimeout(marketTimeout))
  return {
    success: true,
    generatedAt: new Date().toISOString(),
    source: { metar: 'AviationWeather.gov', nws: 'NWS WRH / Synoptic', markets: 'Polymarket Gamma API' },
    cards: weatherCities.map((city, index) => ({
      ...makeCityCard(city, rows.get(city.id) ?? [], errors.get(city.id), markets[index], backtestHighlights.get(city.id) ?? null, freshness.get(city.id) ?? { fetchedAt: null, staleFallback: false }, city.id === NWS_SETTLEMENT_CITY_ID ? nwsResult : null),
      taf: tafResult.failed.has(city.airportCode)
        ? { status: 'failed' as const, maxima: [], issueTimeUtc: null, validFromUtc: null, validToUtc: null }
        : summarizeTaf(tafResult.reports.get(city.airportCode) ?? []),
    })),
  }
}

export async function GET(request: NextRequest) {
  const forceRefresh = request.nextUrl.searchParams.get('refresh') === '1'
  const cached = forceRefresh ? null : cacheValue(runtimeState.__weatherDashboardSnapshot, DASHBOARD_FRESH_TTL_MS)
  if (cached) return NextResponse.json(cached)
  if (!runtimeState.__weatherDashboardInFlight) {
    runtimeState.__weatherDashboardInFlight = buildDashboard(forceRefresh)
      .then((snapshot) => {
        runtimeState.__weatherDashboardSnapshot = { fetchedAt: Date.now(), value: snapshot }
        return snapshot
      })
      .finally(() => { runtimeState.__weatherDashboardInFlight = undefined })
  }
  return NextResponse.json(await runtimeState.__weatherDashboardInFlight)
}
