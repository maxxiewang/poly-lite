const POSITIONS_API = 'https://data-api.polymarket.com/positions'

export type PolymarketCurrentPosition = {
  proxyWallet: string
  asset: string
  conditionId: string
  size: number
  avgPrice: number | null
  curPrice: number | null
  outcome: string
  title: string
  slug: string
  eventSlug: string
}

function stringValue(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function numberValue(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function normalizePosition(value: unknown): PolymarketCurrentPosition | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const asset = stringValue(row.asset)
  const conditionId = stringValue(row.conditionId)
  const size = numberValue(row.size)
  if (!asset || !conditionId || size == null || size <= 0) return null
  return {
    proxyWallet: stringValue(row.proxyWallet),
    asset,
    conditionId,
    size,
    avgPrice: numberValue(row.avgPrice),
    curPrice: numberValue(row.curPrice),
    outcome: stringValue(row.outcome),
    title: stringValue(row.title),
    slug: stringValue(row.slug),
    eventSlug: stringValue(row.eventSlug),
  }
}

async function fetchNoPositions(
  wallet: string,
  options: { eventId?: number; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) throw new Error('A valid Polymarket profile/funder wallet is required')
  if (options.eventId != null && (!Number.isInteger(options.eventId) || options.eventId <= 0)) {
    throw new Error('A positive Polymarket eventId is required')
  }
  const url = new URL(POSITIONS_API)
  url.searchParams.set('user', wallet)
  if (options.eventId != null) url.searchParams.set('eventId', String(options.eventId))
  url.searchParams.set('sizeThreshold', '0')
  url.searchParams.set('redeemable', 'false')
  url.searchParams.set('limit', '500')
  const response = await (options.fetchImpl ?? fetch)(url, {
    cache: 'no-store',
    headers: { Accept: 'application/json', 'User-Agent': 'poly-lite-weather-position-fuse/1.0' },
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
  })
  if (!response.ok) throw new Error(`Polymarket positions request failed: HTTP ${response.status}`)
  const payload = await response.json() as unknown
  if (!Array.isArray(payload)) throw new Error('Polymarket positions returned an unexpected payload')
  const byAsset = new Map<string, PolymarketCurrentPosition>()
  for (const value of payload) {
    const position = normalizePosition(value)
    if (!position || position.outcome.trim().toLowerCase() !== 'no') continue
    const current = byAsset.get(position.asset)
    if (!current || position.size > current.size) byAsset.set(position.asset, position)
  }
  return Array.from(byAsset.values())
}

/** Fetch every current NO position once for portfolio-first condition checks. */
export async function fetchCurrentNoPositions(
  wallet: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  return fetchNoPositions(wallet, options)
}

export async function fetchNoPositionsForEvent(
  wallet: string,
  eventId: number,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  return fetchNoPositions(wallet, { ...options, eventId })
}
