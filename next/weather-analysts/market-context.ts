import { fetchClobOrderBook } from '../services/polymarket/order-book'
import { entryConditions, historyAndBookConditions, type EntryCondition } from '../weather-entry/condition-status'
import { fetchMinutePriceHistory, type HistoryPoint } from '../weather-entry/price-history'
import type { BucketProgress } from '../weather-entry/status-types'
import { dshHistoryGate } from './history-gate'

export type ContextMarket = {
  id?: string
  label: string
  yesPrice: number | null
  yesTokenId?: string | null
  volume?: number | null
  liquidity?: number | null
  acceptingOrders?: boolean
}

export type ContextGap = { priority: 'P0' | 'P1' | 'P2'; text: string }

type BookReader = typeof fetchClobOrderBook
type HistoryReader = typeof fetchMinutePriceHistory

const MAX_AGE_MS = 5 * 60_000
const PLATFORM_LOOKBACK_SECONDS = 8 * 3600
const TOP_BUCKETS = 5

const cents = (value: number) => Number((value * 100).toFixed(2))

function localTime(timezone: string, epochMs: number) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(epochMs))
}

async function mapLimit<T, R>(items: readonly T[], limit: number, mapper: (item: T, index: number) => Promise<R>) {
  const results = new Array<R>(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next++
      if (index >= items.length) return
      results[index] = await mapper(items[index], index)
    }
  }))
  return results
}

async function captured<T>(promise: Promise<T>) {
  try {
    return { value: await promise }
  } catch (error) {
    if (error instanceof Error && 'status' in error && typeof error.status === 'number') {
      return { error: error.message + ' (HTTP ' + error.status + ')' }
    }
    return { error: error instanceof Error ? error.message : '未知错误' }
  }
}

function pointBefore(points: readonly HistoryPoint[], at: number) {
  let low = 0
  let high = points.length - 1
  let found = -1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (points[middle].t * 1000 <= at) {
      found = middle
      low = middle + 1
    } else high = middle - 1
  }
  if (found < 0) return null
  const point = points[found]
  return at - point.t * 1000 <= MAX_AGE_MS ? point : null
}

// 60 分钟窗口内的价格轨迹：只用于说明显示价如何变化，不当作买盘证据。
function trajectory(points: readonly HistoryPoint[], at: number, timezone: string) {
  const within = points.filter((point) => point.t * 1000 >= at - 60 * 60_000 && point.t * 1000 < at)
  if (!within.length) return null
  const anchor = (minutes: number) => {
    const point = pointBefore(points, at - minutes * 60_000)
    return point ? { priceCents: cents(point.p), at: localTime(timezone, point.t * 1000) } : null
  }
  const sorted = [...within].sort((left, right) => left.t - right.t)
  const last = sorted[sorted.length - 1]
  const prices = sorted.map((point) => point.p)
  const peak = Math.max(...prices)
  const median = [...prices].sort((left, right) => left - right)[Math.floor(prices.length / 2)]
  const range = (minutes: number) => {
    const part = sorted.filter((point) => point.t * 1000 >= at - minutes * 60_000)
    if (!part.length) return null
    const values = part.map((point) => point.p)
    return {
      samples: part.length,
      minimumCents: cents(Math.min(...values)),
      maximumCents: cents(Math.max(...values)),
      rangeCents: cents(Math.max(...values) - Math.min(...values)),
    }
  }
  // 5 分钟采样的方向翻转次数，作为“是否在反复拉扯”的客观证据。
  const sampled: number[] = []
  for (let time = at - 60 * 60_000; time <= at; time += 5 * 60_000) {
    const point = pointBefore(points, time)
    if (point) sampled.push(point.p)
  }
  let directionChanges = 0
  let previousSign = 0
  for (let i = 1; i < sampled.length; i++) {
    const sign = Math.sign(Math.round((sampled[i] - sampled[i - 1]) * 100))
    if (sign === 0) continue
    if (previousSign !== 0 && sign !== previousSign) directionChanges++
    previousSign = sign
  }
  return {
    windowMinutes: 60,
    samples: within.length,
    minimumCents: cents(Math.min(...prices)),
    maximumCents: cents(Math.max(...prices)),
    medianCents: cents(median),
    peakCents: cents(peak),
    drawdownFromPeakCents: cents(Math.max(0, peak - last.p)),
    recoveredToPeak: last.p >= peak - 0.01,
    directionChanges,
    range15m: range(15),
    range30m: range(30),
    range60m: range(60),
    now: anchor(0),
    at15m: anchor(15),
    at30m: anchor(30),
    at60m: anchor(60),
  }
}

