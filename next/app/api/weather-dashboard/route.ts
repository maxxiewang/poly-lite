import { NextResponse } from 'next/server'

import { weatherCities, type WeatherCity } from '@/app/weather/cities'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const AVIATION_METAR_URL = 'https://aviationweather.gov/api/data/metar'
const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'

type AviationMetarRecord = { reportTime?: string; rawOb?: string }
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

function temperatureSortKey(label: string, fallback: number) {
  const number = label.match(/-?\d+(?:\.\d+)?/)?.[0]
  if (!number) return [Number.MAX_SAFE_INTEGER, fallback] as const
  return [Number(number), fallback] as const
}

async function getCityData(city: WeatherCity) {
  const now = new Date()
  const date = localDate(now, city.timezone)
  const slug = `highest-temperature-in-${city.nameEn.toLowerCase().replace(/\s+/g, '-')}-on-${eventDateSlug(now, city.timezone)}`
  const eventHref = `https://polymarket.com/event/${slug}`

  const [metarResult, eventResult] = await Promise.allSettled([
    fetch(`${AVIATION_METAR_URL}?ids=${city.airportCode}&format=json&hours=24`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    }).then(async (response) => {
      if (!response.ok) throw new Error(`AviationWeather ${response.status}`)
      return response.json() as Promise<AviationMetarRecord[]>
    }),
    fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    }).then(async (response) => {
      if (!response.ok) throw new Error(`Gamma ${response.status}`)
      return response.json() as Promise<GammaEvent[]>
    }),
  ])

  const errors: string[] = []
  const metarRows = metarResult.status === 'fulfilled'
    ? metarResult.value.map((record) => {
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
      }).filter((row): row is NonNullable<typeof row> => Boolean(row)).filter((row) => row.localDate === date)
        .sort((left, right) => right.observedAtUtc.localeCompare(left.observedAtUtc))
        .map(({ localDate: _localDate, ...row }) => row)
    : []
  if (metarResult.status === 'rejected') errors.push('METAR 暂不可用')

  const event = eventResult.status === 'fulfilled' ? eventResult.value[0] : undefined
  if (eventResult.status === 'rejected') errors.push('盘口暂不可用')
  if (!event && eventResult.status === 'fulfilled') errors.push('当地日期暂无 Polymarket 天气市场')
  const markets = (event?.markets ?? [])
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
    .sort((left, right) => {
      const [leftTemperature, leftIndex] = temperatureSortKey(left.label, left.index)
      const [rightTemperature, rightIndex] = temperatureSortKey(right.label, right.index)
      return leftTemperature - rightTemperature || leftIndex - rightIndex
    })
    .map(({ index: _index, ...market }) => market)

  return { city, date, eventHref, eventTitle: event?.title || null, metarRows, markets, errors }
}

export async function GET() {
  const cards = await Promise.all(weatherCities.map(getCityData))
  return NextResponse.json({
    success: true,
    generatedAt: new Date().toISOString(),
    source: { metar: 'AviationWeather.gov', markets: 'Polymarket Gamma API' },
    cards,
  })
}
