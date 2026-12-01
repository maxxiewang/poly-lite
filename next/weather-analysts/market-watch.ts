import { fetchClobOrderBook } from '../services/polymarket/order-book'
import type { MarketAlert, MarketWatchPlan, WatchCondition, WatchQuote } from './market-signals'
import type { EntryCondition } from '../weather-entry/condition-status'

export type WatchMarket = {
  label: string
  yesTokenId?: string | null
  acceptingOrders?: boolean
  description?: string | null
  resolutionSource?: string | null
}

type Pair = { quotes: [WatchQuote, WatchQuote]; at: number; gap: number; challengerBid: number }
type Band = {
  bounds: { bid: number; ask: number }
  evidence: [WatchQuote, WatchQuote]
  lastTouch: number
  drop?: WatchQuote
  broken?: WatchQuote
  recovery?: WatchQuote
}
type Plan = MarketWatchPlan & { runId: string }
type Standard = {
  available: boolean
  asOf?: string | null
  accepting?: boolean
  connected?: boolean
  candidate?: string | null
  conditions?: EntryCondition[]
}
type GateSample = { at: number; conditions: EntryCondition[] }
const maxQuoteAgeMs = 15_000
const continuityMs = 45_000
const mergeMs = 45_000
const alertLifetimeMs = 10 * 60_000
const settlementWakeEvents = new Set<MarketAlert['kind']>([
  '热门档急跌', '竞争档持续逼近', '平台报价下破', '卖一进入原价格带',
  '原五闸由四闸通过转为全通过', '同站实测越过热门档上界', 'DSH 监控条件满足',
])

function fresh(quote: WatchQuote | null | undefined, now: number): quote is WatchQuote {
  return !!quote && Number.isFinite(quote.at) && now - quote.at <= maxQuoteAgeMs && quote.at <= now + 1000
}

function adjacent(previous: WatchQuote | undefined, current: WatchQuote) {
  return !!previous && previous.token === current.token && current.at >= previous.at && current.at - previous.at <= continuityMs
}

function twoSided(q: WatchQuote): q is WatchQuote & { bid: number; ask: number } {
  return q.bid !== null && q.ask !== null
}

const difference = (left: number, right: number) => Number((left - right).toFixed(2))

function gap(leader: WatchQuote, challenger: WatchQuote, side: 'bid' | 'ask') {
  const left = leader[side], right = challenger[side]
  return left === null || right === null ? null : difference(left, right)
}

function timestampsContinuous(previous: readonly WatchQuote[], current: readonly WatchQuote[]) {
  return current.every((quote, index) => adjacent(previous[index], quote))
}

export function resolveWatchPlans(conditions: readonly WatchCondition[], markets: readonly WatchMarket[], startsAt: number) {
  return conditions.flatMap((condition): MarketWatchPlan[] => {
    const leaders = markets.filter(m => m.label === condition.leader && m.acceptingOrders !== false)
    const challengers = markets.filter(m => m.label === condition.challenger && m.acceptingOrders !== false)
    const leaderToken = leaders.length === 1 ? leaders[0].yesTokenId : null
    const challengerToken = challengers.length === 1 ? challengers[0].yesTokenId : null
    if (!leaderToken || !challengerToken || !/^[1-9][0-9]{0,77}$/.test(leaderToken) ||
        !/^[1-9][0-9]{0,77}$/.test(challengerToken) || leaderToken === challengerToken) return []
    return [{ condition, leaderToken, challengerToken, startsAt, expiresAt: startsAt + condition.windowMinutes * 60_000 }]
  })
}

export class MarketWatch {
  private track: WatchQuote[] = []
  private band?: Band
  private pairs: Pair[] = []
  private narrowing?: { base: Pair; observed: Pair }
  private gate?: { label: string; sample: GateSample }
  private conditions = new Map<string, { first: WatchQuote[]; previous: WatchQuote[] }>()
  private fired = new Set<string>()
  private planRunId?: string
  private pending = new Map<string, MarketAlert>()
  private emitted = new Map<string, number>()

  resetContinuity() {
    this.track = []
    this.band = undefined
    this.resetPair()
    this.gate = undefined
    this.conditions.clear()
  }

  report(alert: MarketAlert, identity: string, cooldownMs = 120_000) {
    const key = JSON.stringify([alert.kind, identity])
    if (alert.detectedAt - (this.emitted.get(key) ?? -Infinity) < cooldownMs || this.pending.has(key)) return
    this.pending.set(key, alert)
    this.emitted.set(key, alert.detectedAt)
  }