// Five-minute ranges retain brief pullbacks that endpoint sampling would hide.
function precedingPath(points: readonly HistoryPoint[], at: number, timezone: string) {
  const slices = Array.from({ length: 24 }, (_, index) => {
    const start = at - (24 - index) * 5 * 60_000
    const prices = points.filter(({ t }) => t * 1000 >= start && t * 1000 < start + 5 * 60_000)
      .map(point => point.p)
    return prices.length ? [
      cents(Math.min(...prices)),
      cents(Math.max(...prices)),
      cents(prices.at(-1)!),
      prices.length,
    ] : null
  })
  return {
    fromLocal: localTime(timezone, at - 120 * 60_000),
    intervalMinutes: 5,
    basis: '显示价代理：[最低¢, 最高¢, 最后¢, 观测数]；null 表示该段缺样',
    slices,
  }
}

function leaderTimeline(series: { label: string; points: readonly HistoryPoint[] }[], at: number, timezone: string) {
  const available = series.filter((item) => item.points.length > 0)
  if (!available.length) return null
  const segments: { label: string; from: string; to: string }[] = []
  for (let time = at - PLATFORM_LOOKBACK_SECONDS * 1000; time <= at; time += 10 * 60_000) {
    let leader: { label: string; price: number } | null = null
    for (const item of available) {
      const point = pointBefore(item.points, time)
      if (point && (leader === null || point.p > leader.price)) leader = { label: item.label, price: point.p }
    }
    if (!leader) continue
    const stamp = localTime(timezone, time)
    const last = segments.at(-1)
    if (last && last.label === leader.label) last.to = stamp
    else segments.push({ label: leader.label, from: stamp, to: stamp })
  }
  return segments.length ? segments.slice(-12) : null
}

function bookSummary(book: Awaited<ReturnType<BookReader>>) {
  return {
    source: book.source,
    bookTimestampUtc: book.bookTimestampUtc,
    ageMs: book.ageMs,
    freshness: book.freshness,
    bestBidCents: book.bestBid ? cents(book.bestBid.price) : null,
    bestAskCents: book.bestAsk ? cents(book.bestAsk.price) : null,
    spreadCents: book.bestBid && book.bestAsk ? cents(book.bestAsk.price - book.bestBid.price) : null,
    priceUnit: '美分/份（可成交报价）',
  }
}

