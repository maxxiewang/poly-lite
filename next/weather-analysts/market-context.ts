import { fetchClobOrderBook } from '../services/polymarket/order-book'
import { entryConditions, type EntryCondition } from '../weather-entry/condition-status'
import { fetchClobPriceHistory, historicalWindow, type HistoryPoint } from '../weather-entry/price-history'
import { FLOOR } from '../weather-entry/strategy'
import type { BucketProgress } from '../weather-entry/status-types'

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
type HistoryReader = typeof fetchClobPriceHistory

const MAX_AGE_MS = 5 * 60_000
const PLATFORM_LOOKBACK_SECONDS = 8 * 3600
const TOP_BUCKETS = 5
const BOOK_DEPTH = 5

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
    belowFloorPointCount: within.filter((point) => point.p < FLOOR).length,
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

// 原五闸口径的“连续 ≥65¢ 区间”：只服务第二闸，不是平台质量定义。
// 分钟数据允许 5 分钟空档；超出空档或跌破底线即视为本段结束。
function platform(points: readonly HistoryPoint[], at: number, timezone: string) {
  const from = at - PLATFORM_LOOKBACK_SECONDS * 1000
  const within = points.filter((point) => point.t * 1000 >= from && point.t * 1000 < at)
  if (!within.length) return null
  const newest = within[within.length - 1]
  const stale = at - newest.t * 1000 > MAX_AGE_MS
  let lastDip = -1
  for (let i = within.length - 1; i >= 0; i--) {
    if (within[i].p < FLOOR) {
      lastDip = i
      break
    }
  }
  // 从最新点向前回溯：跌破底线或间隔超过5分钟即视为本段平台结束。
  let start = within.length - 1
  while (start > 0) {
    const previous = within[start - 1]
    const current = within[start]
    if (current.p < FLOOR || previous.p < FLOOR) break
    if (current.t * 1000 - previous.t * 1000 > MAX_AGE_MS) break
    start--
  }
  const run = within[start].p < FLOOR ? [] : within.slice(start)
  const prices = within.map((point) => point.p)
  return {
    lookbackHours: PLATFORM_LOOKBACK_SECONDS / 3600,
    samples: within.length,
    lowestCents: cents(Math.min(...prices)),
    belowFloorPointCount: prices.filter((price) => price < FLOOR).length,
    lastDipBelowFloor: lastDip < 0 ? null : {
      priceCents: cents(within[lastDip].p),
      at: localTime(timezone, within[lastDip].t * 1000),
    },
    currentRun: run.length === 0 ? null : {
      startedAt: localTime(timezone, run[0].t * 1000),
      durationMinutes: Math.max(0, Math.round((at - run[0].t * 1000) / 60_000)),
      coversWholeLookback: start === 0,
      recoveredAfterDip: lastDip >= 0,
      samples: run.length,
      lowestCents: cents(Math.min(...run.map((point) => point.p))),
      stale,
    },
    currentPriceCents: cents(newest.p),
    currentObservedAt: localTime(timezone, newest.t * 1000),
  }
}

// 用同一批 8 小时显示价序列还原领先档切换，回答“今天盘面发生了什么”。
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
  const levels = (rows: { price: number; size: number }[]) =>
    rows.slice(0, 3).map((row) => ({ priceCents: cents(row.price), size: row.size }))
  return {
    source: book.source,
    bookTimestampUtc: book.bookTimestampUtc,
    ageMs: book.ageMs,
    freshness: book.freshness,
    bestBidCents: book.bestBid ? cents(book.bestBid.price) : null,
    bestAskCents: book.bestAsk ? cents(book.bestAsk.price) : null,
    spreadCents: book.bestBid && book.bestAsk ? cents(book.bestAsk.price - book.bestBid.price) : null,
    bestBidSize: book.bestBid?.size ?? null,
    bestAskSize: book.bestAsk?.size ?? null,
    bidLevels: levels(book.bids),
    askLevels: levels(book.asks),
    totalBidLevels: book.totalBidLevels,
    totalAskLevels: book.totalAskLevels,
    priceUnit: '美分/份（可成交报价）',
    sizeUnit: '份',
  }
}

