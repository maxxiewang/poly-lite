import { plausibleCost } from './filters'
import { scannablePair, type BookTimes } from './books'
import { orderCost } from './order-cost'
import { estimateHedge, predictNoAsks } from './quote'

type Level = [number, number]
export type Market = {
  isNegRisk?: boolean
  isYieldBearing?: boolean
  id: number
  categorySlug: string
  question: string
  description: string
  marketType: string
  tradingStatus: string
  feeRateBps: number
  feeExponent: number
  polymarketConditionIds?: string[]
  outcomes: {
    onChainId?: string
    indexSet: number
    name: string
    variantData?: { team?: { name: string } }
  }[]
  speedBump?: { liveDelayMs?: number }
}
export type Gamma = {
  version?: string
  positionIds?: string | string[]
  conditionId: string
  question: string
  description: string
  slug: string
  secondsDelay?: number
  line?: number
  sportsMarketType: string
  active: boolean
  acceptingOrders: boolean
  closed: boolean
  outcomes: string
  clobTokenIds: string
  feesEnabled?: boolean
  feeSchedule?: { rate: number; exponent: number }
}
export type Book = { updateTimestampMs?: number; marketId: number; asks: Level[]; bids: Level[] }
export type PolyBook = {
  timestamp?: string | number
  market?: string
  asset_id: string
  asks: { price: string; size: string }[]
  min_order_size: string
}
const kinds = { SPORTS_MONEYLINE: '胜负', SPORTS_SPREADS: '让分', SPORTS_TOTALS: '大小分' }
const clean = (s: string) => s?.toLowerCase().replace(/\s+/g, ' ').trim()
const idOf = (m: Market) =>
  m.polymarketConditionIds?.length === 1 ? m.polymarketConditionIds[0].toLowerCase() : ''
function pair(value: string): string[] {
  try {
    const a = JSON.parse(value)
    return Array.isArray(a) && a.length === 2 && a.every((x) => typeof x === 'string' && x) && a[0] !== a[1]
      ? a
      : []
  } catch {
    return []
  }
}

// Align the exchange tokens to Predict indexSet 1 and 2. Only the hedge leg flips sides.
function mapping(m: Market, g: Gamma) {
  if (
    !idOf(m) ||
    idOf(m) !== g.conditionId.toLowerCase() ||
    !g.active ||
    g.closed ||
    !g.acceptingOrders ||
    !m.categorySlug ||
    !(g.slug === m.categorySlug || g.slug.startsWith(m.categorySlug + '-')) ||
    m.marketType !== 'SPORTS_' + g.sportsMarketType?.toUpperCase() ||
    !m.description ||
    clean(m.description) !== clean(g.description) ||
    !m.question ||
    clean(m.question) !== clean(g.question)
  )
    return null
  const outcomes = pair(g.outcomes)
  const names = outcomes.map(clean)
  const tokens =
    g.version === 'v2'
      ? pair(Array.isArray(g.positionIds) ? JSON.stringify(g.positionIds) : (g.positionIds ?? ''))
      : pair(g.clobTokenIds)
  if (!tokens.length || !names.length || m.outcomes.length !== 2) return null
  const ordered = [1, 2].map((index) => m.outcomes.find((o) => o.indexSet === index))
  if (!ordered[0] || !ordered[1] || names[0] === names[1] || names.some((n) => !n)) return null
  if (ordered[0].onChainId && ordered[0].onChainId === ordered[1].onChainId) return null
  const question = clean(m.question)
  const sides = ordered.map((o) => clean(o?.variantData?.team?.name || o?.name || ''))
  const spread = question.match(/^spread: (.+) \(([+-]\d+\.5)\)$/)
  if (m.marketType === 'SPORTS_TOTALS') {
    const line = question.match(/(?:^|: )o\/u (\d+\.5)$/)?.[1]
    if (!line || (g.line != null && g.line !== Number(line))) return null
    for (const i of [0, 1]) {
      const side = sides[i]
      if (side !== 'over ' + line && side !== 'under ' + line) return null
      sides[i] = side.split(' ')[0]
    }
  } else if (m.marketType === 'SPORTS_SPREADS') {
    if (!spread || !sides.includes(spread[1]) || (g.line != null && g.line !== Number(spread[2]))) return null
  } else if (m.marketType === 'SPORTS_MONEYLINE') {
    const teams = question.split(/ vs\.? /)
    if (teams.length !== 2 || !sides.every((side) => teams.includes(side))) return null
  } else return null
  const indices = sides.map((side) => names.indexOf(side))
  if (indices.includes(-1) || indices[0] === indices[1]) return null
  const polyOutcomes = indices.map((i) => outcomes[i])
  const directions = polyOutcomes.map((name, i) => {
    if (m.marketType === 'SPORTS_TOTALS') return ordered[i]!.name
    if (!spread) return name
    const line = Number(spread[2]) * (sides[i] === spread[1] ? 1 : -1)
    return name + ' ' + (line > 0 ? '+' : '') + line
  })
  return { tokens: indices.map((i) => tokens[i]), polyOutcomes, directions }
}
export function matchMarket(m: Market, g: Gamma) {
  return mapping(m, g)?.tokens ?? null
}

