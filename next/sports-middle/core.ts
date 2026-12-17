export type SportsMarket = {
  id: string
  conditionId?: string
  slug: string
  question: string
  description?: string | null
  sportsMarketType?: string | null
  line?: number | null
  gameStartTime?: string | null
  outcomes: string
  clobTokenIds: string
  active?: boolean
  closed?: boolean
  feesEnabled?: boolean | null
  feeSchedule?: { rate?: number | string | null; exponent?: number | string | null; takerOnly?: boolean } | null
  acceptingOrders?: boolean
}

export type SportsEvent = { id: string; slug: string; title?: string; markets: SportsMarket[] }
type MarketFees = Pick<SportsMarket, 'feesEnabled' | 'feeSchedule'>
export type MiddleLeg = MarketFees & { marketId: string; conditionId: string; marketSlug: string; tokenId: string; outcome: string; line: number }
export type MiddlePair = {
  id: string
  eventId: string
  eventSlug: string
  kind: 'total' | 'spread'
  middle: number
  middleRange: [number, number]
  subject: string
  legs: [MiddleLeg, MiddleLeg]
}

export type BookLevel = { price: string; size: string }
export type OrderBook = { asks?: BookLevel[]; bids?: BookLevel[]; min_order_size?: string; timestamp?: string | number }
export type PriceRules = {
  shares: number
  minLegPrice: number
  maxLegPrice: number
  preferredMinLegPrice: number
  preferredMaxLegPrice: number
  maxAllInCost: number
  takerFeeRate: number
}

export const DEFAULT_PRICE_RULES: PriceRules = {
  shares: 5,
  minLegPrice: 0.4,
  maxLegPrice: 0.64,
  preferredMinLegPrice: 0.45,
  preferredMaxLegPrice: 0.59,
  maxAllInCost: 1.04,
  takerFeeRate: 0.05,
}

function decodeTwo(value: string): [string, string] | null {
  try {
    const data: unknown = JSON.parse(value)
    return Array.isArray(data) && data.length === 2 && data.every(x => typeof x === 'string' && x.length > 0)
      ? [data[0], data[1]] : null
  } catch { return null }
}

function halfLine(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value - 0.5)
}

function leg(m: SportsMarket, index: 0 | 1): MiddleLeg | null {
  const outcomes = decodeTwo(m.outcomes)
  const tokens = decodeTwo(m.clobTokenIds)
  if (!outcomes || !tokens || m.line == null || !m.conditionId) return null
  return { feesEnabled: m.feesEnabled, feeSchedule: m.feeSchedule, marketId: m.id, conditionId: m.conditionId, marketSlug: m.slug, tokenId: tokens[index], outcome: outcomes[index], line: m.line }
}

function totalFamily(m: SportsMarket): string | null {
  const match = /^(.*)-total-(\d+)pt5$/.exec(m.slug)
  return match && Number(`${match[2]}.5`) === m.line ? match[1] : null
}

function spreadFamily(m: SportsMarket): string | null {
  const match = /^(.*)-spread-(home|away)-(\d+)pt5$/.exec(m.slug)
  return match && -Number(`${match[3]}.5`) === m.line ? `${match[1]}:${match[2]}` : null
}

/** Full-game totals and two-outcome spreads only. Other settlement families require separate rules. */
export function findMiddlePairs(event: SportsEvent): MiddlePair[] {
  const live = event.markets.filter(m => m.active && !m.closed && m.acceptingOrders && halfLine(m.line))
  const pairs: MiddlePair[] = []
  const totals = new Map<string, Map<number, SportsMarket>>()
  const spreads = new Map<string, Map<number, SportsMarket>>()

  for (const m of live) {
    const outcomes = decodeTwo(m.outcomes)
    if (!outcomes) continue
    const totalKey = totalFamily(m)
    const spreadKey = spreadFamily(m)
    if (m.sportsMarketType === 'totals' && totalKey && outcomes[0] === 'Over' && outcomes[1] === 'Under' && m.line! >= 0) {
      if (!totals.has(totalKey)) totals.set(totalKey, new Map())
      totals.get(totalKey)!.set(m.line!, m)
    } else if (m.sportsMarketType === 'spreads' && spreadKey && m.line! < 0 && outcomes[0] !== outcomes[1]) {
      const key = `${spreadKey}:${outcomes[0]}`
      if (!spreads.has(key)) spreads.set(key, new Map())
      spreads.get(key)!.set(-m.line!, m)
    }
  }

  for (const [family, ladder] of Array.from(totals.entries())) {
    for (const [lower, a] of Array.from(ladder.entries())) {
      for (const [upper, b] of Array.from(ladder.entries())) {
        if (upper <= lower || a.id === b.id) continue
        const first = leg(a, 0); const second = leg(b, 1)
        if (!first || !second || first.tokenId === second.tokenId) continue
        const middleRange: [number, number] = [lower + 0.5, upper - 0.5]
        pairs.push({ id: `${event.id}:total:${family}:${lower}:${upper}`, eventId: event.id, eventSlug: event.slug,
          kind: 'total', middle: (middleRange[0] + middleRange[1]) / 2,
          middleRange, subject: 'full-game total', legs: [first, second] })
      }
    }
  }

  for (const [familyAndTeam, ladder] of Array.from(spreads.entries())) {
    for (const [shallow, a] of Array.from(ladder.entries())) {
      for (const [deep, b] of Array.from(ladder.entries())) {
        if (deep <= shallow || a.id === b.id) continue
        const aOut = decodeTwo(a.outcomes); const bOut = decodeTwo(b.outcomes)
        if (!aOut || !bOut || aOut[0] !== bOut[0] || aOut[1] !== bOut[1]) continue
        const first = leg(a, 0); const second = leg(b, 1)
        if (!first || !second || first.tokenId === second.tokenId) continue
        const middleRange: [number, number] = [shallow + 0.5, deep - 0.5]
        pairs.push({ id: `${event.id}:spread:${familyAndTeam}:${shallow}:${deep}`, eventId: event.id, eventSlug: event.slug,
          kind: 'spread', middle: (middleRange[0] + middleRange[1]) / 2,
          middleRange, subject: aOut[0], legs: [first, second] })
      }
    }
  }
  return pairs
}

