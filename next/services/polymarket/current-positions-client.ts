const POSITIONS_API = 'https://data-api.polymarket.com/v2/positions'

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
  const input = value as Record<string, unknown>
  // v2 changes both names and economics: current_size is held inventory, total_size is lifetime volume.
  const row: Record<string, unknown> = 'token_id' in input ? {
    ...input, asset: input.token_id, conditionId: input.condition_id, size: input.current_size,
    avgPrice: input.avg_price, initialValue: input.entry_cost_usdc, currentValue: input.current_value,
    cashPnl: input.unrealized_pnl, percentPnl: input.percent_pnl, curPrice: input.current_price,
    eventSlug: input.event_slug, endDate: input.end_date,
  } : input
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

/** Data API v1 retired 2026-11-02. Never fall back to its bare-array contract.
 * Contract: https://data-api.polymarket.com/v2/openapi.json (GET /v2/positions).
 */
export async function fetchCurrentPolymarketPositions(
  wallet: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
) {
  if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) throw new Error('A valid Polymarket profile/funder wallet is required')
  const url = new URL(POSITIONS_API)
  url.searchParams.set('user', wallet)
  url.searchParams.set('status', 'OPEN')
  url.searchParams.set('filter_type', 'TOKENS')
  url.searchParams.set('filter_amount', '0.01')
  url.searchParams.set('include_archived', 'true')
  url.searchParams.set('limit', '500')
  url.searchParams.set('sort_by', 'CURRENT_VALUE')
  url.searchParams.set('sort_direction', 'DESC')

  const byAsset = new Map<string, PolymarketCurrentPosition>()
  const cursors = new Set<string>()
  for (let page = 0; page < 100; page++) {
    const response = await (options.fetchImpl ?? fetch)(new URL(url), {
      cache: 'no-store',
      headers: { Accept: 'application/json', 'User-Agent': 'poly-lite-current-positions/2.0' },
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    })
    if (!response.ok) throw Object.assign(new Error(`Polymarket positions request failed: HTTP ${response.status}`), { status: response.status })
    const payload = await response.json() as { data?: unknown; pagination?: { has_more?: unknown; next_cursor?: unknown } } | null
    if (!payload || !Array.isArray(payload.data) || typeof payload.pagination?.has_more !== 'boolean') throw new Error('positions_invalid_payload')
    for (const value of payload.data) {
      if (!value || typeof value !== 'object') throw new Error('positions_invalid_row')
      const row = value as Record<string, unknown>
      if (typeof row.token_id !== 'string' || !row.token_id || typeof row.condition_id !== 'string' || !row.condition_id
        || row.current_size == null || !Number.isFinite(Number(row.current_size)) || Number(row.current_size) < 0
        || typeof row.redeemable !== 'boolean' || typeof row.status !== 'string') throw new Error('positions_invalid_row')
      // OPEN in v2 includes redeemable holdings; preserve the caller's former non-redeemable scope.
      if (row.redeemable || row.status === 'REDEEMABLE' || row.status === 'CLOSED') continue
      if (row.status !== 'OPEN') throw new Error('positions_invalid_row')
      const position = normalizeCurrentPosition(row)
      if (!position) continue // Valid dust, not an absent/invalid API row.
      const current = byAsset.get(position.asset)
      if (current && (current.size !== position.size || current.conditionId !== position.conditionId)) throw new Error('positions_changed_during_pagination')
      byAsset.set(position.asset,position)
    }
    const next = payload.pagination.next_cursor
    if (!payload.pagination.has_more) {
      if (next != null) throw new Error('positions_invalid_pagination')
      return Array.from(byAsset.values()).sort((left,right) => right.currentValue-left.currentValue || right.size-left.size)
    }
    if (typeof next !== 'string' || !next || cursors.has(next)) throw new Error('positions_invalid_pagination')
    cursors.add(next)
    url.searchParams.set('cursor',next)
  }
  // Never enroll a partial cohort when pagination cannot be completed.
  throw new Error('positions_page_limit_exceeded')
}
