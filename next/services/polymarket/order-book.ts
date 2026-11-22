import { z } from 'zod'

export const clobTokenId = z.string().trim().regex(/^[1-9][0-9]{0,77}$/)
export const clobBookDepth = z.number().int().min(1).max(50)

const MAX_BOOK_AGE_MS = 15_000
const positiveDecimal = z.string().regex(/^\d+(?:\.\d+)?$/).transform(Number).pipe(z.number().finite().positive())
const bookLevel = z.object({ price: positiveDecimal.pipe(z.number().lt(1)), size: positiveDecimal })
const bookResponse = z.object({
  asset_id: clobTokenId,
  market: z.string().min(1),
  timestamp: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().positive()),
  bids: z.array(bookLevel),
  asks: z.array(bookLevel),
  min_order_size: positiveDecimal,
  tick_size: positiveDecimal.pipe(z.number().lt(1)),
})

export class ClobBookError extends Error {
  constructor(public readonly code: string, message: string) { super(message) }
}

export async function fetchClobOrderBook(tokenId: string, limit: number, fetcher: typeof fetch = fetch, now = Date.now) {
  const asset = clobTokenId.parse(tokenId)
  const depth = clobBookDepth.parse(limit)
  const url = new URL('https://clob.polymarket.com/book')
  url.searchParams.set('token_id', asset)
  const response = await fetcher(url, {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8_000),
  }).catch(() => {
    throw new ClobBookError('CLOB_BOOK_UNAVAILABLE', 'CLOB 盘口请求失败或超时。')
  })
  if (!response.ok) {
    throw new ClobBookError(
      response.status === 404 ? 'CLOB_BOOK_NOT_FOUND' : 'CLOB_BOOK_UNAVAILABLE',
      `CLOB 盘口请求返回 HTTP ${response.status}。`,
    )
  }

  const book = bookResponse.safeParse(await response.json().catch(() => null))
  if (!book.success || book.data.asset_id !== asset) {
    throw new ClobBookError('CLOB_BOOK_INVALID', 'CLOB 盘口字段无效或 token ID 不匹配。')
  }
  const { bids, asks, timestamp, min_order_size: minOrderSize, tick_size: tickSize, market } = book.data
  bids.sort((left, right) => right.price - left.price)
  asks.sort((left, right) => left.price - right.price)
  const fetchedAt = now()
  const bookAt = timestamp < 1e12 ? timestamp * 1000 : timestamp
  const ageMs = fetchedAt - bookAt
  if (ageMs < -1000 || (bids[0] && asks[0] && bids[0].price > asks[0].price)) {
    throw new ClobBookError('CLOB_BOOK_INVALID', 'CLOB 盘口时间在未来或买一高于卖一。')
  }

  return {
    source: 'Polymarket CLOB /book',
    tokenId: asset,
    conditionId: market,
    bookTimestampUtc: new Date(bookAt).toISOString(),
    fetchedAtUtc: new Date(fetchedAt).toISOString(),
    ageMs: Math.max(0, ageMs),
    freshness: ageMs > MAX_BOOK_AGE_MS ? 'stale' : 'recent',
    maxAgeMs: MAX_BOOK_AGE_MS,
    priceUnit: 'USD per share',
    sizeUnit: 'shares',
    bestBid: bids[0] ?? null,
    bestAsk: asks[0] ?? null,
    bids: bids.slice(0, depth),
    asks: asks.slice(0, depth),
    totalBidLevels: bids.length,
    totalAskLevels: asks.length,
    minOrderSize,
    tickSize,
  }
}
