import { marketTradingAssets } from '@/scripts/polymarket-market-protocol.mjs'
import { defaultWeatherCities } from '@/app/weather/default-cities'
import { cities as entryCities } from '@/weather-entry/cities'
import { readFile, stat } from 'fs/promises'
import path from 'path'
import { NextRequest, NextResponse } from 'next/server'

import { WEATHER_BACKTEST_FILES, parseWeatherBacktestStudy, type WeatherBacktestHighlight } from '@/app/weather/backtest-studies'
import { weatherCities, type WeatherCity } from '@/app/weather/cities'
import { fetchMetarBatch, metarRowsForCity, localDate, localParts } from './metar/source'
import { saveMetar } from './metar/archive'
import type { MetarRow } from '@/app/weather/metar-temperature'
import { readTafSnapshots } from './taf/archive'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'

type GammaMarket = {
  conditionId?: string
  id?: string
  question?: string
  slug?: string
  groupItemTitle?: string
  description?: string
  resolutionSource?: string
  outcomes?: string | unknown[]
  version?: string
  positionIds?: unknown[]
  clobTokenIds?: string | unknown[]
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
type GammaEvent = { id?: string; closed?: boolean; title?: string; slug?: string; updatedAt?: string; markets?: GammaMarket[] }

function numberOrNull(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function eventDateSlug(date: Date, timezone: string) {
  const parts = localParts(date, timezone)
  const month = new Intl.DateTimeFormat('en-US', { timeZone: timezone, month: 'long' }).format(date).toLowerCase()
  return `${month}-${Number(parts.day)}-${parts.year}`
}

function gammaArray(value: string | unknown[] | undefined): unknown[] {
  try {
    const raw: unknown = typeof value === 'string' ? JSON.parse(value) : value
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

function marketPricesAndTokens(market: GammaMarket) {
  const prices = gammaArray(market.outcomePrices)
  const outcomes = gammaArray(market.outcomes).map(outcome =>
    typeof outcome === 'string' ? outcome.trim().toLowerCase() : '')
  let tokens: unknown[] = []
  try { tokens = marketTradingAssets(market).ids } catch { /* Display prices without actionable IDs. */ }
  const yes = outcomes.indexOf('yes')
  const no = outcomes.indexOf('no')
  const binary = outcomes.length === 2 && yes >= 0 && no >= 0
  const validTokens = binary && tokens.length === 2 && tokens[0] !== tokens[1]
    && tokens.every((token): token is string => typeof token === 'string' && /^[1-9][0-9]{0,77}$/.test(token))
  return {
    yesPrice: numberOrNull(prices[binary ? yes : 0]),
    noPrice: numberOrNull(prices[binary ? no : 1]),
    yesTokenId: validTokens ? tokens[yes] as string : null,
    noTokenId: validTokens ? tokens[no] as string : null,
  }
}

type WeatherCard = ReturnType<typeof makeCityCard>
type MarketResult = { event: GammaEvent | null; error: string | null; fetchedAt: string | null }
type DashboardSnapshot = { success: true; generatedAt: string; source: { metar: string; markets: string }; cards: WeatherCard[] }
type TimedCache<T> = { fetchedAt: number; value: T }

const METAR_FRESH_TTL_MS = 60_000
const METAR_STALE_TTL_MS = 20 * 60_000
const MARKET_FRESH_TTL_MS = 45_000
const DASHBOARD_FRESH_TTL_MS = 20_000
const METAR_BATCH_SIZE = 20
const MARKET_CONCURRENCY = 6

const runtimeState = globalThis as typeof globalThis & {
  __weatherDashboardMetarCache?: Map<string, TimedCache<MetarRow[]>>
  __weatherDashboardMarketCache?: Map<string, TimedCache<MarketResult>>
}
const metarCache = runtimeState.__weatherDashboardMetarCache ?? new Map<string, TimedCache<MetarRow[]>>()
const marketCache = runtimeState.__weatherDashboardMarketCache ?? new Map<string, TimedCache<MarketResult>>()
runtimeState.__weatherDashboardMetarCache = metarCache
runtimeState.__weatherDashboardMarketCache = marketCache

function cacheValue<T>(entry: TimedCache<T> | undefined, maxAgeMs: number) {
  return entry && Date.now() - entry.fetchedAt <= maxAgeMs ? entry.value : null
}

async function loadMetarRows(cities: WeatherCity[]) {
  const rows = new Map<number, MetarRow[]>()
  const errors = new Map<number, string>()
  const freshness = new Map<number, { fetchedAt: string | null; staleFallback: boolean }>()
  const pending: WeatherCity[] = []
  for (const city of cities) {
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
      const started = Date.now()
      const payload = await fetchMetarBatch(group)
      for (const city of group) {
        const date = localDate(new Date(started), city.timezone)
        const cityRows = metarRowsForCity(payload, city, date)
        try { saveMetar(city, date, cityRows, started) }
        catch (error) { console.error('METAR archive write failed', city.airportCode, error) }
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

const highlightCache = new Map<string, { mtimeMs: number; size: number; highlight: WeatherBacktestHighlight }>()

async function loadBacktestHighlights() {
  const highlights = new Map<number, WeatherBacktestHighlight>()
  await Promise.all(Object.entries(WEATHER_BACKTEST_FILES).map(async ([cityId, filename]) => {
    try {
      const reportPath = path.join(process.cwd(), '..', 'output', 'weather', filename)
      const { mtimeMs, size } = await stat(reportPath)
      const cached = highlightCache.get(reportPath)
      if (cached && cached.mtimeMs === mtimeMs && cached.size === size) {
        highlights.set(Number(cityId), cached.highlight)
        return
      }
      const study = parseWeatherBacktestStudy(JSON.parse(await readFile(reportPath, 'utf8')))
      if (!study) return
      const selected = study.selected_by_full_sample_stake_proxy_pnl
      const highlight = {
        checkpoint_local: selected.checkpoint_local,
        threshold_cents: selected.threshold_cents,
        hit_rate: selected.hit_rate,
        total_stake_proxy_pnl_usd: selected.total_stake_proxy_pnl_usd,
      }
      highlightCache.set(reportPath, { mtimeMs, size, highlight })
      highlights.set(Number(cityId), highlight)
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

function makeCityCard(city: WeatherCity, metarRows: MetarRow[], metarError: string | undefined, marketResult: MarketResult, backtest: WeatherBacktestHighlight | null, metarFreshness: { fetchedAt: string | null; staleFallback: boolean }) {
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
      ...marketPricesAndTokens(market),
      conditionId: market.conditionId,
      signingVersion: market.version === 'v2' ? 3 : market.version === 'v1' ? 2 : undefined,
      description: market.description ?? null,
      resolutionSource: market.resolutionSource ?? null,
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
    .map(({ index: _index, description, resolutionSource, ...market }, rank) => rank === 0 &&
      entryCities.some(entry => entry.id === city.id) ? { ...market, description, resolutionSource } : market)

  return {
    city, date, eventHref, eventId: event?.id ?? null, eventClosed: event?.closed ?? false, eventTitle: event?.title || null,
    // The airport cache (including outage fallback) may have been filled before local midnight.
    metarRows: metarRows.filter(row => row.observedAtLocal.slice(0, 10) === date),
    markets: allMarkets.slice(0, 3), allMarkets, errors, backtest,
    dataQuality: {
      marketFetchedAt: marketResult.fetchedAt,
      metarFetchedAt: metarFreshness.fetchedAt,
      metarStaleFallback: metarFreshness.staleFallback,
      marketCoverage: 'all_active_non_archived_markets',
      priceBasis: 'Gamma outcomePrices; display prices, not executable bid/ask or depth',
      metarTimeBasis: 'observedAtUtc currently uses provider reportTime; distinct observation/publication timestamps are not yet exposed',
    },
  }
}

async function buildDashboard(scope: string): Promise<DashboardSnapshot> {
  const cities = scope === 'entry' ? entryCities : scope === 'default' ? defaultWeatherCities : weatherCities
  const marketController = new AbortController()
  const marketTimeout = setTimeout(() => marketController.abort(), 10_000)
  const metarTask = loadMetarRows(cities)
  const marketTask = mapWithConcurrency(cities, MARKET_CONCURRENCY, (city) => loadMarket(city, marketController.signal))
  const backtestTask = scope === 'full' ? loadBacktestHighlights() : new Map<number, WeatherBacktestHighlight>()
  const tafSnapshots = readTafSnapshots(cities.map((city) => city.airportCode))
  const [{ rows, errors, freshness }, markets, backtestHighlights] = await Promise.all([metarTask, marketTask, backtestTask]).finally(() => clearTimeout(marketTimeout))
  return {
    success: true,
    generatedAt: new Date().toISOString(),
    source: { metar: 'AviationWeather.gov', markets: 'Polymarket Gamma API' },
    cards: cities.map((city, index) => ({
      ...makeCityCard(city, rows.get(city.id) ?? [], errors.get(city.id), markets[index], backtestHighlights.get(city.id) ?? null, freshness.get(city.id) ?? { fetchedAt: null, staleFallback: false }),
      taf: tafSnapshots.get(city.airportCode)!.summary,
    })),
  }
}

const snapshots = new Map<string, TimedCache<DashboardSnapshot>>()
const pending = new Map<string, Promise<DashboardSnapshot>>()

export async function GET(request: NextRequest) {
  const started = performance.now()
  const requested = request.nextUrl.searchParams.get('scope')
  if (requested === 'entry' && request.nextUrl.searchParams.get('view') === 'airport') {
    const { rows, errors, freshness } = await loadMetarRows(entryCities)
    const taf = readTafSnapshots(entryCities.map(city => city.airportCode))
    const now = new Date()
    return NextResponse.json({ success: true, cards: entryCities.map(city => {
      const date = localDate(now, city.timezone)
      return {
        cityId: city.id, date, metarRows: (rows.get(city.id) ?? []).filter(row => row.observedAtLocal.slice(0, 10) === date),
        metarError: errors.has(city.id), metarStale: freshness.get(city.id)?.staleFallback ?? false,
        taf: taf.get(city.airportCode)?.summary,
      }
    }) })
  }
  const scope = requested === 'entry' || requested === 'default' || requested === 'market' ? requested : 'full'
  const cached = request.nextUrl.searchParams.get('refresh') === '1' ? null : cacheValue(snapshots.get(scope), DASHBOARD_FRESH_TTL_MS)
  let snapshot = cached
  if (!snapshot) {
    let task = pending.get(scope)
    if (!task) {
      task = buildDashboard(scope).then(result => {
        snapshots.set(scope, { fetchedAt: Date.now(), value: result })
        return result
      }).finally(() => pending.delete(scope))
      pending.set(scope, task)
    }
    snapshot = await task
  }
  return NextResponse.json(snapshot, { headers: { 'Server-Timing': `dashboard;dur=${(performance.now() - started).toFixed(1)}` } })
}
