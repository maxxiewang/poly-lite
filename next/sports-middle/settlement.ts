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

type ScoreEvent = {
  slug?: string
  ended?: boolean
  live?: boolean
  score?: string
  teams?: Array<{ name: string; abbreviation: string; ordering: string }>
}

type Resolution = { status: 'pending'; reason: string } |
  { status: 'resolved'; legPayouts: [number, number] } |
  { status: 'estimated'; legPayouts: [number, number]; reason: string }

const gameSlug = /^(?:nba|cfb|nfl|cbb|ncaab)-([a-z0-9]+)-([a-z0-9]+)-(\d{4}-\d{2}-\d{2})$/
const gameCalendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York',
  year: 'numeric', month: '2-digit', day: '2-digit' })

function finalScores(candidate: ArchivedCandidate, event: ScoreEvent, today: string) {
  const game = gameSlug.exec(candidate.eventSlug)
  const score = /^(\d{1,3})\s*-\s*(\d{1,3})$/.exec(event.score ?? '')
  if (!game || game[3] >= today || event.slug !== candidate.eventSlug ||
    event.ended !== true || event.live === true || !score || Number(score[1]) === Number(score[2])) return
  if (!Array.isArray(event.teams) || event.teams.length !== 2 || game[1] === game[2]) return
  const away = event.teams.find(team => team.ordering === 'away' && team.abbreviation?.toLowerCase() === game[1])
  const home = event.teams.find(team => team.ordering === 'home' && team.abbreviation?.toLowerCase() === game[2])
  if (!away?.name || !home?.name || away.name === home.name) return
  return { score: `${score[1]}–${score[2]}`, away: { name: away.name, points: Number(score[1]) },
    home: { name: home.name, points: Number(score[2]) } }
}

function parseTwo(value: unknown): [string, string] | null {
  try {
    const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
    return Array.isArray(parsed) && parsed.length === 2 && parsed.every(item => typeof item === 'string')
      ? [parsed[0], parsed[1]] : null
  } catch { return null }
}

/** Use each archived market ID and verify the selected outcome before grading. */
export function resolveSportsMiddleCandidate(candidate: ArchivedCandidate,
  markets: [GammaSettlementMarket, GammaSettlementMarket], event?: ScoreEvent, today = ''): Resolution {
  if (candidate.kind !== 'total' && candidate.kind !== 'spread') {
    return { status: 'pending', reason: '不支持的盘口类型' }
  }
  const payouts: number[] = []
  const scores = event && finalScores(candidate, event, today)
  let estimated = false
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
      const line = market.line
      const lineSlug = String(Math.abs(line)).replace('.', 'pt')
      let selectedFirst: boolean
      if (!scores || !Number.isFinite(line) || Math.abs(line) % 1 !== 0.5) {
        return { status: 'pending', reason: event ? '待结算，终场比分或球队信息无法核验' : '市场尚未完成结算' }
      }
      if (candidate.kind === 'total' && line > 0 && market.slug === `${candidate.eventSlug}-total-${lineSlug}`) {
        selectedFirst = scores.away.points + scores.home.points > line
      } else {
        const home = market.slug === `${candidate.eventSlug}-spread-home-${lineSlug}`
        const away = market.slug === `${candidate.eventSlug}-spread-away-${lineSlug}`
        const favorite = home ? scores.home : scores.away
        const opponent = home ? scores.away : scores.home
        if (candidate.kind !== 'spread' || line >= 0 || (!home && !away) ||
          outcomes[0] !== favorite.name || outcomes[1] !== opponent.name) {
          return { status: 'pending', reason: '无法用终场比分匹配盘口' }
        }
        selectedFirst = favorite.points - opponent.points + line > 0
      }
      estimated = true
      payouts.push(Number(selectedFirst === (index === 0)))
      continue
    }
    const prices = parseTwo(market.outcomePrices)?.map(Number)
    if (!prices || prices.some(value => !Number.isFinite(value) || value < 0 || value > 1) ||
      Math.abs(prices[0] + prices[1] - 1) > 1e-8) {
      return { status: 'pending', reason: '结算兑付值无效' }
    }
    payouts.push(prices[index])
  }
  const legPayouts = payouts as [number, number]
  return estimated && scores
    ? { status: 'estimated', legPayouts, reason: `终场比分 ${scores.away.name} ${scores.score} ${scores.home.name}` }
    : { status: 'resolved', legPayouts }
}

async function fetchSettlementMarket(id: string): Promise<GammaSettlementMarket> {
  const response = await fetch(`https://gamma-api.polymarket.com/markets/${encodeURIComponent(id)}`,
    { headers: { accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`Gamma market ${id}: HTTP ${response.status}`)
  return response.json() as Promise<GammaSettlementMarket>
}

async function fetchScoreEvent(slug: string): Promise<ScoreEvent> {
  const response = await fetch(`https://gamma-api.polymarket.com/events/slug/${encodeURIComponent(slug)}`,
    { headers: { accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`Gamma event ${slug}: HTTP ${response.status}`)
  return response.json() as Promise<ScoreEvent>
}

/** Process historical pairs in bounded batches; pending markets are retried later. */
export async function refreshSportsMiddleSettlements(limit = 30, now = new Date(),
  loadMarket = fetchSettlementMarket, loadEvent = fetchScoreEvent) {
  const today = gameCalendar.format(now)
  const candidates = readUnsettledSportsMiddlePairs(limit,
    new Date(now.getTime() - 15 * 60_000).toISOString(), today)
  const eventRequests = new Map<string, Promise<ScoreEvent>>()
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
        const gameDate = gameSlug.exec(candidate.eventSlug)?.[3]
        if (result.status === 'pending' && result.reason === '市场尚未完成结算' && gameDate && gameDate < today) {
          const slug = candidate.eventSlug
          const request = eventRequests.get(slug) ?? loadEvent(slug)
          eventRequests.set(slug, request)
          result = resolveSportsMiddleCandidate(candidate, markets, await request, today)
        }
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
