import { NextResponse } from 'next/server'

import { cities } from '@/app/weatherlist/cities'

export const dynamic = 'force-dynamic'

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'

type GammaMarket = {
  id: string
  question?: string
  slug?: string
  groupItemTitle?: string
  outcomePrices?: string
  outcomes?: string | unknown[]
  clobTokenIds?: string | unknown[]
  lastTradePrice?: number | string
  bestAsk?: number | string
  volume?: number | string
  volumeNum?: number
  liquidity?: number | string
  liquidityNum?: number
  active?: boolean
  closed?: boolean
  archived?: boolean
  acceptingOrders?: boolean
  umaResolutionStatus?: string
  endDate?: string
  updatedAt?: string
}

type GammaEvent = {
  id: string
  slug: string
  title: string
  updatedAt?: string
  endDate?: string
  eventDate?: string
  markets?: GammaMarket[]
  eventMetadata?: {
    context_description?: string
    context_updated_at?: string
  }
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

function parseOutcomePrices(value: string | undefined) {
  if (!value) return { yesPrice: null as number | null, noPrice: null as number | null }
  try {
    const parsed = JSON.parse(value) as unknown[]
    return {
      yesPrice: toNumber(parsed[0]),
      noPrice: toNumber(parsed[1]),
    }
  } catch {
    return { yesPrice: null, noPrice: null }
  }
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

function parseClobTokenIds(market: GammaMarket) {
  const outcomes = parseJsonArray(market.outcomes).map((item) => String(item).toLowerCase())
  const tokenIds = parseJsonArray(market.clobTokenIds).map(String)
  const yesIndex = outcomes.findIndex((outcome) => outcome === 'yes')
  const noIndex = outcomes.findIndex((outcome) => outcome === 'no')
  return {
    yesAssetId: yesIndex >= 0 ? tokenIds[yesIndex] || null : null,
    noAssetId: noIndex >= 0 ? tokenIds[noIndex] || null : null,
  }
}

async function fetchEventBySlug(slug: string): Promise<GammaEvent | null> {
  const response = await fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, {
    cache: 'no-store',
  })

  if (!response.ok) {
    throw new Error(`Gamma API returned ${response.status} for slug ${slug}`)
  }

  const payload = (await response.json()) as GammaEvent[]
  return payload[0] ?? null
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const dateSlug = searchParams.get('date') || getFormattedDateForUrl()
    const cityIdParam = searchParams.get('cityId')
    const cityIdsParam = searchParams.get('cityIds')
    const requestedCityIds = cityIdsParam
      ? new Set(cityIdsParam.split(',').map(Number).filter(Number.isFinite))
      : null
    if (requestedCityIds && (!requestedCityIds.size || requestedCityIds.size > 100)) {
      return NextResponse.json({ success: false, error: 'Invalid cityIds' }, { status: 400 })
    }
    const selectedCities = cityIdParam
      ? cities.filter((city) => city.id === Number(cityIdParam))
      : requestedCityIds
        ? cities.filter((city) => requestedCityIds.has(city.id))
        : cities

    const cards = await Promise.all(
      selectedCities.map(async (city) => {
        const slug = buildCityEventSlug(city.nameEn, dateSlug)
        const href = `https://polymarket.com/event/${slug}`

        try {
          const event = await fetchEventBySlug(slug)
          if (!event) {
            return {
              city,
              slug,
              href,
              success: false,
              error: 'No event found',
            }
          }

          const activeMarkets = (event.markets ?? [])
            .filter((market) => market.active && !market.archived && !market.closed)
            .map((market) => {
              const { yesPrice, noPrice } = parseOutcomePrices(market.outcomePrices)
              const { yesAssetId, noAssetId } = parseClobTokenIds(market)
              return {
                id: market.id,
                label: market.groupItemTitle || market.question || 'Unknown market',
                question: market.question || '',
                slug: market.slug || '',
                yesAssetId,
                noAssetId,
                yesPrice,
                noPrice,
                lastTradePrice: toNumber(market.lastTradePrice),
                bestAsk: toNumber(market.bestAsk),
                volume: market.volumeNum ?? toNumber(market.volume),
                liquidity: market.liquidityNum ?? toNumber(market.liquidity),
                acceptingOrders: Boolean(market.acceptingOrders),
                status: market.umaResolutionStatus || 'unknown',
                updatedAt: market.updatedAt || null,
              }
            })
            .sort((left, right) => {
              const yesDelta = (right.yesPrice ?? -1) - (left.yesPrice ?? -1)
              if (yesDelta !== 0) return yesDelta
              const volumeDelta = (right.volume ?? -1) - (left.volume ?? -1)
              if (volumeDelta !== 0) return volumeDelta
              return (right.liquidity ?? -1) - (left.liquidity ?? -1)
            })
          const rankedMarkets = activeMarkets.slice(0, 3)

          return {
            city,
            slug,
            href,
            success: true,
            data: {
              eventId: event.id,
              eventTitle: event.title,
              eventDate: event.eventDate || dateSlug,
              eventUpdatedAt: event.updatedAt || null,
              endDate: event.endDate || null,
              contextDescription: event.eventMetadata?.context_description || null,
              contextUpdatedAt: event.eventMetadata?.context_updated_at || null,
              marketCount: event.markets?.length ?? 0,
              topMarkets: rankedMarkets,
              allMarkets: activeMarkets,
            },
          }
        } catch (error) {
          console.error('[weather-analysis][market-rankings] failed for city', city.nameEn, error)
          return {
            city,
            slug,
            href,
            success: false,
            error: error instanceof Error ? error.message : 'Unknown error',
          }
        }
      }),
    )

    return NextResponse.json({
      success: true,
      dateSlug,
      cards,
    })
  } catch (error) {
    console.error('[weather-analysis][market-rankings] failed', error)
    return NextResponse.json(
      {
        success: false,
        error: 'Unable to load weather market rankings',
        detail: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    )
  }
}