  private quoteAlert(kind: MarketAlert['kind'], quotes: WatchQuote[], now: number, detail?: string) {
    const last = quotes.at(-1)!
    this.report({ kind, label: last.label, quotes, detectedAt: now, detail }, last.token)
  }

  private sampleLeader(q: WatchQuote, now: number, priceBand: { threshold: number; cap: number | null }) {
    const last = this.track.at(-1)
    if (!last || !adjacent(last, q)) {
      this.track = [q]
      this.band = undefined
      return
    }
    if (last.at === q.at) return
    if (twoSided(q)) {
      // Compare only within a contiguous stretch of full books.
      const recent = this.track.slice(this.track.findLastIndex(p => !twoSided(p)) + 1)
        .filter(p => q.at - p.at <= 120_000).filter(twoSided)
      for (const sign of [1, -1]) {
        const base = recent.find(p => sign * difference(q.bid, p.bid) >= 8 && sign * difference(q.ask, p.ask) >= 8)
        if (base) this.quoteAlert(sign > 0 ? '热门档急升' : '热门档急跌', [base, q], now,
          `双边报价变化用时 ${(q.at - base.at) / 1000} 秒`)
      }
      if (twoSided(last)) this.sampleBand(q, now)
    }
    if (!twoSided(q) || !twoSided(last)) this.band = undefined
    if (last.ask !== null && q.ask !== null && priceBand.cap !== null) {
      const { threshold, cap } = priceBand
      const inside = (ask: number) => ask >= threshold && ask < cap
      if (!inside(last.ask) && inside(q.ask)) this.quoteAlert('卖一进入原价格带', [last, q], now, `卖一 ≥ ${threshold}¢ 且 < ${cap}¢`)
      if (last.ask < cap && q.ask >= cap) this.quoteAlert('卖一越过原价格上限', [last, q], now, `原价格上限 ${cap}¢`)
    }
    this.track = [...this.track.filter(p => q.at - p.at <= 15 * 60_000), q]
  }

  recentLeaderBids(token: string | null | undefined, now: number) {
    const latest = this.track.at(-1)
    if (!fresh(latest, now) || latest.token !== token) return null
    const recent = this.track.slice(this.track.findLastIndex(quote => quote.bid === null || quote.bidSize === null) + 1)
      .filter(quote => quote.at >= now - 120_000)
      .slice(-6)
    return recent.length ? {
      label: latest.label,
      samples: recent.map(({ at, bid, bidSize }) => ({ at, bidCents: bid, size: bidSize })),
    } : null
  }

  private sampleBand(q: WatchQuote & { bid: number; ask: number }, now: number) {
    let band = this.band
    if (band && q.at - band.lastTouch > 60 * 60_000) band = this.band = undefined
    if (!band) {
      const trailing: (WatchQuote & { bid: number; ask: number })[] = []
      let minBid = Infinity, minAsk = Infinity, maxBid = -Infinity, maxAsk = -Infinity
      for (const point of this.track.slice().reverse()) {
        if (!twoSided(point)) break
        minBid = Math.min(minBid, point.bid)
        minAsk = Math.min(minAsk, point.ask)
        maxBid = Math.max(maxBid, point.bid)
        maxAsk = Math.max(maxAsk, point.ask)
        if (difference(maxBid, minBid) > 2 || difference(maxAsk, minAsk) > 2) break
        trailing.push(point)
      }
      const first = trailing.at(-1)
      const last = trailing[0]
      if (!first || last.at - first.at < 5 * 60_000) return
      const bounds = {
        bid: Math.min(...trailing.map(p => p.bid)),
        ask: Math.min(...trailing.map(p => p.ask)),
      }
      band = this.band = { bounds, evidence: [first, last], lastTouch: last.at }
    }
    const { bounds, evidence } = band
    const detail = `前序报价带下沿，买一 ${bounds.bid}¢，卖一 ${bounds.ask}¢`
    const inside = q.bid >= bounds.bid && q.ask >= bounds.ask
    if (band.broken) {
      if (!inside) { band.recovery = undefined; return }
      band.recovery ??= q
      if (q.at - band.recovery.at < 45_000) return
      this.quoteAlert('平台报价修复', [...evidence, band.broken, band.recovery, q], now, detail)
      this.band = undefined
      this.track = []
    } else if (q.bid <= bounds.bid - 4 && q.ask <= bounds.ask - 4) {
      band.drop ??= q
      if (q.at - band.drop.at < 30_000) return
      band.broken = q
      this.quoteAlert('平台报价下破', [...evidence, band.drop, q], now, detail)
    } else {
      band.drop = undefined
      if (inside) band.lastTouch = q.at
      // Start a fresh baseline after a sustained move above the old band.
      if (q.bid > bounds.bid + 2 && q.ask > bounds.ask + 2) this.band = undefined
    }
  }

