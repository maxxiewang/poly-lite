import Database from 'better-sqlite3'
import path from 'path'
import { NextResponse } from 'next/server'
import { entrySignalEvidence } from '@/services/crypto-strategies/entry-signal-evidence'
import { holdEntryEvidence, isSingleEntryHoldStrategy, type HoldEntryEvidence } from '@/services/crypto-strategies/hold-entry-evidence'

import { fetchMarketResolutions, type MarketResolution } from '@/services/polymarket/market-resolution-client'
import {
  combinePerformance,
  summarizePerformance,
  tradeShares,
  type PerformanceSummary,
  type ResolvedTrade,
} from '@/services/crypto-strategies/performance'
import {
  settlePositionLots,
  type PositionLot,
  type PositionSellFill,
} from '@/services/crypto-strategies/position-performance'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), '..', 'poly_data.db')
const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 200

type StrategyId = 'hourly' | 'eth_15m' | 'btc_15m'

type StrategyGroup = {
  id: StrategyId
  name: string
  asset: string
  rule: string
}

const STRATEGY_GROUPS: StrategyGroup[] = [
  { id: 'hourly', name: '每小时阈值策略', asset: 'BTC + ETH', rule: 'BTC 50+53m / ETH 47+53m / 80¢' },
  { id: 'eth_15m', name: 'ETH 15 分钟（含历史策略）', asset: 'ETH', rule: '当前：14m/68¢触发，买另一方向≤37¢；历史策略分别列示' },
  { id: 'btc_15m', name: 'BTC 15 分钟（含历史策略）', asset: 'BTC', rule: '当前：13m/67¢触发，买另一方向≤38¢；历史策略分别列示' },
]

type StrategyKeyMeta = { id: StrategyId; name: string; asset: string; rule: string }

const STRATEGY_KEY_META: Record<string, StrategyKeyMeta> = {
  crypto_15m_btc_13m_67c_opposite_hold_v1: { id: 'btc_15m', name: 'BTC 15m 13m/67c opposite-entry hold', asset: 'BTC', rule: '13m起67¢首次crossing，买另一方向≤38¢，持有至结算' },
  crypto_15m_eth_14m_68c_opposite_hold_v1: { id: 'eth_15m', name: 'ETH 15m 14m/68c opposite-entry hold', asset: 'ETH', rule: '14m起68¢首次crossing，买另一方向≤37¢，持有至结算' },
  btc_50m_80c: { id: 'hourly', name: 'BTC 50m / 80¢', asset: 'BTC', rule: '每小时 50m 快照 / 80¢' },
  btc_53m_80c: { id: 'hourly', name: 'BTC 53m / 80¢', asset: 'BTC', rule: '每小时 53m 快照 / 80¢' },
  eth_47m_80c: { id: 'hourly', name: 'ETH 47m / 80¢', asset: 'ETH', rule: '每小时 47m 快照 / 80¢' },
  eth_53m_80c: { id: 'hourly', name: 'ETH 53m / 80¢', asset: 'ETH', rule: '每小时 53m 快照 / 80¢' },
  // The v1 hourly ledger (crypto_hourly_threshold_orders) predates per-leg
  // strategy_key, so its rows are attributed to this single synthetic leg.
  hourly_v1: { id: 'hourly', name: 'Hourly v1（单腿/市场）', asset: 'BTC + ETH', rule: '每小时单腿快照 / 80¢' },
  crypto_15m_eth_75c_v3_final_reversal: { id: 'eth_15m', name: 'ETH 15m 叠加 v3', asset: 'ETH', rule: '10–13m / 75¢ + 14–15m 首次反转 / 60¢' },
  crypto_15m_eth_75c_v2_additive: { id: 'eth_15m', name: 'ETH 15m 叠加 v2', asset: 'ETH', rule: '10–14m / 75¢' },
  crypto_15m_eth_75c_v1: { id: 'eth_15m', name: 'ETH 15m v1', asset: 'ETH', rule: '10–14m / 75¢' },
  crypto_15m_btc_65c_v3_final_reversal: { id: 'btc_15m', name: 'BTC 15m 叠加 v3', asset: 'BTC', rule: '10–13m / 65¢ + 14–15m 首次反转 / 60¢' },
  crypto_15m_btc_65c_v2_additive: { id: 'btc_15m', name: 'BTC 15m 叠加 v2', asset: 'BTC', rule: '10–14m / 65¢' },
  crypto_15m_btc_65c_v1: { id: 'btc_15m', name: 'BTC 15m v1', asset: 'BTC', rule: '10–14m / 65¢' },
  crypto_15m_btc_12m_70c_bidirectional_v1: { id: 'btc_15m', name: 'BTC 15m 12m/70c reversal', asset: 'BTC', rule: '12m 起 / 70¢ 双向首次 crossing' },
  crypto_15m_btc_13m_67c_single_entry_hold_v2: { id: 'btc_15m', name: 'BTC 15m 13m/67c first-entry hold（已退役）', asset: 'BTC', rule: '13m 起 / 67¢ 最先有效 crossing 一笔，持有至结算' },
  crypto_15m_eth_12m_65c_bidirectional_v1: { id: 'eth_15m', name: 'ETH 15m 12m/65c reversal', asset: 'ETH', rule: '12m 起 / 65¢ 双向首次 crossing' },
  crypto_15m_eth_13m_75c_bidirectional_v2: { id: 'eth_15m', name: 'ETH 15m 13m/75c reversal', asset: 'ETH', rule: '13m 起 / 75¢ 双向首次 crossing' },
  crypto_15m_eth_14m_68c_single_entry_hold_v3: { id: 'eth_15m', name: 'ETH 15m 14m/68c first-entry hold（已退役）', asset: 'ETH', rule: '14m 起 / 68¢ 最先有效 crossing 一笔，持有至结算' },
}

