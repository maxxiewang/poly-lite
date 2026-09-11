'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, ChevronDown, Circle, ExternalLink, Info, RefreshCw, ShieldCheck } from 'lucide-react'

import { ThemeToggle } from '@/components/theme/ThemeToggle'

type StrategyId = 'hourly' | 'eth_15m' | 'btc_15m'

type Execution = {
  total: number
  submitted: number
  claimed: number
  rejected: number
  uncertain: number
}

type Performance = {
  settled: number
  wins: number
  losses: number
  winRate: number | null
  totalProfitUsd: number
  avgProfitUsd: number | null
  profitPerDayUsd: number | null
  unresolved: number
}

type Leg = {
  strategyKey: string
  strategyId: StrategyId | null
  name: string
  asset: string
  rule: string
  execution: Execution
  performance: Performance
}

type Trade = {
  strategyKey: string
  strategyId: StrategyId | null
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
  submittedAt: string | null
  claimedAt: string | null
  shares: number
  settlement: {
    resolved: boolean
    winningOutcome: 'UP' | 'DOWN' | null
    won: boolean | null
    profitUsd: number | null
  }
}

type StatsPayload = {
  success: boolean
  updatedAt?: string
  summary?: { execution: Execution; performance: Performance }
  legs?: Leg[]
  trades?: Trade[]
  error?: string
}