export type FeeParams = { rate: number; exponent: number; source: 'market' | 'default' | 'disabled' }
export type LegQuote = {
  fees: FeeParams
  levels: Array<{ price: number; shares: number; feeUsd: number }>
  bestPrice: number; averagePrice: number; worstPrice: number; allInPerShare: number; filledShares: number }
export type PairQuote = {
  pair: MiddlePair
  legs: [LegQuote, LegQuote]
  allInCost: number
  cappedAllInCost: number
  preferred: boolean
}

function feeParams(market: MarketFees, rules: PriceRules): FeeParams | null {
  if (market.feesEnabled === false) return { rate: 0, exponent: 1, source: 'disabled' }
  // Both legs consume asks, including when the schedule also charges makers.
  const schedule = market.feeSchedule
  const rate = Number(schedule?.rate ?? rules.takerFeeRate)
  const exponent = Number(schedule?.exponent ?? 1)
  if (String(schedule?.rate).trim() === '' || String(schedule?.exponent).trim() === '' ||
      !Number.isFinite(rate) || rate < 0 || !Number.isFinite(exponent) || exponent < 0) return null
  return { rate, exponent, source: schedule?.rate == null ? 'default' : 'market' }
}

export function takerFeeUsd(shares: number, price: number, fees: Pick<FeeParams, 'rate' | 'exponent'>) {
  const scaled = shares * fees.rate * (price * (1 - price)) ** fees.exponent * 100_000
  return Math.round(scaled + 4 * Number.EPSILON * scaled) / 100_000
}

function atLimit(leg: LegQuote) {
  return leg.worstPrice + takerFeeUsd(leg.filledShares, leg.worstPrice, leg.fees) / leg.filledShares
}

function quoteLeg(book: OrderBook, rules: PriceRules, market: MarketFees): LegQuote | null {
  const fees = feeParams(market, rules)
  if (!fees) return null
  const levels: LegQuote['levels'] = []
  if (!Number.isFinite(rules.shares) || rules.shares <= 0) return null
  if (Number(book.min_order_size ?? 0) > rules.shares) return null
  let remaining = rules.shares
  let spend = 0
  let fee = 0
  let worstPrice = 0
  let bestPrice = 0
  const asks = [...(book.asks ?? [])].sort((a, b) => Number(a.price) - Number(b.price))
  for (const level of asks) {
    const price = Number(level.price)
    const available = Number(level.size)
    if (!Number.isFinite(price) || price <= 0 || price >= 1 || !Number.isFinite(available) || available <= 0) continue
    if (price > rules.maxLegPrice) break
    if (bestPrice === 0) bestPrice = price
    const shares = Math.min(remaining, available)
    spend += shares * price
    const feeUsd = takerFeeUsd(shares, price, fees)
    levels.push({ price, shares, feeUsd })
    fee += feeUsd
    worstPrice = price
    remaining -= shares
    if (remaining < 1e-9) break
  }
  if (remaining >= 1e-9) return null
  return { fees, levels, bestPrice, averagePrice: spend / rules.shares, worstPrice, allInPerShare: (spend + fee) / rules.shares, filledShares: rules.shares }
}

export function quoteMiddlePair(pair: MiddlePair, books: Map<string, OrderBook>, rules: PriceRules = DEFAULT_PRICE_RULES): PairQuote | null {
  const a = books.get(pair.legs[0].tokenId)
  const b = books.get(pair.legs[1].tokenId)
  if (!a || !b) return null
  const qa = quoteLeg(a, rules, pair.legs[0]); const qb = quoteLeg(b, rules, pair.legs[1])
  if (!qa || !qb) return null
  if (qa.bestPrice < rules.minLegPrice || qb.bestPrice < rules.minLegPrice) return null
  const allInCost = qa.allInPerShare + qb.allInPerShare
  if (allInCost > rules.maxAllInCost + 1e-9) return null
  // FAK prices are capped at each leg's worst accepted level. The cap pair must
  // still satisfy 104¢ if both fills move to those levels before submission.
  const cappedAllInCost = atLimit(qa) + atLimit(qb)
  if (cappedAllInCost > rules.maxAllInCost + 1e-9) return null
  const preferred = [qa, qb].every(q => q.averagePrice >= rules.preferredMinLegPrice && q.averagePrice <= rules.preferredMaxLegPrice)
  return { pair, legs: [qa, qb], allInCost, cappedAllInCost, preferred }
}