  private resetPair() {
    this.pairs = []
    this.narrowing = undefined
  }

  private samplePair(leader: WatchQuote, challenger: WatchQuote, now: number) {
    const spread = gap(leader, challenger, 'bid')
    const quotes: Pair['quotes'] = [leader, challenger]
    if (spread === null || spread < 0 || Math.abs(leader.at - challenger.at) > maxQuoteAgeMs) {
      this.resetPair()
      return
    }
    let last = this.pairs.at(-1)
    if (last && !timestampsContinuous(last.quotes, quotes)) {
      this.resetPair()
      last = undefined
    }
    if (last && quotes.some((q, i) => q.at === last!.quotes[i].at)) return
    const current: Pair = { quotes, at: Math.max(leader.at, challenger.at), gap: spread, challengerBid: challenger.bid! }
    this.pairs = this.pairs.filter(p => current.at - p.at <= 180_000)
    const approaching = (base: Pair) => difference(base.gap, current.gap) >= 5 && difference(current.challengerBid, base.challengerBid) >= 4
    if (this.narrowing && (current.at - this.narrowing.base.at > 180_000 || !approaching(this.narrowing.base))) this.narrowing = undefined
    const base = this.pairs.find(approaching)
    if (!this.narrowing && base) this.narrowing = { base, observed: current }
    if (this.narrowing && current.at - this.narrowing.observed.at >= 30_000) {
      const { base, observed } = this.narrowing
      this.report({
        kind: '竞争档持续逼近', label: leader.label + ' / ' + challenger.label, detectedAt: now,
        quotes: [...base.quotes, ...observed.quotes, ...quotes],
        detail: `买一差距 ${base.gap}¢ → ${current.gap}¢，对手买一 ${base.challengerBid}¢ → ${current.challengerBid}¢`,
      }, leader.token + '/' + challenger.token)
      this.resetPair()
    }
    this.pairs.push(current)
  }

  private sampleGates(leader: WatchQuote | undefined, standard: Standard, now: number) {
    const at = Date.parse(standard.asOf ?? '')
    const conditions = standard.conditions
    if (!standard.available || !standard.accepting || !standard.connected || !standard.candidate || conditions?.length !== 5 ||
        !Number.isFinite(at) || now - at > continuityMs || at > now + 1000) {
      this.gate = undefined
      return
    }
    const previous = this.gate
    this.gate = { label: standard.candidate, sample: { at, conditions } }
    if (!previous || previous.label !== standard.candidate || at <= previous.sample.at || at - previous.sample.at > continuityMs) return
    const old = previous.sample.conditions
    if (old.filter(c => c.state === 'pass').length !== 4 || !old.some(c => c.state === 'fail') || !conditions.every(c => c.state === 'pass')) return
    const describe = (sample: GateSample) => new Date(sample.at).toISOString() + ' ' +
      sample.conditions.map(c => `${c.name} ${c.state}（${c.rule}，${c.detail}）`).join('，')
    this.report({
      kind: '原五闸由四闸通过转为全通过', label: standard.candidate, detectedAt: now,
      quotes: leader?.label === standard.candidate ? [leader] : [],
      detail: describe(previous.sample) + ' → ' + describe(this.gate.sample),
    }, standard.candidate)
  }