function strategyMetaFor(key: string, asset: string): StrategyKeyMeta | null {
  const known = STRATEGY_KEY_META[key]
  if (known) return known
  if (key.startsWith('crypto_15m_eth')) return { id: 'eth_15m', name: key, asset: 'ETH', rule: '' }
  if (key.startsWith('crypto_15m_btc')) return { id: 'btc_15m', name: key, asset: 'BTC', rule: '' }
  const hourly = /^(btc|eth)_\d+m_/i.exec(key)
  if (hourly) return { id: 'hourly', name: key, asset: (hourly[1] as string).toUpperCase(), rule: '' }
  return null
}

type SourceTable = 'crypto_hourly_threshold_orders' | 'crypto_hourly_threshold_order_attempts' | 'crypto_15m_threshold_order_attempts' | 'crypto_15m_threshold_orders'

const SOURCE_TABLES: readonly SourceTable[] = [
  'crypto_hourly_threshold_order_attempts',
  'crypto_hourly_threshold_orders',
  'crypto_15m_threshold_order_attempts',
  'crypto_15m_threshold_orders',
]

// v1 ledgers predate the per-leg `strategy_key` column. Without this fallback
// their rows were silently skipped, so Hourly v1 history never reached the
// statistics page at all.
const LEGACY_STRATEGY_KEY: Partial<Record<SourceTable, string>> = {
  crypto_hourly_threshold_orders: 'hourly_v1',
}

function strategyKeyExpr(database: Database.Database, table: SourceTable): string | null {
  if (hasColumn(database, table, 'strategy_key')) return 'strategy_key'
  const fallback = LEGACY_STRATEGY_KEY[table]
  return fallback ? `'${fallback}'` : null
}

type ExecutionCounts = {
  total: number
  submitted: number
  claimed: number
  rejected: number
  uncertain: number
}

type SubmittedOrderRow = {
  signalOutcome: 'UP' | 'DOWN' | null
  signalObservedAsk: number | null
  recordId: string
  strategyKey: string
  asset: string
  conditionId: string
  eventSlug: string
  outcome: 'UP' | 'DOWN'
  requestedShares: number | null
  requestedNotionalUsd: number
  entryPrice: number
  retryPrice: number | null
  monitorKey: string | null
  checkpointMinute: number | null
  exchangeOrderId: string | null
  claimedAt: string | null
  submittedAt: string | null
}

