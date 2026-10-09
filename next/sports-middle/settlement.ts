import { readUnsettledSportsMiddlePairs, saveSportsMiddlePairSettlement,
  type ArchivedCandidate } from './archive'

export type GammaSettlementMarket = {
  id?: string
  slug?: string
  sportsMarketType?: string
  line?: number
  outcomes?: string
  outcomePrices?: string
  closed?: boolean
  umaResolutionStatus?: string
}

type Resolution = { status: 'pending'; reason: string } |
  { status: 'resolved'; legPayouts: [number, number] }

function parseTwo(value: unknown): [string, string] | null {
  try {
    const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
    return Array.isArray(parsed) && parsed.length === 2 && parsed.every(item => typeof item === 'string')
      ? [parsed[0], parsed[1]] : null
  } catch { return null }
}

/** Use each archived market ID and verify the selected outcome before grading. */
export function resolveSportsMiddleCandidate(candidate: ArchivedCandidate,
  markets: [GammaSettlementMarket, GammaSettlementMarket]): Resolution {
  if (candidate.kind !== 'total' && candidate.kind !== 'spread') {
    return { status: 'pending', reason: '不支持的盘口类型' }
  }
  const payouts: number[] = []
  for (const index of [0, 1] as const) {
    const market = markets[index]
    if (market.id !== candidate.marketIds[index] ||
      !market.slug?.startsWith(`${candidate.eventSlug}-`) ||
      market.sportsMarketType !== (candidate.kind === 'total' ? 'totals' : 'spreads')) {
      return { status: 'pending', reason: '市场 ID、比赛或类型不匹配' }
    }
    const outcomes = parseTwo(market.outcomes)
    if (!outcomes || typeof market.line !== 'number') {
      return { status: 'pending', reason: '市场结果或盘口线缺失' }
    }
    const expectedLeg = candidate.kind === 'total'
      ? `${index === 0 ? 'Over' : 'Under'} ${market.line}`
      : index === 0 ? `${outcomes[0]} ${market.line}` : `${outcomes[1]} +${Math.abs(market.line)}`
    if (candidate.legs[index] !== expectedLeg ||
      (candidate.kind === 'total' && (outcomes[0] !== 'Over' || outcomes[1] !== 'Under'))) {
      return { status: 'pending', reason: '留痕选中腿与市场结果不匹配' }
    }
    if (market.closed !== true || market.umaResolutionStatus !== 'resolved') {
      return { status: 'pending', reason: '市场尚未完成结算' }
    }
    const prices = parseTwo(market.outcomePrices)?.map(Number)
    if (!prices || prices.some(value => !Number.isFinite(value) || value < 0 || value > 1) ||
      Math.abs(prices[0] + prices[1] - 1) > 1e-8) {
      return { status: 'pending', reason: '结算兑付值无效' }
    }
    payouts.push(prices[index])
  }
  return { status: 'resolved', legPayouts: payouts as [number, number] }
}

async function fetchSettlementMarket(id: string): Promise<GammaSettlementMarket> {
  const response = await fetch(`https://gamma-api.polymarket.com/markets/${encodeURIComponent(id)}`,
    { headers: { accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`Gamma market ${id}: HTTP ${response.status}`)
  return response.json() as Promise<GammaSettlementMarket>
}

/** Process historical pairs in bounded batches; pending markets are retried later. */
export async function refreshSportsMiddleSettlements(limit = 30, now = new Date(),
  loadMarket = fetchSettlementMarket) {
  const candidates = readUnsettledSportsMiddlePairs(limit,
    new Date(now.getTime() - 15 * 60_000).toISOString())
  const marketRequests = new Map<string, Promise<GammaSettlementMarket>>()
  const market = (id: string) => {
    if (!marketRequests.has(id)) marketRequests.set(id, loadMarket(id))
    return marketRequests.get(id)!
  }
  let next = 0
  let resolved = 0
  let pending = 0
  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
    while (next < candidates.length) {
      const candidate = candidates[next++]
      let result: Resolution
      try {
        const markets = await Promise.all(candidate.marketIds.map(market)) as [GammaSettlementMarket, GammaSettlementMarket]
        result = resolveSportsMiddleCandidate(candidate, markets)
      } catch (error) {
        result = { status: 'pending', reason: error instanceof Error ? error.message.slice(0, 160) : '市场接口读取失败' }
      }
      saveSportsMiddlePairSettlement(candidate.pairId, candidate.marketIds, now.toISOString(), result)
      if (result.status === 'resolved') resolved++
      else pending++
    }
  }))
  return { checked: candidates.length, resolved, pending }
}