export async function buildMarketContext(input: {
  markets: readonly ContextMarket[]
  timezone: string
  now?: number
  fetchBook?: BookReader
  fetchHistory?: HistoryReader
  gateCandidate?: { label: string; spreadCapCents?: number }
}) {
  const now = input.now ?? Date.now()
  const fetchBook = input.fetchBook ?? fetchClobOrderBook
  const fetchHistory = input.fetchHistory ?? fetchMinutePriceHistory
  const gaps: ContextGap[] = []
  const ranked = [...input.markets]
    .filter((market) => market.label)
    .sort((left, right) =>
      (right.yesPrice ?? -1) - (left.yesPrice ?? -1)
      || (right.volume ?? -1) - (left.volume ?? -1)
      || (right.liquidity ?? -1) - (left.liquidity ?? -1))
    .slice(0, TOP_BUCKETS)
  const series: { label: string; points: HistoryPoint[] }[] = []
  const target = input.gateCandidate
  const matches = target ? input.markets.filter(m => m.label === target.label) : []
  const candidate = matches.length === 1 ? matches[0] : undefined
  const requested = candidate && !ranked.includes(candidate) ? [...ranked, candidate] : ranked
  const results = await mapLimit(requested, 3, async (market, index) => {
    const base = {
      label: market.label,
      displayYesPriceCents: market.yesPrice === null ? null : cents(market.yesPrice),
      acceptingOrders: market.acceptingOrders ?? null,
    }
    const token = market.yesTokenId ?? null
    if (!token) {
      gaps.push({ priority: 'P1', text: `${market.label}：缺少 YES CLOB token，无法读取真实盘口` })
      return { ...base, book: null, history60m: null, precedingPath: null, dshHistory30m: dshHistoryGate(null, now, null, '缺少 YES token'), review: null }
    }
    const end = Math.ceil(now / 1000)
    const [book, history] = await Promise.all([
      captured(fetchBook(token, 1)),
      captured(fetchHistory(token, end, AbortSignal.timeout(8000), PLATFORM_LOOKBACK_SECONDS)),
    ])
    if ('error' in book) gaps.push({ priority: 'P0', text: `${market.label}：真实买一/卖一不可用（${book.error}）` })
    if ('error' in history) gaps.push({ priority: 'P0', text: `${market.label}：历史不可用（${history.error}）` })
    const bookValue = 'value' in book ? book.value : null
    const historyValue = 'value' in history ? history.value : null
    if (historyValue?.length && index < ranked.length) series[index] = { label: market.label, points: historyValue }
    else if (historyValue?.length === 0) gaps.push({ priority: 'P1', text: `${market.label}：没有历史显示价样本` })
    const checkedAt = input.now ?? Date.now()
    const bookAt = bookValue ? Date.parse(bookValue.bookTimestampUtc) : null
    const usableBook = bookValue?.freshness === 'recent' && bookAt !== null && checkedAt - bookAt <= bookValue.maxAgeMs
    const history30m = dshHistoryGate(historyValue ?? null, now, historyValue ? checkedAt : null, 'error' in history ? history.error : undefined)
    const quote = usableBook ? { bid: bookValue.bestBid?.price ?? null, ask: bookValue.bestAsk?.price ?? null, fetchedAt: bookAt } : undefined
    const [, bidCondition, spreadCondition] = historyAndBookConditions({ samples: 0, minimum: null, bookCheck: quote }, target?.spreadCapCents, checkedAt)
    const review = market === candidate && target ? {
      label: market.label, token, historyAsOf: new Date(now).toISOString(), checkedAt: new Date(checkedAt).toISOString(),
      coveredMinutes: history30m.coveredMinutes, minimumCents: history30m.minimumCents,
      historySource: 'Polymarket Data API v2 /prices-history', bookSource: 'Polymarket CLOB /book',
      bookAt: bookValue?.bookTimestampUtc ?? null, bestBidCents: quote?.bid == null ? null : cents(quote.bid),
      bestAskCents: quote?.ask == null ? null : cents(quote.ask),
      spreadCents: quote?.ask != null && quote.bid != null ? cents(quote.ask - quote.bid) : null,
      spreadCapCents: target.spreadCapCents ?? null,
      conditions: [history30m, bidCondition, spreadCondition],
      historyIssue: 'error' in history ? history.error : !historyValue?.length ? '没有历史样本' : null,
      bookIssue: 'error' in book ? book.error : !usableBook ? '盘口已过期' : null,
    } : null
    return {
      ...base,
      review,
      dshHistory30m: history30m,
      book: bookValue ? bookSummary(bookValue) : null,
      history60m: historyValue?.length ? {
        source: 'Polymarket Data API v2 prices-history（1 分钟桶，显示价代理）',
        trajectory: trajectory(historyValue, now, input.timezone),
      } : null,
      precedingPath: historyValue?.length ? precedingPath(historyValue, now, input.timezone) : null,
    }
  })
  const review = results.find(row => row.review)?.review
  const buckets = results.slice(0, ranked.length).map(({ review: _review, ...bucket }) => bucket)
  return {
    ...(target && { gateRecheck: review ?? { label: target.label, issue: candidate ? '候选档缺少 YES token' : '候选档无法唯一匹配' } }),
    generatedAt: new Date(now).toISOString(),
    cityLocalTime: localTime(input.timezone, now),
    ranking: `按 Gamma 显示 YES 价降序，最多 ${TOP_BUCKETS} 档`,
    priceBasis: '显示价只用于排序、轨迹和领先档还原；可成交盘口只来自 CLOB /book；历史是 prices-history 显示价代理，不是可成交价。',
    leaderTimeline: leaderTimeline(series.filter((item): item is { label: string; points: HistoryPoint[] } => Boolean(item)), now, input.timezone),
    buckets,
    gaps,
  }
}

type StandardBucket = BucketProgress & { ask: number | null }

type StandardStatus = {
  state?: string
  asOf?: string | null
  status?: {
    phase?: string
    connected?: boolean
    maxPrice?: number | null
    maxSpreadCents?: number
    markets?: Array<{
      cityId: number
      day: string
      threshold: number
      accepting: boolean
      leadingBucket: string | null
      leadingAsk: number | null
      closest?: StandardBucket | null
      bucketProgress?: StandardBucket[]
      decision?: unknown
      consumed?: boolean
      endEvidence?: unknown
    }>
  } | null
  note?: string
}