type TradeRow = SubmittedOrderRow & {
  shares: number | null
  fillBasis: HoldEntryEvidence['basis'] | 'legacy_estimate'
  settlement: {
    resolved: boolean
    winningOutcome: 'UP' | 'DOWN' | null
    won: boolean | null
    profitUsd: number | null
  }
}

/** User-WS-confirmed reverse SELL fill, also shown beside its strategy entries. */
type ReversalFillRow = {
  strategyKey: string
  asset: string
  conditionId: string
  eventSlug: string
  outcome: 'UP' | 'DOWN'
  exchangeOrderId: string | null
  exchangeTradeId: string | null
  shares: number | null
  price: number | null
  createdAt: string
}

type PositionFillRow = ReversalFillRow & {
  side: 'BUY' | 'SELL'
}

type LegStats = {
  strategyKey: string
  strategyId: StrategyId | null
  name: string
  asset: string
  rule: string
  execution: ExecutionCounts
  performance: PerformanceSummary
}

function tableExists(database: Database.Database, table: string) {
  return Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
}

function hasColumn(database: Database.Database, table: string, column: string) {
  return (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
    .some((item) => item.name === column)
}

function emptyExecution(): ExecutionCounts {
  return { total: 0, submitted: 0, claimed: 0, rejected: 0, uncertain: 0 }
}

function accumulateExecution(target: ExecutionCounts, status: string, count: number) {
  target.total += count
  if (status === 'submitted') target.submitted += count
  else if (status === 'claimed') target.claimed += count
  else if (status === 'rejected') target.rejected += count
  else if (status === 'uncertain') target.uncertain += count
}

function addExecution(target: ExecutionCounts, source: ExecutionCounts): ExecutionCounts {
  target.total += source.total
  target.submitted += source.submitted
  target.claimed += source.claimed
  target.rejected += source.rejected
  target.uncertain += source.uncertain
  return target
}

function queryExecution(database: Database.Database): Map<string, ExecutionCounts> {
  const result = new Map<string, ExecutionCounts>()
  for (const table of SOURCE_TABLES) {
    if (!tableExists(database, table)) continue
    const keyExpr = strategyKeyExpr(database, table)
    if (!keyExpr) continue
    const rows = database.prepare(`SELECT ${keyExpr} AS strategy_key, status, COUNT(*) AS n FROM ${table} GROUP BY ${keyExpr}, status`)
      .all() as Array<{ strategy_key: string; status: string; n: number }>
    for (const row of rows) {
      const key = row.strategy_key ?? ''
      if (!key) continue
      const target = result.get(key) ?? emptyExecution()
      accumulateExecution(target, row.status, row.n)
      result.set(key, target)
    }
  }
  return result
}

function querySubmittedOrders(database: Database.Database): SubmittedOrderRow[] {
  const rows: SubmittedOrderRow[] = []
  for (const table of SOURCE_TABLES) {
    if (!tableExists(database, table)) continue
    const keyExpr = strategyKeyExpr(database, table)
    if (!keyExpr) continue
    const sharesExpr = hasColumn(database, table, 'requested_shares') ? 'requested_shares' : 'NULL'
    const retryExpr = hasColumn(database, table, 'retry_price') ? 'retry_price' : 'NULL'
    const executionMaxExpr = hasColumn(database, table, 'execution_max_price') ? 'execution_max_price' : 'NULL'
    const entryJsonExpr = hasColumn(database, table, 'entry_json') ? 'entry_json' : 'NULL'
    const monitorExpr = hasColumn(database, table, 'monitor_key') ? 'monitor_key' : 'NULL'
    const checkpointExpr = hasColumn(database, table, 'checkpoint_minute') ? 'checkpoint_minute' : 'NULL'
    // `attempt_key` is stable for the modern ledgers.  Historical ledgers do
    // not have it, so rowid is used only to distinguish two old records in the
    // read-only statistics response.
    const recordIdExpr = hasColumn(database, table, 'attempt_key') ? 'attempt_key' : 'rowid'
    const statement = database.prepare(`SELECT
      '${table}:' || ${recordIdExpr} AS record_id,
      ${keyExpr} AS strategy_key, asset, condition_id, event_slug, outcome,
      requested_notional_usd, max_price, exchange_order_id, claimed_at, submitted_at,
      ${sharesExpr} AS requested_shares, ${executionMaxExpr} AS execution_max_price, ${retryExpr} AS retry_price,
      ${monitorExpr} AS monitor_key, ${checkpointExpr} AS checkpoint_minute, ${entryJsonExpr} AS entry_json
      FROM ${table}
      WHERE status = 'submitted'`)
    const tableRows = statement.all() as Array<{
      record_id: string; strategy_key: string; asset: string; condition_id: string; event_slug: string; outcome: string
      requested_notional_usd: number; max_price: number; exchange_order_id: string | null
      claimed_at: string | null; submitted_at: string | null
      entry_json: string | null
      requested_shares: number | null; execution_max_price: number | null; retry_price: number | null; monitor_key: string | null; checkpoint_minute: number | null
    }>
    for (const row of tableRows) {
      rows.push({
        ...entrySignalEvidence(row.entry_json),
        recordId: row.record_id,
        strategyKey: row.strategy_key,
        asset: row.asset,
        conditionId: row.condition_id,
        eventSlug: row.event_slug,
        outcome: row.outcome === 'DOWN' ? 'DOWN' : 'UP',
        requestedShares: row.requested_shares,
        requestedNotionalUsd: row.requested_notional_usd,
        // Actual fills remain User-WS truth; where an entry price must be
        // estimated, use the signed retry price, then the signed initial cap,
        // rather than misreporting the lower signal threshold as execution.
        entryPrice: row.retry_price ?? row.execution_max_price ?? row.max_price,
        retryPrice: row.retry_price,
        monitorKey: row.monitor_key,
        checkpointMinute: row.checkpoint_minute,
        exchangeOrderId: row.exchange_order_id,
        claimedAt: row.claimed_at,
        submittedAt: row.submitted_at,
      })
    }
  }
  return rows
    .sort((left, right) => Date.parse(right.submittedAt ?? right.claimedAt ?? '') - Date.parse(left.submittedAt ?? left.claimedAt ?? ''))
}

const STATS_SNAPSHOT_TTL_MS = 30_000

type StatsSnapshot = {
  databasePath: string
  expiresAtMs: number
  builtAt: string
  allTrades: TradeRow[]
  legs: LegStats[]
  strategies: Array<StrategyGroup & { execution: ExecutionCounts; performance: PerformanceSummary }>
  resolution: { requestedSlugs: number; resolvedSlugs: number; unresolvedSlugs: number; scopeTradeCount: number }
}

let statsSnapshot: StatsSnapshot | null = null

function queryPositionFills(database: Database.Database, conditionIds: readonly string[]): PositionFillRow[] {
  const uniqueConditions = Array.from(new Set(conditionIds.filter(Boolean)))
  if (!uniqueConditions.length) return []
  const tables = ['crypto_hourly_reversal_events', 'crypto_15m_reversal_events'] as const
  const requiredColumns = [
    'strategy_key', 'asset', 'condition_id', 'event_slug', 'outcome', 'event_type',
    'exchange_order_id', 'exchange_trade_id', 'shares', 'price', 'created_at',
  ]
  const fills: PositionFillRow[] = []
  const placeholders = uniqueConditions.map(() => '?').join(', ')
  for (const table of tables) {
    // Historical databases may predate reverse-liquidation audit.
    if (!tableExists(database, table) || !requiredColumns.every((column) => hasColumn(database, table, column))) continue
    const rows = database.prepare(`SELECT
      strategy_key, asset, condition_id, event_slug, outcome, event_type,
      exchange_order_id, exchange_trade_id, shares, price, created_at
      FROM ${table}
      WHERE event_type IN ('buy_fill', 'buy_fill_confirmed', 'sell_fill') AND condition_id IN (${placeholders})`)
      .all(...uniqueConditions) as Array<{
        strategy_key: string; asset: string; condition_id: string; event_slug: string; outcome: string
        event_type: string
        exchange_order_id: string | null; exchange_trade_id: string | null; shares: number | null; price: number | null; created_at: string
      }>
    for (const row of rows) {
      // Old hold buy_fill rows did not distinguish MATCHED from FAILED.
      // Preserve them as audit history, never upgrade them into final fills.
      if (isSingleEntryHoldStrategy(row.strategy_key) && row.event_type === 'buy_fill') continue
      fills.push({
        strategyKey: row.strategy_key,
        asset: row.asset,
        conditionId: row.condition_id,
        eventSlug: row.event_slug,
        outcome: row.outcome === 'DOWN' ? 'DOWN' : 'UP',
        exchangeOrderId: row.exchange_order_id,
        exchangeTradeId: row.exchange_trade_id,
        shares: row.shares,
        price: row.price,
        createdAt: row.created_at,
        side: row.event_type === 'buy_fill' || row.event_type === 'buy_fill_confirmed' ? 'BUY' : 'SELL',
      })
    }
  }
  // The same User-WS trade must not be counted twice if an audit retry ever
  // produced duplicate rows.  A missing exchange trade id cannot be safely
  // deduplicated, so it remains visible and causes conservative reconciliation
  // below if it cannot be matched.
  const seenTradeIds = new Set<string>()
  return fills
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
    .filter((fill) => {
      if (!fill.exchangeTradeId) return true
      const key = `${fill.strategyKey}:${fill.conditionId}:${fill.exchangeTradeId}`
      if (seenTradeIds.has(key)) return false
      seenTradeIds.add(key)
      return true
    })
}

function queryReversalFills(
  database: Database.Database,
  positions: readonly Pick<SubmittedOrderRow, 'strategyKey' | 'conditionId'>[],
): ReversalFillRow[] {
  const allowedPositions = new Set(positions.map((position) => positionGroupKey(position.strategyKey, position.conditionId)))
  return queryPositionFills(database, positions.map((position) => position.conditionId))
    .filter((fill) => fill.side === 'SELL' && allowedPositions.has(positionGroupKey(fill.strategyKey, fill.conditionId)))
    .map(({ side: _side, ...fill }) => fill)
}

function positionGroupKey(strategyKey: string, conditionId: string) {
  return `${strategyKey}\u0000${conditionId}`
}

function validShares(value: number | null): value is number {
  return value != null && Number.isFinite(value) && value > 0
}

function filledEntryLots(order: SubmittedOrderRow, fills: readonly PositionFillRow[]): PositionLot[] {
  const hold = holdEntryEvidence(order, fills)
  if (hold) return hold.lots
  const matchingFills = (order.exchangeOrderId == null
    ? []
    : fills.filter((fill) => fill.side === 'BUY' && fill.exchangeOrderId === order.exchangeOrderId))
    .filter((fill): fill is PositionFillRow & { shares: number } => validShares(fill.shares))
  if (matchingFills.length > 0) {
    return matchingFills.map((fill) => ({
      tradeId: order.recordId,
      outcome: order.outcome,
      shares: fill.shares,
      // Older audit rows can lack a BUY fill price.  Preserve the existing
      // threshold assumption for that buy rather than inventing a price.
      costUsd: fill.shares * (fill.price != null && Number.isFinite(fill.price) ? fill.price : order.entryPrice),
      occurredAt: fill.createdAt,
    }))
  }
  return [{
    tradeId: order.recordId,
    outcome: order.outcome,
    shares: tradeShares(order.requestedShares, order.requestedNotionalUsd, order.entryPrice),
    costUsd: order.requestedNotionalUsd,
    occurredAt: order.submittedAt ?? order.claimedAt,
  }]
}

function toResolvedTrades(
  orders: readonly SubmittedOrderRow[],
  resolutions: ReadonlyMap<string, MarketResolution>,
  fills: readonly PositionFillRow[],
): TradeRow[] {
  const trades: TradeRow[] = orders.map((order) => {
    const hold = holdEntryEvidence(order, fills)
    const shares = hold ? hold.shares : tradeShares(order.requestedShares, order.requestedNotionalUsd, order.entryPrice)
    const resolution = resolutions.get(order.eventSlug)
    let winningOutcome: TradeRow['settlement']['winningOutcome'] = null
    if (resolution?.resolved && resolution.winningOutcome) {
      winningOutcome = resolution.winningOutcome
    }
    return {
      ...order,
      shares,
      fillBasis: hold?.basis ?? 'legacy_estimate',
      settlement: {
        resolved: resolution?.resolved ?? false,
        winningOutcome,
        won: null,
        profitUsd: null,
      },
    }
  })

  const tradesByPosition = new Map<string, TradeRow[]>()
  for (const trade of trades) {
    const key = positionGroupKey(trade.strategyKey, trade.conditionId)
    const group = tradesByPosition.get(key) ?? []
    group.push(trade)
    tradesByPosition.set(key, group)
  }
  const fillsByPosition = new Map<string, PositionFillRow[]>()
  for (const fill of fills) {
    const key = positionGroupKey(fill.strategyKey, fill.conditionId)
    const group = fillsByPosition.get(key) ?? []
    group.push(fill)
    fillsByPosition.set(key, group)
  }

  tradesByPosition.forEach((group, key) => {
    const winningOutcome = group[0]?.settlement.winningOutcome ?? null
    if (winningOutcome == null) return
    const positionFills = fillsByPosition.get(key) ?? []
    const lots = group.flatMap((trade) => filledEntryLots(trade, positionFills))
    const sells: PositionSellFill[] = positionFills
      .filter((fill) => fill.side === 'SELL')
      .map((fill) => ({ outcome: fill.outcome, shares: fill.shares ?? 0, price: fill.price, occurredAt: fill.createdAt }))
    const settlements = settlePositionLots(lots, sells, winningOutcome)
    for (const trade of group) {
      const profitUsd = settlements.get(trade.recordId)?.profitUsd ?? null
      trade.settlement.profitUsd = profitUsd
      // This is a realised/settlement PnL classification, not a prediction of
      // whether the entry's original outcome ultimately won the market.
      trade.settlement.won = profitUsd == null ? null : profitUsd >= 0
    }
  })
  return trades
}

function performanceOf(trades: readonly TradeRow[]): PerformanceSummary {
  const resolved: ResolvedTrade[] = trades.map((trade) => ({
    won: trade.settlement.won,
    profitUsd: trade.settlement.profitUsd,
    submittedAt: trade.submittedAt,
  }))
  return summarizePerformance(resolved)
}

function parsePositiveInt(raw: string | null, fallback: number, max: number) {
  const value = raw == null ? NaN : Number(raw)
  if (!Number.isInteger(value) || value < 1) return fallback
  return Math.min(value, max)
}

async function buildStatsSnapshot(database: Database.Database): Promise<StatsSnapshot> {
  const execution = queryExecution(database)
  const orders = querySubmittedOrders(database)
  // The global summary is intentionally based on all submitted entries. The
  // snapshot prevents this historical scan and Gamma resolution fan-out from
  // repeating while the ledger has not changed.
  const slugs = Array.from(new Set(orders.map((order) => order.eventSlug).filter(Boolean)))
  const resolutions = slugs.length ? await fetchMarketResolutions(slugs) : new Map<string, MarketResolution>()
  // Only User-WS-confirmed fills from the same strategy key and condition are
  // used by `toResolvedTrades`; manual and other-strategy positions never
  // enter this accounting path.
  const positionFills = queryPositionFills(database, orders.map((order) => order.conditionId))
  const allTrades = toResolvedTrades(orders, resolutions, positionFills)

  const legsMap = new Map<string, LegStats>()
  for (const key of Array.from(execution.keys())) {
    const meta = strategyMetaFor(key, '')
    legsMap.set(key, {
      strategyKey: key,
      strategyId: meta?.id ?? null,
      name: meta?.name ?? key,
      asset: meta?.asset ?? '—',
      rule: meta?.rule ?? '',
      execution: execution.get(key) ?? emptyExecution(),
      performance: summarizePerformance([]),
    })
  }
  for (const trade of allTrades) {
    if (!legsMap.has(trade.strategyKey)) {
      const meta = strategyMetaFor(trade.strategyKey, trade.asset)
      legsMap.set(trade.strategyKey, {
        strategyKey: trade.strategyKey,
        strategyId: meta?.id ?? null,
        name: meta?.name ?? trade.strategyKey,
        asset: meta?.asset ?? trade.asset,
        rule: meta?.rule ?? '',
        execution: emptyExecution(),
        performance: summarizePerformance([]),
      })
    }
  }
  for (const [key, leg] of Array.from(legsMap.entries())) {
    leg.performance = performanceOf(allTrades.filter((trade) => trade.strategyKey === key))
  }

  const legs = Array.from(legsMap.values()).sort((left, right) => {
    const order: Record<StrategyId, number> = { hourly: 0, eth_15m: 1, btc_15m: 2 }
    const leftOrder = left.strategyId ? order[left.strategyId] : 3
    const rightOrder = right.strategyId ? order[right.strategyId] : 3
    return leftOrder - rightOrder || left.strategyKey.localeCompare(right.strategyKey)
  })
  const strategies = STRATEGY_GROUPS.map((group) => {
    const groupLegs = legs.filter((leg) => leg.strategyId === group.id)
    return {
      ...group,
      execution: groupLegs.reduce((sum, leg) => addExecution(sum, leg.execution), emptyExecution()),
      performance: combinePerformance(groupLegs.map((leg) => leg.performance)),
    }
  })
  const resolvedSlugs = Array.from(resolutions.values()).filter((item) => item.resolved).length
  return {
    databasePath: DB_PATH,
    expiresAtMs: Date.now() + STATS_SNAPSHOT_TTL_MS,
    builtAt: new Date().toISOString(),
    allTrades,
    legs,
    strategies,
    resolution: {
      requestedSlugs: slugs.length,
      resolvedSlugs,
      unresolvedSlugs: slugs.length - resolvedSlugs,
      scopeTradeCount: allTrades.length,
    },
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const page = parsePositiveInt(searchParams.get('page'), 1, 100_000)
  const pageSize = parsePositiveInt(searchParams.get('pageSize'), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)
  const refresh = searchParams.get('refresh') === '1'
  // Read-only handle. It never runs DDL and never mutates the order ledger, so
  // statistics refreshes cannot participate in an order transaction.
  const database = new Database(DB_PATH, { readonly: true, fileMustExist: true, timeout: 1_000 })
  try {
    const now = Date.now()
    const snapshot = !refresh && statsSnapshot?.databasePath === DB_PATH
      && statsSnapshot.expiresAtMs > now
      ? statsSnapshot
      : await buildStatsSnapshot(database)
    statsSnapshot = snapshot

    const totalTrades = snapshot.allTrades.length
    const totalPages = Math.max(1, Math.ceil(totalTrades / pageSize))
    // Clamp rather than returning an empty list for an out-of-range page.
    const currentPage = Math.min(page, totalPages)
    const trades = snapshot.allTrades.slice((currentPage - 1) * pageSize, currentPage * pageSize)
    const reversalFills = queryReversalFills(database, trades)

    return NextResponse.json({
      success: true,
      updatedAt: snapshot.builtAt,
      readOnly: true,
      methodology: {
        // BUYs without a recorded User-WS price keep the legacy threshold
        // assumption. Confirmed reverse SELLs are matched FIFO and no longer
        // redeemed a second time at market settlement.
        profitBasis: 'strategy_position_cashflow',
        // User WS audit lacks final trade status and completeness evidence.
        // Recorded-fill estimates must not claim exchange reconciliation.
        fillsReconciled: false,
        feesIncluded: false,
      },
      pagination: { page: currentPage, pageSize, total: totalTrades, totalPages },
      resolution: snapshot.resolution,
      summary: {
        execution: snapshot.legs.reduce((sum, leg) => addExecution(sum, leg.execution), emptyExecution()),
        performance: combinePerformance(snapshot.legs.map((leg) => leg.performance)),
      },
      strategies: snapshot.strategies,
      legs: snapshot.legs,
      trades,
      reversalFills,
    })
  } catch (error) {
    console.error('[CRYPTO-STRATEGIES][STATS] read-only query failed', error)
    return NextResponse.json({
      success: false,
      error: error instanceof Error ? error.message : '无法读取 Crypto 策略统计',
    }, { status: 503 })
  } finally {
    database.close()
  }
}