export async function buildMarketContext(input: {
  markets: readonly ContextMarket[]
  timezone: string
  threshold: number
  maxPrice?: number | null
  maxSpreadCents?: number
  now?: number
  fetchBook?: BookReader
  fetchHistory?: HistoryReader
}) {
  const now = input.now ?? Date.now()
  const fetchBook = input.fetchBook ?? fetchClobOrderBook
  const fetchHistory = input.fetchHistory ?? fetchClobPriceHistory
  const gaps: ContextGap[] = []
  const ranked = [...input.markets]
    .filter((market) => market.label)
    .sort((left, right) =>
      (right.yesPrice ?? -1) - (left.yesPrice ?? -1)
      || (right.volume ?? -1) - (left.volume ?? -1)
      || (right.liquidity ?? -1) - (left.liquidity ?? -1))
    .slice(0, TOP_BUCKETS)
  const series: { label: string; points: HistoryPoint[] }[] = []
  const buckets = await mapLimit(ranked, 3, async (market, index) => {
    const base = {
      label: market.label,
      displayYesPriceCents: market.yesPrice === null ? null : cents(market.yesPrice),
      volume: market.volume ?? null,
      liquidity: market.liquidity ?? null,
      acceptingOrders: market.acceptingOrders ?? null,
    }
    const token = market.yesTokenId ?? null
    if (!token) {
      gaps.push({ priority: 'P1', text: `${market.label}：缺少 YES CLOB token，无法读取真实盘口` })
      return { ...base, book: null, history60m: null, gates: null, aboveFloorRun8h: null }
    }
    const end = Math.ceil(now / 1000)
    const [book, history] = await Promise.all([
      captured(fetchBook(token, BOOK_DEPTH)),
      captured(fetchHistory(token, end, AbortSignal.timeout(8000), PLATFORM_LOOKBACK_SECONDS)),
    ])
    if ('error' in book) gaps.push({ priority: 'P0', text: `${market.label}：真实买一/卖一不可用（${book.error}）` })
    if ('error' in history) gaps.push({ priority: 'P0', text: `${market.label}：历史不可用（${history.error}）` })
    const bookValue = 'value' in book ? book.value : null
    const historyValue = 'value' in history ? history.value : null
    if (historyValue) series[index] = { label: market.label, points: historyValue }
    const historyWindow = historyValue ? historicalWindow(historyValue, now, now, FLOOR) : null
    if (historyWindow && historyWindow.samples !== 60) {
      gaps.push({ priority: 'P0', text: `${market.label}：60分钟历史仅 ${historyWindow.samples}/60 个分钟检查点` })
    }
    // 五闸在这里按原程序规则确定性计算，AI 只引用结果，不再自行推导。
    const candidate: BucketProgress = {
      label: market.label,
      ask: bookValue?.bestAsk?.price ?? null,
      samples: historyWindow?.samples ?? 0,
      minimum: historyWindow?.minimum ?? null,
      historyFetchedAt: historyWindow ? now : null,
      newestHistoryAt: historyWindow?.newestAt ?? null,
      lastQuoteAt: bookValue ? now : null,
      gapCount: 0,
      reason: 'awaiting_cross',
      bookCheck: bookValue
        ? { ask: bookValue.bestAsk?.price ?? null, bid: bookValue.bestBid?.price ?? null, fetchedAt: now }
        : undefined,
    }
    const gates = entryConditions(candidate, input.threshold, input.maxPrice ?? null, input.maxSpreadCents, now)
    const floorRun = historyValue ? platform(historyValue, now, input.timezone) : null
    return {
      ...base,
      book: bookValue ? bookSummary(bookValue) : null,
      history60m: historyWindow && historyValue ? {
        source: 'Polymarket CLOB prices-history（显示价代理，非可成交）',
        samples: historyWindow.samples,
        minimumCents: historyWindow.minimum === null ? null : cents(historyWindow.minimum),
        floorCents: cents(FLOOR),
        belowFloorPointCount: historyWindow.floorEvidence?.below.length ?? 0,
        lastBelowFloor: historyWindow.floorEvidence?.below.length
          ? {
            priceCents: cents(historyWindow.floorEvidence.below.at(-1)!.price),
            at: localTime(input.timezone, historyWindow.floorEvidence.below.at(-1)!.sourceAt),
          }
          : null,
        trajectory: trajectory(historyValue, now, input.timezone),
      } : null,
      gates,
      aboveFloorRun8h: floorRun
        ? { definition: '连续位于 65¢ 以上的区间，仅服务原五闸第二闸，不代表平台质量。', ...floorRun }
        : null,
    }
  })
  return {
    generatedAt: new Date(now).toISOString(),
    cityLocalTime: localTime(input.timezone, now),
    thresholdCents: cents(input.threshold),
    floorCents: cents(FLOOR),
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
