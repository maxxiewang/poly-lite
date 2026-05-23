import { cities as fallbackCities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { weatherCityRepository, type WeatherCityWithTradingLogs } from '@/database/repositories/weather-city-repository'
import type { KillshotBucket, KillshotCandidate, KillshotRegion, KillshotScanResult } from './types'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'
const CACHE_TTL_MS = 45_000
const FETCH_CHUNK_SIZE = 8

type GammaMarket = {
  id?: string
  question?: string
  slug?: string
  groupItemTitle?: string
  outcomePrices?: string | unknown[]
  outcomes?: string | unknown[]
  clobTokenIds?: string | unknown[]
  conditionId?: string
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

type GammaEvent = {
  id?: string
  slug?: string
  title?: string
  markets?: GammaMarket[]
}

type ScanOptions = {
  force?: boolean
  regions?: KillshotRegion[]
  dateSlug?: string
  cityId?: number | null
}

const DEFAULT_REGIONS: KillshotRegion[] = ['all']
const REGION_ORDER: KillshotRegion[] = ['asia', 'europe', 'americas', 'other']

function mapWeatherCity(row: WeatherCityWithTradingLogs): City {
  return {
    id: row.legacy_id ?? row.id,
    dbId: row.id,
    nameEn: row.name_en,
    nameCn: row.name_cn,
    country: row.country,
    countryEn: row.country_en,
    timezone: row.timezone,
    utcOffset: row.utc_offset ?? '',
    airportName: row.airport_name ?? undefined,
    airportCode: row.airport_code ?? undefined,
    latitude: row.latitude ?? undefined,
    longitude: row.longitude ?? undefined,
    grade: row.grade,
    tradingNotesLog: row.latest_trading_note ?? row.trading_notes_log,
    tradingLogs: row.trading_logs.map((log) => ({
      id: log.id,
      note: log.note,
      source: log.source,
      createdAt: log.created_at,
      updatedAt: log.updated_at,
    })),
  }
}

export function normalizeKillshotRegions(input?: string | string[] | null): KillshotRegion[] {
  const rawItems = Array.isArray(input) ? input : typeof input === 'string' ? input.split(',') : []
  const regions = rawItems
    .map((item) => item.trim().toLowerCase())
    .filter((item): item is KillshotRegion => item === 'asia' || item === 'europe' || item === 'americas' || item === 'other' || item === 'all')

  if (!regions.length) return DEFAULT_REGIONS
  if (regions.includes('all')) return ['all']
  const selected = REGION_ORDER.filter((region) => regions.includes(region))
  return selected.length ? selected : DEFAULT_REGIONS
}

function getRegionKey(regions: KillshotRegion[]) {
  return regions.includes('all') ? 'all' : REGION_ORDER.filter((region) => regions.includes(region)).join(',')
}

function getCityRegion(city: City): KillshotRegion {
  if (city.timezone.startsWith('Asia/')) return 'asia'
  if (city.timezone.startsWith('Europe/')) return 'europe'
  if (city.timezone.startsWith('America/')) return 'americas'
  return 'other'
}

function cityMatchesRegions(city: City, regions: KillshotRegion[]) {
  if (regions.includes('all')) return true
  return regions.includes(getCityRegion(city))
}

function getFormattedDateForUrl(date = new Date()) {
  const months = [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ]
  return `${months[date.getMonth()]}-${date.getDate()}-${date.getFullYear()}`
}

function buildCityEventSlug(cityNameEn: string, dateSlug: string) {
  return `highest-temperature-in-${cityNameEn.toLowerCase().replace(/\s+/g, '-')}-on-${dateSlug}`
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function parseJsonArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string' || !value.trim()) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseOutcomePrices(value: unknown) {
  const parsed = parseJsonArray(value)
  return {
    yesPrice: toNumber(parsed[0]),
    noPrice: toNumber(parsed[1]),
  }
}

function compactMarketLabel(market: GammaMarket) {
  const raw = market.groupItemTitle || market.question || 'Unknown'
  return raw
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}(?:,\s*\d{4})?$/i, '')
}

function parseBucketKind(label: string): KillshotBucket['kind'] {
  const normalized = label.toLowerCase()
  if (normalized.includes('below') || normalized.includes('or less') || normalized.includes('or lower')) return 'below'
  if (normalized.includes('above') || normalized.includes('or more') || normalized.includes('or higher')) return 'above'
  const numbers = normalized.match(/-?\d+(?:\.\d+)?/g) ?? []
  return numbers.length >= 2 ? 'range' : 'exact'
}

function parseTemperature(label: string): number | null {
  const match = label.match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const value = Number(match[0])
  return Number.isFinite(value) ? value : null
}

