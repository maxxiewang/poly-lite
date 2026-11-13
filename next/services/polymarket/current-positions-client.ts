const POSITIONS_API = 'https://data-api.polymarket.com/positions'

export type PolymarketCurrentPosition = {
  asset: string
  conditionId: string
  size: number
  avgPrice: number
  initialValue: number
  currentValue: number
  cashPnl: number
  percentPnl: number
  curPrice: number
  title: string
  slug: string
  eventSlug: string
  outcome: string
  endDate: string | null
}

function stringValue(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function numberValue(value: unknown) {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function normalizeCurrentPosition(value: unknown): PolymarketCurrentPosition | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const asset = stringValue(row.asset)
  const conditionId = stringValue(row.conditionId)
  const size = numberValue(row.size)
  if (!asset || !conditionId || size == null || size <= 0.01) return null

  return {
    asset,
    conditionId,
    size,
    avgPrice: numberValue(row.avgPrice) ?? 0,
    initialValue: numberValue(row.initialValue) ?? 0,
    currentValue: numberValue(row.currentValue) ?? 0,
    cashPnl: numberValue(row.cashPnl) ?? 0,
    percentPnl: numberValue(row.percentPnl) ?? 0,
    curPrice: numberValue(row.curPrice) ?? 0,
    title: stringValue(row.title) || '未命名市场',
    slug: stringValue(row.slug),
    eventSlug: stringValue(row.eventSlug),
    outcome: stringValue(row.outcome) || '--',
    endDate: stringValue(row.endDate) || null,
  }
}

export async function fetchCurrentPolymarketPositions(
  wallet: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; rejectTruncated?: boolean } = {},
) {
  if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) throw new Error('A valid Polymarket profile/funder wallet is required')

  const url = new URL(POSITIONS_API)
  url.searchParams.set('user', wallet)
  url.searchParams.set('sizeThreshold', '0.01')
  url.searchParams.set('redeemable', 'false')
  url.searchParams.set('includeArchived', 'true')
  url.searchParams.set('limit', '500')
  url.searchParams.set('sortBy', 'CURRENT')
  url.searchParams.set('sortDirection', 'DESC')

  const response = await (options.fetchImpl ?? fetch)(url, {
    cache: 'no-store',
    headers: { Accept: 'application/json', 'User-Agent': 'poly-lite-current-positions/1.0' },
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
  })
  if (!response.ok) throw Object.assign(new Error(`Polymarket positions request failed: HTTP ${response.status}`), { status: response.status })

  const payload = await response.json() as unknown
  if (!Array.isArray(payload)) throw new Error('positions_invalid_payload')
  if (options.rejectTruncated && payload.length >= 500) throw new Error('positions_snapshot_may_be_truncated')

  const byAsset = new Map<string, PolymarketCurrentPosition>()
  for (const value of payload) {
    const position = normalizeCurrentPosition(value)
    if (!position) continue
    const current = byAsset.get(position.asset)
    if (!current || position.size > current.size) byAsset.set(position.asset, position)
  }

  return Array.from(byAsset.values()).sort((left, right) => (
    right.currentValue - left.currentValue || right.size - left.size
  ))
}