function formatTime(value: string | null) {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function usd(value: number) {
  const sign = value < 0 ? '-' : value > 0 ? '+' : ''
  return sign + new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(Math.abs(value))
}

function price(value: number) {
  return (value * 100).toFixed(0) + '¢'
}

function percent(value: number | null) {
  if (value == null) return '—'
  return (value * 100).toFixed(1) + '%'
}

function profitTone(value: number) {
  if (value > 0) return 'text-teal-700 dark:text-teal-400'
  if (value < 0) return 'text-rose-700 dark:text-rose-400'
  return 'text-muted-foreground'
}

function polymarketEventHref(eventSlug: string) {
  return 'https://polymarket.com/event/' + eventSlug
}

function marketLabel(eventSlug: string) {
  const match = /^(btc|eth)-updown-(\d+)m-(\d{10})$/i.exec(eventSlug)
  if (!match) return eventSlug
  return match[1].toUpperCase() + ' ' + match[2] + 'min'
}

function marketWindowStart(eventSlug: string) {
  const match = /-(\d{10})$/.exec(eventSlug)
  if (!match) return null
  const timestamp = Number(match[1])
  if (!Number.isSafeInteger(timestamp)) return null
  return new Date(timestamp * 1_000).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

type TradeRole = 'first' | 'reverse' | 'same'

type WindowTrade = Trade & { role: TradeRole }

type TradeWindowGroup = {
  eventSlug: string
  asset: string
  marketLabel: string
  windowLabel: string
  trades: WindowTrade[]
  summary: { count: number; wins: number; losses: number; profitUsd: number }
}

type TradeAssetGroup = {
  asset: string
  totalTrades: number
  windows: TradeWindowGroup[]
}

function windowTimestampSeconds(eventSlug: string) {
  const match = /-(\d{10})$/.exec(eventSlug)
  if (!match) return 0
  const seconds = Number(match[1])
  return Number.isSafeInteger(seconds) ? seconds : 0
}

function buildTradeAssetGroups(trades: readonly Trade[]): TradeAssetGroup[] {
  const byAsset = new Map<string, Map<string, Trade[]>>()
  for (const trade of trades) {
    let windows = byAsset.get(trade.asset)
    if (!windows) { windows = new Map(); byAsset.set(trade.asset, windows) }
    const list = windows.get(trade.eventSlug) ?? []
    list.push(trade)
    windows.set(trade.eventSlug, list)
  }
  const assetOrder = ['BTC', 'ETH']
  const assets = Array.from(byAsset.keys()).sort((left, right) => {
    const li = assetOrder.indexOf(left)
    const ri = assetOrder.indexOf(right)
    if (li >= 0 && ri >= 0) return li - ri
    if (li >= 0) return -1
    if (ri >= 0) return 1
    return left.localeCompare(right)
  })
  return assets.map((asset) => {
    const windowsMap = byAsset.get(asset)!
    const windows: TradeWindowGroup[] = Array.from(windowsMap.entries()).map(([eventSlug, raw]) => {
      const sorted = [...raw].sort((left, right) => (
        Date.parse(left.submittedAt ?? left.claimedAt ?? '') - Date.parse(right.submittedAt ?? right.claimedAt ?? '')))
      const trades: WindowTrade[] = sorted.map((trade, index) => ({
        ...trade,
        role: index === 0 ? 'first' : (trade.outcome !== sorted[index - 1]!.outcome ? 'reverse' : 'same'),
      }))
      return {
        eventSlug,
        asset,
        marketLabel: marketLabel(eventSlug),
        windowLabel: marketWindowStart(eventSlug) ?? eventSlug,
        trades,
        summary: {
          count: sorted.length,
          wins: sorted.filter((trade) => trade.settlement.won === true).length,
          losses: sorted.filter((trade) => trade.settlement.won === false).length,
          profitUsd: sorted.reduce((sum, trade) => sum + (trade.settlement.profitUsd ?? 0), 0),
        },
      }
    })
    windows.sort((left, right) => windowTimestampSeconds(right.eventSlug) - windowTimestampSeconds(left.eventSlug))
    return { asset, totalTrades: windows.reduce((sum, window) => sum + window.trades.length, 0), windows }
  })
}

function RoleTag({ role }: { role: TradeRole }) {
  if (role === 'first') return <span className="inline-flex shrink-0 items-center rounded border border-teal-300 bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800 dark:border-teal-700 dark:bg-teal-950/40 dark:text-teal-400">首单</span>
  if (role === 'reverse') return <span className="inline-flex shrink-0 items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-400">反向</span>
  return <span className="text-[10px] text-subtle-foreground">同向</span>
}

function DirectionSignal({ outcome }: { outcome: string }) {
  const up = outcome.toUpperCase() === 'UP'
  const down = outcome.toUpperCase() === 'DOWN'
  const tone = up ? 'text-emerald-700 dark:text-emerald-400' : down ? 'text-rose-700 dark:text-rose-400' : 'text-muted-foreground'
  return <span className={'inline-flex shrink-0 items-center ' + tone}>{up ? <ArrowUpRight size={16} strokeWidth={2.6} aria-hidden="true" /> : down ? <ArrowDownRight size={16} strokeWidth={2.6} aria-hidden="true" /> : outcome}</span>
}

function SettlementBadge({ trade }: { trade: Trade }) {
  if (trade.settlement.won === true) return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400"><Circle size={6} fill="currentColor" />胜</span>
  if (trade.settlement.won === false) return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-rose-700 dark:text-rose-400"><Circle size={6} fill="currentColor" />负</span>
  return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-700 dark:text-amber-400"><Circle size={6} fill="currentColor" />待结算</span>
}

function StatCard({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="border border-border bg-surface px-3 py-2.5">
      <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{label}</div>
      <div className={'mt-0.5 font-mono text-base tabular-nums ' + (tone ?? 'text-foreground')}>{value}</div>
    </div>
  )
}

function LegCard({ leg }: { leg: Leg }) {
  return (
    <div className="px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-foreground">{leg.name}</div>
          <div className="mt-0.5 truncate font-mono text-[10px] text-subtle-foreground">{leg.asset} · {leg.rule || leg.strategyKey}</div>
        </div>
        <div className={'whitespace-nowrap font-mono text-sm tabular-nums ' + profitTone(leg.performance.totalProfitUsd)}>{usd(leg.performance.totalProfitUsd)}</div>
      </div>
      <div className="mt-3 grid grid-cols-4 divide-x divide-border-muted border-y border-border-muted py-2 text-center">
        <div><div className="font-mono text-sm tabular-nums text-muted-foreground">{leg.execution.submitted}</div><div className="mt-0.5 text-[9px] text-subtle-foreground">提交</div></div>
        <div><div className="font-mono text-sm tabular-nums text-muted-foreground">{leg.performance.settled}</div><div className="mt-0.5 text-[9px] text-subtle-foreground">结算</div></div>
        <div><div className="font-mono text-sm tabular-nums text-muted-foreground">{percent(leg.performance.winRate)}</div><div className="mt-0.5 text-[9px] text-subtle-foreground">胜率</div></div>
        <div><div className="font-mono text-sm tabular-nums text-muted-foreground">{leg.performance.wins}<span className="text-subtle-foreground">/</span>{leg.performance.losses}</div><div className="mt-0.5 text-[9px] text-subtle-foreground">胜/负</div></div>
      </div>
    </div>
  )
}

function TradeCard({ trade, legName }: { trade: Trade; legName: string }) {
  const windowStart = marketWindowStart(trade.eventSlug)
  const profit = trade.settlement.profitUsd
  return (
    <article className="px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <a href={polymarketEventHref(trade.eventSlug)} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 text-sm font-semibold text-foreground active:text-teal-800 dark:text-teal-400 dark:active:text-teal-400" title={'在 Polymarket 打开 ' + trade.eventSlug}>
          <span className="truncate">{marketLabel(trade.eventSlug)}</span>
          <ExternalLink size={13} className="shrink-0" aria-hidden="true" />
        </a>
        <DirectionSignal outcome={trade.outcome} />
      </div>
      <div className="mt-1 truncate text-[11px] text-muted-foreground">{legName} · {formatTime(trade.submittedAt ?? trade.claimedAt)}{windowStart ? <span className="font-mono tabular-nums text-subtle-foreground"> · 北京时间 {windowStart}</span> : null}</div>
      <div className="mt-2 grid grid-cols-[1.1fr_1fr_auto] items-center gap-2 font-mono text-[10px] tabular-nums text-muted-foreground">
        <span>{trade.requestedShares == null ? '$' + trade.requestedNotionalUsd.toFixed(2) : trade.requestedShares + ' 份'}</span>
        <span>入场 {price(trade.entryPrice)}{trade.retryPrice != null ? ` → ${price(trade.retryPrice)}` : ''}</span>
        <span className="flex items-center gap-2"><span className="flex items-center gap-1">{trade.settlement.winningOutcome ? <DirectionSignal outcome={trade.settlement.winningOutcome} /> : <span className="text-[10px] text-subtle-foreground">待结算</span>}</span><SettlementBadge trade={trade} /></span>
      </div>
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[10px] text-subtle-foreground">利润估算</span>
        <span className={'font-mono text-sm tabular-nums ' + (profit == null ? 'text-subtle-foreground' : profitTone(profit))}>{profit == null ? '—' : usd(profit)}</span>
      </div>
    </article>
  )
}

export default function MobileCryptoStrategiesStatsPage() {
  const [payload, setPayload] = useState<StatsPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [legsOpen, setLegsOpen] = useState(false)
  const [openWindows, setOpenWindows] = useState<Set<string>>(() => new Set())

  const load = useCallback(async () => {
    try {
      setError(null)
      const response = await fetch('/api/crypto-strategies/stats', { cache: 'no-store' })
      const body = (await response.json()) as StatsPayload
      if (!response.ok || !body.success) throw new Error(body.error || '无法读取 Crypto 策略统计')
      setPayload(body)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '无法读取 Crypto 策略统计')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const toggleWindow = useCallback((eventSlug: string) => {
    setOpenWindows((current) => {
      const next = new Set(current)
      if (next.has(eventSlug)) next.delete(eventSlug)
      else next.add(eventSlug)
      return next
    })
  }, [])

  const summary = payload?.summary
  const legs = payload?.legs ?? []
  const trades = payload?.trades ?? []
  const legName = (key: string) => legs.find((leg) => leg.strategyKey === key)?.name ?? key
  const assetGroups = buildTradeAssetGroups(trades)

  return (
    <div className="min-h-full bg-background px-3 pb-5 pt-4">
      <header className="flex items-center justify-between border-b border-border pb-3">
        <div>
          <h1 className="text-base font-semibold tracking-[-0.025em] text-foreground">Crypto 统计分析</h1>
          <p className="mt-0.5 text-[11px] text-muted-foreground">策略胜率 · 利润估算</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground"><ShieldCheck size={12} className="text-teal-700 dark:text-teal-400" />只读</span>
          <ThemeToggle />
          <button type="button" onClick={() => void load()} disabled={loading} aria-label="刷新统计" className="inline-flex h-8 w-8 items-center justify-center border border-border bg-surface text-muted-foreground active:bg-slate-100 dark:active:bg-slate-800 disabled:text-subtle-foreground dark:disabled:text-muted-foreground"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /></button>
        </div>
      </header>

      {error ? <div className="mt-3 flex gap-2 border-l-2 border-rose-600 dark:border-rose-500 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-2 text-xs leading-5 text-rose-900 dark:text-rose-300" title={error}><AlertTriangle size={15} className="mt-0.5 shrink-0" />统计不可用：{error}</div> : null}

      {summary ? (
        <section className="mt-3 grid grid-cols-2 gap-2" aria-label="统计概览">
          <StatCard label="总利润（估算）" value={usd(summary.performance.totalProfitUsd)} tone={profitTone(summary.performance.totalProfitUsd)} />
          <StatCard label="总胜率" value={percent(summary.performance.winRate)} />
          <StatCard label="已结算" value={`${summary.performance.settled} 笔`} />
          <StatCard label="已提交" value={`${summary.execution.submitted} 笔`} />
        </section>
      ) : null}

      <section className="mt-3 flex items-start gap-2 border-l-2 border-teal-600 dark:border-teal-500 bg-teal-50/60 dark:bg-teal-950/40 px-2.5 py-2 text-[11px] leading-5 text-teal-900 dark:text-teal-300" aria-label="统计口径说明">
        <Info size={14} className="mt-0.5 shrink-0" />
        <p>利润为按阈值价成交的估算，未对账实际成交价与手续费；胜负来自盘口结算（<span className="font-mono">outcomePrices ≥ 0.99</span> 者为胜）。</p>
      </section>

      <section className="mt-3 border border-border bg-surface" aria-labelledby="mobile-legs-title">
        <button type="button" onClick={() => setLegsOpen((open) => !open)} aria-expanded={legsOpen} aria-controls="mobile-legs-list" className="flex w-full items-center justify-between px-3 py-2.5 text-left active:bg-surface-muted dark:active:bg-slate-800">
          <span className="flex items-center gap-2"><BarChart3 size={14} className="text-teal-700 dark:text-teal-400" /><span id="mobile-legs-title" className="text-xs font-semibold tracking-[0.12em] text-muted-foreground">策略统计</span><span className="text-[10px] text-subtle-foreground">按策略腿分组</span></span>
          <span className="flex items-center gap-1.5 font-mono text-[10px] text-subtle-foreground">{legs.length} 条策略<ChevronDown size={14} className={`text-muted-foreground transition-transform ${legsOpen ? 'rotate-180' : ''}`} /></span>
        </button>
        {legsOpen ? (
          <div id="mobile-legs-list" className="divide-y divide-border-muted border-t border-border-muted">
            {legs.map((leg) => <LegCard key={leg.strategyKey} leg={leg} />)}
            {!loading && legs.length === 0 ? <div className="px-3 py-10 text-center text-sm text-muted-foreground">暂无已提交订单的统计记录。</div> : null}
          </div>
        ) : null}
      </section>

      <section className="mt-3 border border-border bg-surface" aria-labelledby="mobile-trades-title">
        <div className="flex items-center justify-between border-b border-border-muted px-3 py-3">
          <div className="flex items-center gap-2"><BarChart3 size={14} className="text-teal-700 dark:text-teal-400" /><div><h2 id="mobile-trades-title" className="text-xs font-semibold tracking-[0.12em] text-muted-foreground">成交明细</h2><p className="mt-0.5 text-[10px] text-muted-foreground">按资产与时间段分组 · 组内时间正序</p></div></div>
          <span className="font-mono text-[10px] text-subtle-foreground">最近 {trades.length} 笔</span>
        </div>
        {assetGroups.length === 0 ? (
          <div className="px-3 py-10 text-center text-sm text-muted-foreground">{loading && !payload ? '正在读取统计数据…' : '暂无已提交订单。'}</div>
        ) : (
          <div className="divide-y divide-border-muted">
            {assetGroups.map((group) => (
              <div key={group.asset}>
                <div className="flex items-center gap-2 bg-surface-muted/60 px-3 py-2">
                  <span className="font-mono text-xs font-semibold tracking-widest text-foreground">{group.asset}</span>
                  <span className="text-[10px] text-muted-foreground">{group.windows.length} 时段 · {group.totalTrades} 单</span>
                </div>
                <div className="divide-y divide-border-muted">
                  {group.windows.map((window) => {
                    const open = openWindows.has(window.eventSlug)
                    return (
                      <div key={window.eventSlug}>
                        <button type="button" onClick={() => toggleWindow(window.eventSlug)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left active:bg-surface-muted dark:active:bg-slate-800">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="whitespace-nowrap font-mono text-xs font-semibold text-foreground">{window.marketLabel}</span>
                            <span className="whitespace-nowrap font-mono text-[10px] text-muted-foreground">{window.windowLabel}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            <span className="font-mono text-[10px] tabular-nums text-subtle-foreground">
                              {window.summary.count}单 <span className="text-emerald-700 dark:text-emerald-400">{window.summary.wins}胜</span> <span className="text-rose-700 dark:text-rose-400">{window.summary.losses}负</span> <span className={profitTone(window.summary.profitUsd)}>{usd(window.summary.profitUsd)}</span>
                            </span>
                            <ChevronDown size={14} className={'text-muted-foreground transition-transform ' + (open ? 'rotate-180' : '')} />
                          </span>
                        </button>
                        {open ? (
                          <div className="divide-y divide-border-muted border-t border-border-muted">
                            {window.trades.map((trade) => (
                              <div key={`${trade.strategyKey}-${trade.conditionId}-${trade.submittedAt ?? trade.claimedAt ?? ''}`}>
                                <div className="flex items-center gap-1.5 px-3 pt-2.5">
                                  <RoleTag role={trade.role} />
                                  {trade.checkpointMinute != null ? <span className="font-mono text-[10px] text-muted-foreground">{trade.checkpointMinute}m</span> : null}
                                </div>
                                <TradeCard trade={trade} legName={legName(trade.strategyKey)} />
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {payload ? <p className="mt-3 text-center font-mono text-[10px] text-subtle-foreground">最后读取：{formatTime(payload.updatedAt ?? null)} · 仅手动刷新</p> : null}
    </div>
  )
}
