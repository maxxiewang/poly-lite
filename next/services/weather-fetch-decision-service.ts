import { weatherDailyFetchControlRepository } from '@/database/repositories/weather-daily-fetch-control-repository'
import type { ActiveWeatherCity } from './weather-scheduler'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'

type GammaMarket = {
  id?: string
  question?: string
  slug?: string
  groupItemTitle?: string
  outcomePrices?: unknown
  outcomes?: unknown
  closed?: boolean
  active?: boolean
  archived?: boolean
  updatedAt?: string | null
}

type GammaEvent = {
  id?: string
  title?: string
  slug?: string
  markets?: GammaMarket[]
}

type FetchDecision = {
  shouldFetch: boolean
  reason: string | null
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

function parseTemperature(label: string): number | null {
  const match = label.match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const value = Number(match[0])
  return Number.isFinite(value) ? value : null
}

async function fetchEventBySlug(slug: string): Promise<GammaEvent | null> {
  const response = await fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, {
    cache: 'no-store',
    headers: { 'User-Agent': 'poly-lite-weather-fetch-decision/0.1' },
  })
  if (!response.ok) throw new Error(`Gamma API returned ${response.status}`)

  const payload = (await response.json()) as GammaEvent[]
  return payload[0] ?? null
}

function decideShouldFetch(event: GammaEvent | null): FetchDecision {
  if (!event?.id || !event.markets?.length) {
    return { shouldFetch: true, reason: 'event_missing' }
  }

  const buckets = event.markets
    .map((market) => {
      const label = compactMarketLabel(market)
      const tempC = parseTemperature(label)
      const { yesPrice } = parseOutcomePrices(market.outcomePrices)
      return {
        label,
        tempC,
        yesPrice,
        closed: Boolean(market.closed),
      }
    })
    .filter((bucket): bucket is { label: string; tempC: number; yesPrice: number | null; closed: boolean } => bucket.tempC != null)
    .sort((left, right) => left.tempC - right.tempC)

  if (!buckets.length) {
    return { shouldFetch: true, reason: 'no_buckets' }
  }

  if (buckets.length > 0 && buckets.every((bucket) => bucket.closed)) {
    return { shouldFetch: false, reason: 'all_closed' }
  }

  const dominant = buckets.find((bucket) => bucket.yesPrice != null && bucket.yesPrice >= 0.999)
  if (!dominant) {
    return { shouldFetch: true, reason: 'not_locked' }
  }

  const higherBuckets = buckets.filter((bucket) => bucket.tempC > dominant.tempC)
  const lowerBuckets = buckets.filter((bucket) => bucket.tempC < dominant.tempC)
  const higherLocked = higherBuckets.every((bucket) => bucket.yesPrice != null && bucket.yesPrice <= 0.001)
  const lowerSettled = lowerBuckets.every((bucket) => bucket.closed || (bucket.yesPrice != null && bucket.yesPrice <= 0.001))

  if (higherLocked && lowerSettled) {
    return { shouldFetch: false, reason: `market_locked:${dominant.label}` }
  }

  return { shouldFetch: true, reason: 'not_locked' }
}

export async function refreshDailyFetchControls(cities: ActiveWeatherCity[], targetDate: string): Promise<void> {
  const dateSlug = getFormattedDateForUrl(new Date(`${targetDate}T00:00:00Z`))

  await Promise.all(
    cities.map(async (city) => {
      try {
        const eventSlug = buildCityEventSlug(city.nameEn, dateSlug)
        const event = await fetchEventBySlug(eventSlug)
        const decision = decideShouldFetch(event)
        weatherDailyFetchControlRepository.upsert({
          city_id: city.id,
          target_date: targetDate,
          should_fetch: decision.shouldFetch,
          reason: decision.reason,
        })
      } catch (error) {
        weatherDailyFetchControlRepository.upsert({
          city_id: city.id,
          target_date: targetDate,
          should_fetch: true,
          reason: error instanceof Error ? `decision_error:${error.message}` : 'decision_error',
        })
      }
    }),
  )
}