  sample(ranked: readonly WatchMarket[], books: ReadonlyMap<string, WatchQuote>, now: number, options: {
    priceBand: { threshold: number; cap: number | null }
    standard: Standard
    plans: Plan[]
  }) {
    const get = (token: string | null | undefined) => {
      const quote = token ? books.get(token) : undefined
      return fresh(quote, now) ? quote : undefined
    }
    const leader = get(ranked[0]?.yesTokenId)
    const second = get(ranked[1]?.yesTokenId)
    if (leader) this.sampleLeader(leader, now, options.priceBand)
    else { this.track = []; this.band = undefined }
    if (leader && second) this.samplePair(leader, second, now)
    else this.resetPair()
    this.sampleGates(leader, options.standard, now)

    if (this.planRunId !== options.plans[0]?.runId) {
      this.planRunId = options.plans[0]?.runId
      this.conditions.clear()
      this.fired.clear()
    }
    for (const [index, plan] of Array.from(options.plans.entries())) {
      const { condition, startsAt, expiresAt, runId } = plan
      const key = String(index)
      const left = get(plan.leaderToken), right = get(plan.challengerToken)
      const spread = left && right ? gap(left, right, condition.side) : null
      if (now >= expiresAt || !left || !right || Math.min(left.at, right.at) < startsAt ||
          Math.max(left.at, right.at) >= expiresAt || Math.abs(left.at - right.at) > maxQuoteAgeMs ||
          spread === null || spread > condition.maxGapCents) {
        this.conditions.delete(key)
        continue
      }
      if (this.fired.has(key)) continue
      const quotes = [left, right]
      const old = this.conditions.get(key)
      if (!old || !timestampsContinuous(old.previous, quotes)) {
        this.conditions.set(key, { first: quotes, previous: quotes })
        continue
      }
      if (quotes.some((q, i) => q.at === old.previous[i].at)) continue
      old.previous = quotes
      if (Math.min(...quotes.map((q, i) => q.at - old.first[i].at)) < condition.holdSeconds * 1000) continue
      this.fired.add(key)
      this.report({
        kind: 'DSH 监控条件满足', label: condition.leader + ' / ' + condition.challenger, detectedAt: now,
        quotes: [...old.first, ...quotes], planRunId: runId,
        detail: `${condition.side === 'bid' ? '买一' : '卖一'}差 ≤ ${condition.maxGapCents}¢，持续至少 ${condition.holdSeconds} 秒，${new Date(expiresAt).toISOString()} 到期`,
      }, runId + '/' + key)
    }
    return leader
  }

  priority(now: number) {
    const pending = Array.from(this.pending.values()).filter(alert => now - alert.detectedAt <= alertLifetimeMs)
    if (pending.some(alert => alert.kind === '同站实测越过热门档上界')) return 2
    return pending.some(alert => now - alert.detectedAt >= mergeMs) ? 1 : 0
  }

  alerts(now: number, planRunId?: string, includeRecent = false, waitingForSettlement = false) {
    for (const [key, alert] of Array.from(this.pending)) {
      if (now - alert.detectedAt > alertLifetimeMs || (alert.planRunId && alert.planRunId !== planRunId)
        || (waitingForSettlement && !settlementWakeEvents.has(alert.kind))) this.pending.delete(key)
    }
    const pending = Array.from(this.pending.values())
    return includeRecent || pending.some(alert => now - alert.detectedAt >= mergeMs) ? pending : []
  }

  acknowledge(alerts: readonly MarketAlert[]) {
    const sent = new Set(alerts)
    for (const [key, alert] of Array.from(this.pending)) if (sent.has(alert)) this.pending.delete(key)
  }
}

type BookReader = (token: string, depth: number) => Promise<{
  bookTimestampUtc: string
  freshness: string
  bestBid: { price: number; size: number } | null
  bestAsk: { price: number; size: number } | null
}>

export async function sampleMarket(
  markets: readonly WatchMarket[],
  plans: readonly MarketWatchPlan[],
  readBook: BookReader = fetchClobOrderBook,
): Promise<Map<string, WatchQuote>> {
  const planned = new Set(plans.flatMap(p => [p.leaderToken, p.challengerToken]))
  const selected = new Map(markets.flatMap((m, index) => m.yesTokenId && m.acceptingOrders !== false &&
    (index < 2 || planned.has(m.yesTokenId)) ? [[m.yesTokenId, m] as const] : []))
  const quotes = await Promise.all(Array.from(selected).map(async ([token, market]) => {
    try {
      const b = await readBook(token, 1)
      if (b.freshness !== 'recent') return null
      return {
        token, label: market.label, at: Date.parse(b.bookTimestampUtc),
        bid: b.bestBid ? Number((b.bestBid.price * 100).toFixed(2)) : null,
        ask: b.bestAsk ? Number((b.bestAsk.price * 100).toFixed(2)) : null,
        bidSize: b.bestBid?.size ?? null, askSize: b.bestAsk?.size ?? null,
      }
    } catch { return null }
  }))
  return new Map(quotes.flatMap(q => q ? [[q.token, q]] : []))
}