// 读取已上线生产策略的五闸只读快照。失败必须显式标为不可用，不能当作“无信号”。
export async function readStandardGate(input: {
  cityId: number
  date: string
  origin: string
  fetcher?: typeof fetch
  now?: number
}) {
  const now = input.now ?? Date.now()
  const url = new URL('/api/weather-entry/status', input.origin)
  url.searchParams.set('city', String(input.cityId))
  url.searchParams.set('day', input.date)
  url.searchParams.set('detail', '1')
  let data: StandardStatus
  try {
    const response = await (input.fetcher ?? fetch)(url, { signal: AbortSignal.timeout(12_000) })
    if (!response.ok) return { available: false as const, note: `生产五闸状态接口 HTTP ${response.status}` }
    data = await response.json() as StandardStatus
  } catch {
    return { available: false as const, note: '生产五闸状态不可达' }
  }
  if (data.state !== 'ready' || !data.status) {
    return { available: false as const, note: `生产五闸状态不可用（${data.state ?? 'unknown'}）` }
  }
  const market = data.status.markets?.find((item) => item.cityId === input.cityId && item.day === input.date)
  if (!market) return { available: false as const, note: '生产策略未跟踪该城市日，五闸状态未知' }
  const configuredCap = Number(process.env.WEATHER_ENTRY_MAX_PRICE_CENTS) / 100
  const cap = data.status.maxPrice ?? (Number.isFinite(configuredCap) ? configuredCap : null)
  const spreadCap = data.status.maxSpreadCents
    ?? (Number.isFinite(Number(process.env.WEATHER_ENTRY_MAX_SPREAD_CENTS))
      ? Number(process.env.WEATHER_ENTRY_MAX_SPREAD_CENTS) : undefined)
  const conditions = entryConditions(market.closest ?? null, market.threshold, cap, spreadCap, now)
  return {
    available: true as const,
    asOf: data.asOf ?? null,
    state: data.state,
    accepting: market.accepting,
    connected: data.status.phase === 'running' && data.status.connected === true,
    thresholdCents: cents(market.threshold),
    maxPriceCents: cap === null ? null : cents(cap),
    spreadCapCents: spreadCap ?? null,
    candidate: market.closest?.label ?? null,
    candidateEvidence: market.closest ? {
      coveredMinutes: market.closest.samples,
      minimumCents: market.closest.minimum == null ? null : cents(market.closest.minimum),
      historyFetchedAt: market.closest.historyFetchedAt ?? null,
      bookFetchedAt: market.closest.bookCheck?.fetchedAt ?? null,
      bestBidCents: market.closest.bookCheck?.bid == null ? null : cents(market.closest.bookCheck.bid),
      bestAskCents: market.closest.bookCheck?.ask == null ? null : cents(market.closest.bookCheck.ask),
    } : null,
    conditions,
    passed: conditions.every((condition: EntryCondition) => condition.state === 'pass'),
    unknownConditions: conditions.filter((condition: EntryCondition) => condition.state === 'unknown').map((condition) => condition.name),
    leadingBucket: market.leadingBucket,
    leadingAskCents: market.leadingAsk === null ? null : cents(market.leadingAsk),
    decision: market.decision ?? null,
    consumed: market.consumed ?? false,
    buckets: (market.bucketProgress ?? []).map((bucket) => ({
      label: bucket.label,
      askCents: bucket.ask === null ? null : cents(bucket.ask),
      samples: bucket.samples,
      minimumCents: bucket.minimum === null ? null : cents(bucket.minimum),
      reason: bucket.reason,
      lastSeenAskCents: bucket.lastSeenAsk === undefined ? null : cents(bucket.lastSeenAsk),
      bookCheck: bucket.bookCheck ? {
        askCents: bucket.bookCheck.ask === null ? null : cents(bucket.bookCheck.ask),
        bidCents: bucket.bookCheck.bid === null ? null : cents(bucket.bookCheck.bid),
        ageMs: now - bucket.bookCheck.fetchedAt,
      } : null,
    })),
    interpretation: '这是已上线生产策略的五闸只读快照；不得修改门槛、65¢ 历史底线、买一底线或价差上限。',
  }
}