function chunks<T>(items: T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  )
}
type Source = 'Predict' | 'Gamma' | 'CLOB'
export type Audit = { predict: Map<number, Book>; poly: Map<string, PolyBook> }
export async function scan(key = process.env.PREDICT_FUN_API_KEY, request = fetch, audit?: Audit) {
  const start = Date.now()
  const errors: Partial<Record<Source, string>> = {}
  const calls = { Predict: 0, Gamma: 0, CLOB: 0 }
  async function read<T>(source: Source, url: string, body?: string): Promise<T | null> {
    calls[source]++
    if (source === 'Predict' && !key) {
      errors.Predict = '未配置 API Key'
      return null
    }
    try {
      const r = await request(url, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        ...(source === 'Predict' ? { headers: { 'x-api-key': key! } } : {}),
        ...(body ? { method: 'POST', body, headers: { 'Content-Type': 'application/json' } } : {}),
      })
      if (!r.ok) {
        errors[source] = 'HTTP ' + r.status
        return null
      }
      return (await r.json()) as T
    } catch (e) {
      errors[source] = e instanceof Error && e.name === 'TimeoutError' ? '连接超时' : '请求失败'
      return null
    }
  }
  const markets = new Map<number, Market>()
  const cursors = new Set<string>()
  let cursor = ''
  let pages = 0,
    fetched = 0,
    duplicates = 0,
    excluded = 0
  let complete = false
  while (true) {
    const page = await read<{ data: Market[]; cursor?: string }>(
      'Predict',
      'https://api.predict.fun/v1/markets?first=100&marketVariant=SPORTS_NBA&status=OPEN' +
        (cursor ? '&after=' + encodeURIComponent(cursor) : ''),
    )
    if (!Array.isArray(page?.data)) {
      errors.Predict ??= '无法读取市场'
      break
    }
    pages++
    fetched += page.data.length
    for (const m of page.data) {
      if (!Object.hasOwn(kinds, m.marketType) || m.tradingStatus !== 'OPEN') {
        excluded++
        continue
      }
      if (markets.has(m.id)) duplicates++
      markets.set(m.id, m)
    }
    cursor = page.cursor ?? ''
    if (!cursor) {
      complete = true
      break
    }
    if (typeof cursor !== 'string' || cursors.has(cursor) || !page.data.length) {
      errors.Predict = '分页游标异常'
      break
    }
    cursors.add(cursor)
  }
  const list = Array.from(markets.values())
  const unique = new Set<string>()
  const seen = new Set<string>()
  for (const id of list.map(idOf).filter(Boolean)) {
    if (seen.has(id)) unique.delete(id)
    else {
      seen.add(id)
      unique.add(id)
    }
  }
  const gamma = new Map<string, Gamma>()
  const batches = chunks(Array.from(unique), 30)
  await Promise.all(
    Array.from({ length: Math.min(4, batches.length) }, async () => {
      while (batches.length) {
        const batch = batches.shift()!

        const data = await read<Gamma[]>(
          'Gamma',
          'https://gamma-api.polymarket.com/markets?limit=100&' +
            batch.map((id) => 'condition_ids=' + encodeURIComponent(id)).join('&'),
        )
        if (!Array.isArray(data)) {
          errors.Gamma ??= '无法读取市场'
          continue
        }
        for (const g of data) gamma.set(g.conditionId.toLowerCase(), g)
      }
    }),
  )
  const matches = list.map((m) => {
    const g = gamma.get(idOf(m))
    const match = g && unique.has(idOf(m)) ? mapping(m, g) : null
    return {
      m,
      g,
      tokens: match?.tokens ?? null,
      polyOutcomes: match?.polyOutcomes,
      directions: match?.directions,
    }
  })
  // Price each batch immediately. A slow later batch must not age out earlier pairs.
  async function price(batchRows: typeof matches) {
    const predict = new Map<number, { book: Book; at: number }>()
    const poly = new Map<string, { book: PolyBook; at: number }>()
    await Promise.all([
      ...chunks(
        batchRows.map((x) => x.m),
        100,
      ).map(async (batch) => {
        const result = await read<{ data: Book[] }>(
          'Predict',
          'https://api.predict.fun/v1/markets/orderbooks?ids=' + batch.map((m) => m.id).join(','),
        )
        if (!Array.isArray(result?.data)) {
          errors.Predict ??= '盘口缺失'
          return
        }
        for (const book of result.data) predict.set(book.marketId, { book, at: Date.now() })
      }),
      ...chunks(
        batchRows.flatMap((x) => x.tokens ?? []),
        100,
      ).map(async (batch) => {
        const result = await read<PolyBook[]>(
          'CLOB',
          'https://clob.polymarket.com/books',
          JSON.stringify(batch.map((token_id) => ({ token_id }))),
        )
        if (!Array.isArray(result)) {
          errors.CLOB ??= '盘口缺失'
          return
        }
        for (const book of result) poly.set(book.asset_id, { book, at: Date.now() })
      }),
    ])
    if (audit) {
      predict.forEach(({ book }, id) => audit.predict.set(id, book))
      poly.forEach(({ book }, id) => audit.poly.set(id, book))
    }
    const at = Date.now()
    return batchRows.map(({ m, g, tokens, directions, polyOutcomes }) => {
      const labels = [1, 2].map((i) => m.outcomes.find((o) => o.indexSet === i)?.name ?? '—')
      const fees = g?.feesEnabled === false ? { rate: 0, exponent: 1 } : g?.feeSchedule
      const blocked = !idOf(m)
        ? '关联 ID 缺失或多重'
        : !unique.has(idOf(m))
          ? '重复关联'
          : !g
            ? errors.Gamma
              ? 'Gamma 数据缺失'
              : '未找到对应市场'
            : !tokens
              ? '规则或方向待核验'
              : !fees || m.feeExponent !== 1
                ? '费率待核验'
                : ''
      const meta = {
        blocked,
        id: m.id,
        conditionId: idOf(m),
        polySlug: g?.slug,
        auditReady: predict.has(m.id) && !!tokens?.every((token) => poly.has(token)),
        predictFlags:
          typeof m.isNegRisk === 'boolean' && typeof m.isYieldBearing === 'boolean'
            ? { isNegRisk: m.isNegRisk, isYieldBearing: m.isYieldBearing }
            : undefined,
        predictTokens: [1, 2].map((i) => m.outcomes.find((o) => o.indexSet === i)?.onChainId),
        protocol: g?.version,

        polyFees: fees,
        tokens,
        slug: m.categorySlug,
        question: m.question,
        kind: kinds[m.marketType as keyof typeof kinds],
        linked: !!idOf(m),
        matched: !!tokens,
        labels,
        directions,
        polyOutcomes,
        delay: m.speedBump?.liveDelayMs,
        polyDelayMs: (g?.secondsDelay ?? 0) * 1000,
        bps: m.feeRateBps,
      }
      return priceMarket(meta, predict.get(m.id), poly, at)
    })
  }
  const groups = chunks(matches, 100)
  const rows: Awaited<ReturnType<typeof price>> = []
  for (const block of chunks(groups, 4)) rows.push(...(await Promise.all(block.map(price))).flat())
  const coverage = { pages, fetched, duplicates, excluded, complete, ...coverageOf(rows) }
  const at = Date.now()
  return { at, duration: at - start, coverage, errors, calls, rows }
}
type Meta = BookTimes & {
  id: number
  conditionId: string
  polySlug?: string
  auditReady?: boolean
  predictFlags?: { isNegRisk: boolean; isYieldBearing: boolean }
  predictTokens?: (string | undefined)[]
  protocol?: string
  polyFees?: { rate: number; exponent: number }
  tokens: string[] | null
  slug: string
  question: string
  kind: string
  linked: boolean
  matched: boolean
  labels: string[]
  directions?: string[]
  polyOutcomes?: string[]
  polyDelayMs?: number
  delay?: number
  bps: number
  blocked?: string
}
export function priceMarket(
  meta: Meta,
  p: { book: Book; at: number } | undefined,
  poly: Map<string, { book: PolyBook; at: number }>,
  at: number,
  streamCatalogAt?: number,
) {
  const { tokens, polyFees: fees } = meta
  const times: BookTimes = {
    streamCatalogAt,
    exchangeTimes: {
      predict: p?.book.updateTimestampMs,
      poly:
        tokens?.map((token) => {
          const ts = poly.get(token)?.book.timestamp
          return ts == null ? undefined : Number(ts)
        }) ?? [],
    },
    bookTimes: { predict: p?.at, poly: tokens?.map((token) => poly.get(token)?.at) ?? [] },
  }
  const sides = [p?.book.asks ?? [], predictNoAsks(p?.book.bids ?? [])]
  let reason =
    meta.blocked ||
    (!p
      ? 'Predict 缺盘口'
      : sides.every((side) => side.length) &&
          sides.reduce((sum, side) => sum + Math.min(...side.map((l) => l[0])), 0) <= 1
        ? 'Predict 盘口交叉'
        : '')
  if (!reason && tokens) {
    const [a, b] = tokens.map((token) => poly.get(token)?.book)
    if (a?.asks.length && b?.asks.length) {
      const best = (book: PolyBook) => Math.min(...book.asks.map((level) => Number(level.price)))
      if (best(a) + best(b) < 1 - 1e-9) reason = 'Poly 盘口交叉'
    }
  }
  const quotes = []
  if (!reason && tokens && p && fees) {
    for (const i of [0, 1]) {
      const a = poly.get(tokens[1 - i])
      if (!a) {
        reason ||= 'CLOB 缺盘口'
        continue
      }
      if (
        a.book.asset_id !== tokens[1 - i] ||
        (a.book.market && a.book.market.toLowerCase() !== meta.conditionId) ||
        p.book.marketId !== meta.id
      ) {
        reason = '盘口标识不匹配'
        continue
      }
      if (!scannablePair(times, i, at)) {
        reason = '盘口过期或不同步'
        continue
      }
      const asks = a.book.asks.map((l) => [Number(l.price), Number(l.size)] as Level)
      for (const q of [5, 10, 25, 50, 100, 500]) {
        const r = estimateHedge({
          netShares: q,
          polyAsks: asks,
          polyFees: fees,
          polyMinShares: Number(a.book.min_order_size),
          predictAsks: sides[i],
          predictBps: meta.bps,
          extraUsd: 0,
          payouts: [[0.5, 0.5]],
        })
        if (r) {
          if (!plausibleCost(q, r.totalUsd)) {
            reason = '双边成本异常，待核验'
            continue
          }
          // Keep estimated quotes visible even if their exact order sizes cannot be signed.
          let cap: { costCap?: number } = {}
          if (r.positive && fees.exponent === 1) {
            try {
              cap = { costCap: orderCost(q, meta.bps, fees.rate, sides[i], asks).costCap }
            } catch {
              // Invalid depth, rounding or SDK rejection must never qualify for a trade.
            }
          }
          quotes.push({
            ...cap,
            q,
            i,
            total: r.totalUsd,
            pnl: r.worstUsd,
            positive: r.positive,
            polyPrice: r.poly.spend / q,
            predictPrice: r.predict.spend / r.predict.gross,
            polyFee: r.poly.fee,
            withheld: r.predict.withheld,
          })
        }
      }
    }
  }
  return {
    ...meta,
    ...times,
    observedAt: at,
    hasBook: !!p,
    prices: sides.map((side) => (side.length ? Math.min(...side.map((l) => l[0])) : null)),
    quotes,
    reason: reason || '深度或最小订单限制',
  }
}

export type LiveRow = ReturnType<typeof priceMarket>
export function coverageOf(rows: LiveRow[]) {
  const reasons: Record<string, number> = {}
  for (const row of rows) if (!row.quotes.length) reasons[row.reason] = (reasons[row.reason] ?? 0) + 1
  return {
    reasons,
    books: rows.filter((r) => r.hasBook).length,
    priced: rows.filter((r) => r.quotes.length).length,
    both: rows.filter((r) => r.quotes.some((q) => q.i === 0) && r.quotes.some((q) => q.i === 1)).length,
    types: Object.values(kinds).map((kind) => ({
      kind,
      total: rows.filter((r) => r.kind === kind).length,
      priced: rows.filter((r) => r.kind === kind && r.quotes.length).length,
    })),
  }
}
export type FeedStatus = {
  connected: number
  connections: number
  books: number
  target: number
  updates: number
  retries: number
  last: number
  failures: number
}
export type Snapshot = Awaited<ReturnType<typeof scan>> & {
  trial?: import('./trial').TrialStatus
  live?: { catalogAt: number; predict: FeedStatus; poly: FeedStatus; calculations: number }
}