async function fetchEventBySlug(slug: string): Promise<GammaEvent | null> {
  const response = await fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, {
    cache: 'no-store',
    headers: { 'User-Agent': 'poly-lite-killshot/0.1' },
  })
  if (!response.ok) throw new Error(`Gamma API returned ${response.status}`)

  const payload = (await response.json()) as GammaEvent[]
  return payload[0] ?? null
}

function extractBuckets(event: GammaEvent): KillshotBucket[] {
  const buckets = (event.markets ?? [])
    .map((market): KillshotBucket | null => {
      if (!market.id) return null
      const label = compactMarketLabel(market)
      const tempC = parseTemperature(label)
      if (tempC == null) return null

      const outcomes = parseJsonArray(market.outcomes).map(String)
      const tokenIds = parseJsonArray(market.clobTokenIds).map(String)
      const yesIndex = Math.max(0, outcomes.findIndex((outcome) => outcome.toLowerCase() === 'yes'))
      const noIndex = Math.max(0, outcomes.findIndex((outcome) => outcome.toLowerCase() === 'no'))
      const { yesPrice, noPrice } = parseOutcomePrices(market.outcomePrices)

      return {
        marketId: market.id,
        conditionId: market.conditionId ?? null,
        question: market.question ?? '',
        label,
        slug: market.slug ?? '',
        tempC,
        kind: parseBucketKind(label),
        yesAssetId: tokenIds[yesIndex] ?? null,
        noAssetId: tokenIds[noIndex] ?? null,
        yesPrice,
        noPrice,
        volume: market.volumeNum ?? toNumber(market.volume),
        liquidity: market.liquidityNum ?? toNumber(market.liquidity),
        active: Boolean(market.active && !market.archived && !market.closed),
        acceptingOrders: Boolean(market.acceptingOrders),
        updatedAt: market.updatedAt ?? null,
      } satisfies KillshotBucket
    })
    .filter((bucket): bucket is KillshotBucket => bucket !== null)

  return buckets
    .sort((left, right) => left.tempC - right.tempC)
}

function getHotnessScore(bucket: KillshotBucket) {
  const yes = bucket.yesPrice
  if (yes == null) return 0
  return Math.max(0, 100 - Math.abs(yes - 0.5) * 260)
}

function getMeatScore(noPrice: number | null) {
  if (noPrice == null) return 0
  if (noPrice < 0.45 || noPrice > 0.95) return 0
  if (noPrice >= 0.68 && noPrice <= 0.84) return 100
  if (noPrice < 0.68) return Math.max(0, 100 - (0.68 - noPrice) * 180)
  return Math.max(0, 100 - (noPrice - 0.84) * 260)
}

function scoreCandidate(target: KillshotBucket, hot: KillshotBucket, upper: KillshotBucket | null) {
  const hotnessScore = getHotnessScore(hot)
  const meatScore = getMeatScore(target.noPrice)
  const focusLiftScore =
    target.yesPrice != null && hot.yesPrice != null
      ? Math.max(0, Math.min(100, (hot.yesPrice - target.yesPrice) * 300))
      : 0
  const upperDropScore =
    upper?.yesPrice != null && hot.yesPrice != null
      ? Math.max(0, Math.min(100, (hot.yesPrice - upper.yesPrice) * 260))
      : 45
  const liquidityScore = Math.min(100, Math.log10(Math.max(1, target.volume ?? 0) + Math.max(1, hot.volume ?? 0)) * 22)
  const score = Math.round(hotnessScore * 0.28 + meatScore * 0.32 + focusLiftScore * 0.2 + upperDropScore * 0.12 + liquidityScore * 0.08)

  const reasons: string[] = []
  if (target.noPrice != null) reasons.push(`target no ${(target.noPrice * 100).toFixed(0)}c`)
  if (hot.yesPrice != null) reasons.push(`next bucket ${(hot.yesPrice * 100).toFixed(0)}% yes`)
  if (upper?.yesPrice != null) reasons.push(`upper bucket ${(upper.yesPrice * 100).toFixed(0)}% yes`)
  if (focusLiftScore > 0) reasons.push(`next hotter +${Math.round(((hot.yesPrice ?? 0) - (target.yesPrice ?? 0)) * 100)}pp`)
  if ((target.volume ?? 0) > 0 || (hot.volume ?? 0) > 0) reasons.push(`volume $${Math.round((target.volume ?? 0) + (hot.volume ?? 0)).toLocaleString()}`)

  return {
    score,
    hotnessScore: Math.round(hotnessScore),
    meatScore: Math.round(meatScore),
    reasons,
  }
}

