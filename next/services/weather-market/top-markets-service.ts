/**
 * 从 Polymarket Gamma API 按 slug 获取事件，提取前三个活跃市场
 * 过滤条件：NO 值 < 0.99（已结算市场一般为 0.999）
 * 排序：按市场 label 中的温度值升序（如 28, 29, 30）
 */

const GAMMA_EVENTS_API = 'https://gamma-api.polymarket.com/events'

const NO_SETTLED_THRESHOLD = 0.99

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

export type TopMarket = {
  marketId: string
  conditionId: string | null
  assetId: string
  label: string
  question: string
  slug: string
  yesPrice: number | null
  noPrice: number | null
  volume: number | null
  liquidity: number | null
  acceptingOrders: boolean
  active: boolean
  updatedAt: string | null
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

function extractTemperatureValue(label: string): number | null {
  const match = label.match(/(-?\d+(?:\.\d+)?)/)
  return match ? toNumber(match[1]) : null
}

async function fetchEventBySlug(slug: string): Promise<GammaEvent | null> {
  const response = await fetch(`${GAMMA_EVENTS_API}?slug=${encodeURIComponent(slug)}`, {
    cache: 'no-store',
    headers: { 'User-Agent': 'poly-lite-weather-market/0.1' },
  })
  if (!response.ok) throw new Error(`Gamma API returned ${response.status}`)

  const payload = (await response.json()) as GammaEvent[]
  return payload[0] ?? null
}

/**
 * 按 slug 获取事件，返回前三个未结算市场
 * @param slug 事件 slug，如 highest-temperature-in-beijing-on-may-28-2026
 * @returns 按温度值排序的前三个市场
 */
export async function getTop3ActiveMarketsBySlug(slug: string): Promise<TopMarket[]> {
  const event = await fetchEventBySlug(slug)
  if (!event?.markets?.length) return []

  const markets: TopMarket[] = event.markets
    .filter((market) => market.id && market.active && !market.archived && !market.closed)
    .map((market) => {
      const tokenIds = parseJsonArray(market.clobTokenIds).map(String)
      const outcomes = parseJsonArray(market.outcomes).map(String)
      const yesIndex = Math.max(0, outcomes.findIndex((outcome) => outcome.toLowerCase() === 'yes'))
      const assetId = tokenIds[yesIndex] || tokenIds[0]
      if (!assetId) return null

      const { yesPrice, noPrice } = parseOutcomePrices(market.outcomePrices)
      if (noPrice == null) return null

      return {
        marketId: market.id!,
        conditionId: market.conditionId ?? null,
        assetId,
        label: compactMarketLabel(market),
        question: market.question ?? '',
        slug: market.slug ?? '',
        yesPrice,
        noPrice,
        volume: market.volumeNum ?? toNumber(market.volume),
        liquidity: market.liquidityNum ?? toNumber(market.liquidity),
        acceptingOrders: Boolean(market.acceptingOrders),
        active: Boolean(market.active && !market.archived && !market.closed),
        updatedAt: market.updatedAt ?? null,
      }
    })
    .filter((market): market is NonNullable<typeof market> => market != null)

  const activeMarkets = markets.filter((market) => market.noPrice != null && market.noPrice < NO_SETTLED_THRESHOLD)

  activeMarkets.sort((left, right) => {
    const leftValue = extractTemperatureValue(left.label)
    const rightValue = extractTemperatureValue(right.label)
    if (leftValue == null && rightValue == null) return 0
    if (leftValue == null) return 1
    if (rightValue == null) return -1
    return leftValue - rightValue
  })

  return activeMarkets.slice(0, 3)
}
