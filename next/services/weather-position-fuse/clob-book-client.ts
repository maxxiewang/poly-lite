export type ClobBookLevel = { price: number; size: number }
export type ClobBook = {
  tokenId: string
  bids: ClobBookLevel[]
  asks: ClobBookLevel[]
  tickSize: number
  minOrderSize: number
}

function numberValue(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function levels(value: unknown, side: 'bid' | 'ask') {
  if (!Array.isArray(value)) return []
  const parsed = value.flatMap((item): ClobBookLevel[] => {
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    const price = numberValue(row.price)
    const size = numberValue(row.size)
    return price != null && price > 0 && price < 1 && size != null && size > 0 ? [{ price, size }] : []
  })
  return parsed.sort((left, right) => side === 'bid' ? right.price - left.price : left.price - right.price)
}

export async function fetchClobBook(tokenId: string, options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<ClobBook> {
  if (!tokenId) throw new Error('tokenId is required')
  const url = new URL('https://clob.polymarket.com/book')
  url.searchParams.set('token_id', tokenId)
  const response = await (options.fetchImpl ?? fetch)(url, {
    cache: 'no-store',
    headers: { Accept: 'application/json', 'User-Agent': 'poly-lite-weather-position-fuse/1.0' },
    signal: AbortSignal.timeout(options.timeoutMs ?? 8_000),
  })
  if (!response.ok) throw new Error(`Polymarket order book request failed: HTTP ${response.status}`)
  const payload = await response.json() as Record<string, unknown>
  const tickSize = numberValue(payload.tick_size) ?? 0.01
  const minOrderSize = numberValue(payload.min_order_size) ?? 0
  return { tokenId, bids: levels(payload.bids, 'bid'), asks: levels(payload.asks, 'ask'), tickSize, minOrderSize }
}

function decimalsForTick(tick: number) {
  const text = tick.toString()
  return text.includes('.') ? Math.min(6, text.split('.')[1].length) : 0
}

function toTick(value: number, tick: number) {
  const decimals = decimalsForTick(tick)
  return Number((Math.round(value / tick) * tick).toFixed(decimals))
}

/** Mirrors BUY maker pricing: improve the external ask by one tick when safe. */
export function sellPostOnlyPrice(book: Pick<ClobBook, 'bids' | 'asks' | 'tickSize'>) {
  const ask = book.asks[0]?.price ?? null
  if (ask == null) return null
  const bid = book.bids[0]?.price ?? null
  const requested = ask - book.tickSize
  const restingFloor = bid == null ? book.tickSize : bid + book.tickSize
  const price = toTick(Math.max(requested, restingFloor), book.tickSize)
  return price > 0 && price < 1 ? price : null
}