function buildCandidate(city: City, event: GammaEvent, eventSlug: string, href: string): KillshotCandidate | null {
  if (!event.id) return null
  const buckets = extractBuckets(event)
  const openBuckets = buckets.filter((bucket) => bucket.active && bucket.acceptingOrders && bucket.kind === 'exact')
  if (openBuckets.length < 2) return null

  const target = openBuckets[0]
  const hot = openBuckets[1]
  const upper = openBuckets[2] ?? null
  const targetNo = target.noPrice
  const targetYes = target.yesPrice
  const hotYes = hot.yesPrice
  const upperYes = upper?.yesPrice ?? null

  if (targetNo == null || targetYes == null || hotYes == null) return null
  if (targetNo < 0.45 || targetNo > 0.95) return null
  if (hotYes < 0.05 || hotYes > 0.95) return null
  if (targetYes < 0.02 && hotYes < 0.12) return null
  if (targetYes > 0.80 && hotYes > 0.80) return null

  const scored = scoreCandidate(target, hot, upper)
  const focusLift = hotYes - targetYes
  const upperGap = upperYes == null ? null : hotYes - upperYes
  const status: KillshotCandidate['status'] =
    scored.score >= 72 && targetNo <= 0.84 && focusLift >= 0.08 && (upperGap == null || upperGap >= 0.04)
      ? 'match'
      : scored.score >= 45 || focusLift >= 0.04 || scored.meatScore >= 55
        ? 'watch'
        : 'weak'

  return {
    id: `${city.id}-${event.id}-${target.marketId}`,
    city,
    eventId: event.id,
    eventTitle: event.title ?? '',
    eventSlug,
    href,
    status,
    score: scored.score,
    target,
    hot,
    upper,
    openBucketCount: openBuckets.length,
    allBucketCount: buckets.length,
    targetNoPrice: target.noPrice,
    hotYesPrice: hot.yesPrice,
    hotNoPrice: hot.noPrice,
    upperYesPrice: upper?.yesPrice ?? null,
    hotnessScore: scored.hotnessScore,
    meatScore: scored.meatScore,
    reasons: scored.reasons,
    scannedAt: new Date().toISOString(),
  }
}

function getScanCities(regions: KillshotRegion[], cityId?: number | null) {
  let dbCities: City[] = []
  try {
    dbCities = weatherCityRepository.listActive().map(mapWeatherCity)
  } catch {
    dbCities = []
  }

  const sourceCities = dbCities.length ? dbCities : fallbackCities
  return sourceCities
    .filter((city) => (cityId ? city.id === cityId || city.dbId === cityId : true))
    .filter((city) => cityMatchesRegions(city, regions))
}

class WeatherKillshotService {
  private cache = new Map<string, { at: number; result: KillshotScanResult }>()

  async scan(options: ScanOptions = {}): Promise<KillshotScanResult> {
    const regions = normalizeKillshotRegions(options.regions)
    const dateSlug = options.dateSlug || getFormattedDateForUrl()
    const cacheKey = `${dateSlug}:${getRegionKey(regions)}:${options.cityId ?? 'all'}`
    const cached = this.cache.get(cacheKey)
    if (!options.force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
      return cached.result
    }

    const scanCities = getScanCities(regions, options.cityId)
    const candidates: KillshotCandidate[] = []
    const misses: KillshotScanResult['misses'] = []
    let eventCount = 0

    for (let index = 0; index < scanCities.length; index += FETCH_CHUNK_SIZE) {
      const chunk = scanCities.slice(index, index + FETCH_CHUNK_SIZE)
      const rows = await Promise.all(
        chunk.map(async (city) => {
          const eventSlug = buildCityEventSlug(city.nameEn, dateSlug)
          const href = `https://polymarket.com/event/${eventSlug}`
          try {
            const event = await fetchEventBySlug(eventSlug)
            if (!event?.id) {
              return { city, eventSlug, href, candidate: null, eventFound: false, reason: 'No event found' }
            }
            return {
              city,
              eventSlug,
              href,
              eventFound: true,
              candidate: buildCandidate(city, event, eventSlug, href),
              reason: 'No lowest-open killshot structure',
            }
          } catch (error) {
            return {
              city,
              eventSlug,
              href,
              candidate: null,
              eventFound: false,
              reason: error instanceof Error ? error.message : 'Unknown error',
            }
          }
        }),
      )

      rows.forEach((row) => {
        if (row.eventFound) eventCount += 1
        if (row.candidate) candidates.push(row.candidate)
        else misses.push({ city: row.city, eventSlug: row.eventSlug, href: row.href, reason: row.reason })
      })
    }

    const result: KillshotScanResult = {
      success: true,
      dateSlug,
      generatedAt: new Date().toISOString(),
      scannedCityCount: scanCities.length,
      eventCount,
      candidateCount: candidates.length,
      candidates: candidates.sort((left, right) => right.score - left.score),
      misses,
    }

    this.cache.set(cacheKey, { at: Date.now(), result })
    return result
  }
}

const globalForKillshot = globalThis as typeof globalThis & {
  __weatherKillshotService?: WeatherKillshotService
}

export const weatherKillshotService = globalForKillshot.__weatherKillshotService ?? new WeatherKillshotService()
globalForKillshot.__weatherKillshotService = weatherKillshotService
