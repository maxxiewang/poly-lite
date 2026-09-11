'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, ChevronDown, ChevronLeft, ChevronRight, Circle, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'
import { buildTradeWindows, type TradeRole } from '@/services/crypto-strategies/trade-windows'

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
  exchangeOrderId: string | null
  claimedAt: string | null
  submittedAt: string | null
  shares: number
  settlement: {
    resolved: boolean
    winningOutcome: 'UP' | 'DOWN' | null
    won: boolean | null
    profitUsd: number | null
  }
}

type ReversalEvent = {
  strategyKey: string
  asset: string
  conditionId: string
  eventSlug: string
  outcome: 'UP' | 'DOWN'
  eventType: 'reverse_armed' | 'sell_submitted' | 'sell_fill' | 'sell_terminal' | 'sell_rejected'
  exchangeOrderId: string | null
  exchangeTradeId: string | null
  shares: number | null
  price: number | null
  minPrice: number | null
  error: string | null
  createdAt: string
}

type StatsPayload = {
  success: boolean
  updatedAt?: string
  readOnly?: boolean
  methodology?: { profitBasis: string; fillsReconciled: boolean }
  pagination?: { page: number; pageSize: number; total: number; totalPages: number }
  resolution?: { requestedSlugs: number; resolvedSlugs: number; unresolvedSlugs: number; scopeTradeCount: number }
  summary?: { execution: Execution; performance: Performance }
  legs?: Leg[]
  trades?: Trade[]
  reversalEvents?: ReversalEvent[]
  error?: string
}

function formatTime(value: string | null) {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function usd(value: number) {
  const sign = value < 0 ? '-' : value > 0 ? '+' : ''
  return sign + new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(Math.abs(value))
}

function price(value: number) {
  return (value * 100).toFixed(0) + '¢'
}

function sharesText(value: number) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value)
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

function RoleTag({ role }: { role: TradeRole }) {
  if (role === 'first') return <span className="inline-flex shrink-0 items-center rounded border border-teal-300 bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800 dark:border-teal-700 dark:bg-teal-950/40 dark:text-teal-400">首单</span>
  if (role === 'reverse') return <span className="inline-flex shrink-0 items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-400">反向</span>
  return <span className="text-[10px] text-subtle-foreground">同向</span>
}

function DirectionSignal({ outcome }: { outcome: string }) {
  const up = outcome.toUpperCase() === 'UP'
  const down = outcome.toUpperCase() === 'DOWN'
  const tone = up ? 'text-emerald-700 dark:text-emerald-400' : down ? 'text-rose-700 dark:text-rose-400' : 'text-muted-foreground'
  return <span title={outcome} aria-label={outcome} className={'inline-flex shrink-0 items-center ' + tone}>{up ? <ArrowUpRight size={16} strokeWidth={2.6} aria-hidden="true" /> : down ? <ArrowDownRight size={16} strokeWidth={2.6} aria-hidden="true" /> : outcome}</span>
}

function SettlementBadge({ trade }: { trade: Trade }) {
  const { settlement } = trade
  if (settlement.won === true) {
    return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400"><Circle size={6} fill="currentColor" />胜</span>
  }
  if (settlement.won === false) {
    return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-rose-700 dark:text-rose-400"><Circle size={6} fill="currentColor" />负</span>
  }
  return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-700 dark:text-amber-400"><Circle size={6} fill="currentColor" />待结算</span>
}

function ReversalEventTag({ eventType }: { eventType: ReversalEvent['eventType'] }) {
  const labels: Record<ReversalEvent['eventType'], { label: string; tone: string }> = {
    reverse_armed: { label: '反向平仓触发', tone: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300' },
    sell_submitted: { label: 'SELL 已提交', tone: 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-700 dark:bg-sky-950/40 dark:text-sky-300' },
    sell_fill: { label: 'SELL 已成交', tone: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' },
    sell_terminal: { label: 'SELL 已结束', tone: 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300' },
    sell_rejected: { label: 'SELL 被拒绝', tone: 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-300' },
  }
  const view = labels[eventType]
  return <span className={`inline-flex whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-medium ${view.tone}`}>{view.label}</span>
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="border-r border-border-muted px-4 py-3 last:border-r-0">
      <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{label}</div>
      <div className={'mt-0.5 font-mono text-sm tabular-nums ' + (tone ?? 'text-foreground')}>{value}</div>
    </div>
  )
}

export function CryptoStrategiesStatsClient() {
  const [payload, setPayload] = useState<StatsPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [legsOpen, setLegsOpen] = useState(false)
  const [tradesOpen, setTradesOpen] = useState(true)
  const [openWindows, setOpenWindows] = useState<Set<string>>(() => new Set())

  const load = useCallback(async (targetPage: number = 1) => {
    try {
      setError(null)
      setLoading(true)
      const response = await fetch(`/api/crypto-strategies/stats?page=${targetPage}&pageSize=50`, { cache: 'no-store' })
      const body = (await response.json()) as StatsPayload
      if (!response.ok || !body.success) throw new Error(body.error || '无法读取 Crypto 策略统计')
      setPayload(body)
      setPage(body.pagination?.page ?? targetPage)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取 Crypto 策略统计')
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
  const reversalEvents = payload?.reversalEvents ?? []
  const pagination = payload?.pagination ?? null
  const windows = useMemo(() => buildTradeWindows(trades), [trades])
  const reversalsByEventSlug = useMemo(() => {
    const result = new Map<string, ReversalEvent[]>()
    for (const event of reversalEvents) {
      const events = result.get(event.eventSlug) ?? []
      events.push(event)
      result.set(event.eventSlug, events)
    }
    return result
  }, [reversalEvents])
  const legName = (key: string) => legs.find((leg) => leg.strategyKey === key)?.name ?? key
  const initializedWindowsPageRef = useRef<number | null>(null)
  useEffect(() => {
    if (windows.length === 0 || initializedWindowsPageRef.current === page) return
    initializedWindowsPageRef.current = page
    setOpenWindows(new Set(windows.filter((window) => window.summary.count > 1).map((window) => window.eventSlug)))
  }, [windows, page])

  return (
    <PCLayout>
      <div className="mx-auto max-w-[1600px] px-5 py-6 lg:px-8">
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border pb-5">
          <div className="flex items-baseline gap-4">
            <h1 className="text-lg font-semibold tracking-[-0.025em] text-foreground">Crypto 统计分析</h1>
            <span className="hidden text-xs text-muted-foreground lg:inline">策略胜率 · 利润估算</span>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-muted-foreground"><ShieldCheck size={13} className="text-teal-700 dark:text-teal-400" />只读</span>
            <span className="hidden font-mono tabular-nums text-subtle-foreground xl:inline">同步 {payload ? formatTime(payload.updatedAt ?? null) : '—'}</span>
            <button onClick={() => void load(page)} disabled={loading} className="inline-flex items-center gap-1.5 border border-border bg-surface px-2.5 py-1.5 font-medium text-muted-foreground transition-colors hover:border-slate-500 dark:hover:border-slate-400 hover:bg-surface-muted dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:text-subtle-foreground dark:disabled:text-muted-foreground"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} />刷新</button>
          </div>
        </header>

        {error ? (
          <div className="mt-4 flex items-center gap-2 border-l-2 border-rose-600 dark:border-rose-500 bg-rose-50 dark:bg-rose-950/40 px-3 py-2.5 text-sm text-rose-900 dark:text-rose-300" title={error}><AlertTriangle size={16} />统计不可用：{error}</div>
        ) : null}

        {summary ? (
          <section className="mt-5 grid grid-cols-2 border border-border bg-surface sm:grid-cols-4" aria-label="统计概览">
            <Metric label="总利润（估算）" value={usd(summary.performance.totalProfitUsd)} tone={profitTone(summary.performance.totalProfitUsd)} />
            <Metric label="总胜率" value={percent(summary.performance.winRate)} />
            <Metric label="已结算" value={`${summary.performance.settled} 笔`} />
            <Metric label="已提交" value={`${summary.execution.submitted} 笔`} />
          </section>
        ) : null}

        <section className="mt-5 border border-border bg-surface" aria-labelledby="legs-title">
          <button type="button" onClick={() => setLegsOpen((open) => !open)} aria-expanded={legsOpen} aria-controls="legs-table" className="flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-surface-muted dark:hover:bg-slate-800">
            <span className="flex items-center gap-3"><BarChart3 size={15} className="text-teal-700 dark:text-teal-400" /><span id="legs-title" className="text-xs font-semibold tracking-[0.14em] text-muted-foreground">策略统计</span><span className="text-[11px] text-subtle-foreground">按策略腿分组</span></span>
            <span className="flex items-center gap-2 font-mono text-[10px] tracking-[0.12em] text-subtle-foreground">{legs.length} 条策略<ChevronDown size={14} className={`text-muted-foreground transition-transform ${legsOpen ? 'rotate-180' : ''}`} /></span>
          </button>
          {legsOpen ? (
            <div id="legs-table" className="overflow-x-auto border-t border-border-muted">
              <table className="min-w-[1100px] w-full text-left">
                <thead className="border-b border-border-muted bg-surface-muted/70 text-[10px] font-semibold tracking-[0.13em] text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5">策略</th>
                    <th className="px-3 py-2.5">资产</th>
                    <th className="px-3 py-2.5 text-right">信号</th>
                    <th className="px-3 py-2.5 text-right">已提交</th>
                    <th className="px-3 py-2.5 text-right">已结算</th>
                    <th className="px-3 py-2.5 text-right">胜</th>
                    <th className="px-3 py-2.5 text-right">负</th>
                    <th className="px-3 py-2.5 text-right">胜率</th>
                    <th className="px-3 py-2.5 text-right">总利润</th>
                    <th className="px-3 py-2.5 text-right">平均利润</th>
                    <th className="px-3 py-2.5 text-right">利润/天</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-muted text-sm">
                  {legs.map((leg) => (
                    <tr key={leg.strategyKey} className="hover:bg-surface-muted/80 dark:hover:bg-slate-800/60">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{leg.name}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-subtle-foreground">{leg.strategyKey}</div>
                      </td>
                      <td className="px-3 py-3 font-mono text-[11px] text-muted-foreground">{leg.asset}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-muted-foreground">{leg.execution.total}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-muted-foreground">{leg.execution.submitted}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-muted-foreground">{leg.performance.settled}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{leg.performance.wins}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">{leg.performance.losses}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-muted-foreground">{percent(leg.performance.winRate)}</td>
                      <td className={`px-3 py-3 text-right font-mono tabular-nums ${profitTone(leg.performance.totalProfitUsd)}`}>{usd(leg.performance.totalProfitUsd)}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-muted-foreground">{leg.performance.avgProfitUsd == null ? '—' : usd(leg.performance.avgProfitUsd)}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-muted-foreground">{leg.performance.profitPerDayUsd == null ? '—' : usd(leg.performance.profitPerDayUsd)}</td>
                    </tr>
                  ))}
                  {loading && !payload ? <tr><td colSpan={11} className="px-4 py-8 text-center text-sm text-muted-foreground">正在读取统计数据…</td></tr> : null}
                  {!loading && legs.length === 0 ? <tr><td colSpan={11} className="px-4 py-12 text-center text-sm text-muted-foreground">暂无已提交订单的统计记录。</td></tr> : null}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        <section className="mt-5 overflow-hidden rounded-xl border border-border-muted bg-surface shadow-sm" aria-labelledby="trades-title">
          <div className="flex items-center justify-between gap-4 border-b border-border-muted px-5 py-4">
            <div className="flex items-center gap-3">
              <BarChart3 size={18} className="text-subtle-foreground" />
              <div>
                <h2 id="trades-title" className="font-semibold text-foreground">入场与平仓审计</h2>
                <p className="mt-1 text-xs text-muted-foreground">入场按时间段分组；同市场的反向平仓审计附在下方，不计入当前胜率或利润估算。</p>
              </div>
            </div>
            <span className="hidden whitespace-nowrap font-mono text-[11px] text-subtle-foreground md:inline">{pagination ? `共 ${pagination.total} 笔` : `最近 ${trades.length} 笔`}</span>
          </div>
          {windows.length === 0 ? (
            <div className="px-4 py-12 text-center text-sm text-muted-foreground">{loading && !payload ? '正在读取统计数据…' : '暂无已提交订单。'}</div>
          ) : (
            <div className="divide-y divide-border-muted">
              {windows.map((window) => {
                const open = openWindows.has(window.eventSlug)
                const reversals = reversalsByEventSlug.get(window.eventSlug) ?? []
                return (
                  <div key={window.eventSlug}>
                    <div className="flex items-stretch">
                      <button type="button" onClick={() => toggleWindow(window.eventSlug)} aria-expanded={open} className="flex min-w-0 flex-1 items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-muted dark:hover:bg-slate-800">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="whitespace-nowrap font-mono text-xs font-semibold text-foreground">{window.marketLabel}</span>
                          <span className="whitespace-nowrap font-mono text-[11px] text-muted-foreground">{window.windowLabel}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-3">
                          <span className="font-mono text-[11px] tabular-nums text-subtle-foreground">
                            {window.summary.count} 单{reversals.length ? <span className="text-amber-700 dark:text-amber-400"> · {reversals.length} 平仓</span> : null}
                            <span className={'ml-2 ' + profitTone(window.summary.profitUsd)}>{usd(window.summary.profitUsd)}</span>
                          </span>
                          <ChevronDown size={14} className={'text-muted-foreground transition-transform ' + (open ? 'rotate-180' : '')} />
                        </span>
                      </button>
                      <a href={polymarketEventHref(window.eventSlug)} target="_blank" rel="noreferrer" title="在 Polymarket 打开" className="flex shrink-0 items-center border-l border-border-muted px-3 text-muted-foreground transition-colors hover:text-teal-800 dark:text-teal-400 dark:hover:text-teal-400"><ExternalLink size={13} aria-hidden="true" /></a>
                    </div>
                    {open ? (
                      <div className="overflow-x-auto border-t border-border-muted">
                        <table className="min-w-[1000px] w-full text-left text-sm">
                          <thead className="border-b border-border-muted bg-surface-muted/50 text-xs text-muted-foreground">
                            <tr>
                              <th className="whitespace-nowrap px-4 py-2 font-medium">顺序</th>
                              <th className="whitespace-nowrap px-3 py-2 font-medium">时间</th>
                              <th className="whitespace-nowrap px-3 py-2 font-medium">监控点</th>
                              <th className="px-3 py-2 font-medium">方向</th>
                              <th className="whitespace-nowrap px-3 py-2 font-medium">金额 / 份额</th>
                              <th className="whitespace-nowrap px-3 py-2 font-medium">入场价</th>
                              <th className="px-3 py-2 font-medium">结算方向</th>
                              <th className="px-3 py-2 font-medium">胜负</th>
                              <th className="whitespace-nowrap px-3 py-2 text-right font-medium">利润（估算）</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border-muted">
                            {window.trades.map((trade) => (
                              <tr key={`${trade.strategyKey}-${trade.conditionId}-${trade.submittedAt ?? trade.claimedAt ?? ''}`} className="text-muted-foreground transition-colors hover:bg-teal-50/35 dark:hover:bg-teal-950/30">
                                <td className="whitespace-nowrap px-4 py-2.5"><RoleTag role={trade.role} /></td>
                                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground">{formatTime(trade.submittedAt ?? trade.claimedAt)}</td>
                                <td className="whitespace-nowrap px-3 py-2.5"><div className="font-mono text-[11px] text-muted-foreground">{trade.checkpointMinute != null ? trade.checkpointMinute + 'm' : '—'}</div><div className="mt-0.5 text-[10px] text-subtle-foreground">{legName(trade.strategyKey)}</div></td>
                                <td className="whitespace-nowrap px-3 py-2.5"><span className="inline-flex items-center gap-1.5"><DirectionSignal outcome={trade.outcome} /><span className="font-mono text-[11px]">{trade.outcome}</span></span></td>
                                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground">{trade.requestedShares == null ? trade.requestedNotionalUsd.toFixed(2) : `${sharesText(trade.requestedShares)} 份`}</td>
                                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground">{price(trade.entryPrice)}{trade.retryPrice != null ? <span className="text-subtle-foreground"> → {price(trade.retryPrice)}</span> : null}</td>
                                <td className="whitespace-nowrap px-3 py-2.5">{trade.settlement.winningOutcome ? <DirectionSignal outcome={trade.settlement.winningOutcome} /> : <span className="text-xs text-subtle-foreground">待结算</span>}</td>
                                <td className="whitespace-nowrap px-3 py-2.5"><SettlementBadge trade={trade} /></td>
                                <td className={`whitespace-nowrap px-3 py-2.5 text-right font-mono text-[12px] tabular-nums ${trade.settlement.profitUsd == null ? 'text-subtle-foreground' : profitTone(trade.settlement.profitUsd)}`}>{trade.settlement.profitUsd == null ? '—' : usd(trade.settlement.profitUsd)}</td>
                              </tr>
                            ))}
                            {reversals.map((event, index) => (
                              <tr key={`${event.eventType}-${event.exchangeTradeId ?? event.exchangeOrderId ?? 'event'}-${event.createdAt}-${index}`} className="bg-amber-50/40 text-muted-foreground dark:bg-amber-950/10">
                                <td className="whitespace-nowrap px-4 py-2.5"><ReversalEventTag eventType={event.eventType} /></td>
                                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground">{formatTime(event.createdAt)}</td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-muted-foreground">反向平仓审计</td>
                                <td className="whitespace-nowrap px-3 py-2.5"><span className="inline-flex items-center gap-1.5"><DirectionSignal outcome={event.outcome} /><span className="font-mono text-[11px]">SELL {event.outcome}</span></span></td>
                                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground">{event.shares == null ? '—' : `${sharesText(event.shares)} 份`}</td>
                                <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground"><div>{event.price != null ? `成交 ${price(event.price)}` : event.minPrice != null ? `下限 ${price(event.minPrice)}` : '—'}</div>{event.error ? <div className="mt-0.5 max-w-[220px] truncate font-sans text-[10px] text-rose-700 dark:text-rose-400" title={event.error}>{event.error}</div> : null}</td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-xs text-subtle-foreground">不适用</td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-xs text-subtle-foreground">不适用</td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-[11px] text-subtle-foreground">不计入估算</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}
          {pagination && pagination.total > 0 ? (
            <div className="flex items-center justify-between gap-4 border-t border-border-muted px-5 py-3">
              <span className="font-mono text-[11px] tabular-nums text-subtle-foreground">第 {pagination.page} / {pagination.totalPages} 页 · 每页 {pagination.pageSize} 笔 · 共 {pagination.total} 笔</span>
              <div className="flex items-center gap-2 text-xs">
                <button type="button" onClick={() => void load(page - 1)} disabled={loading || page <= 1} className="inline-flex items-center gap-1 border border-border bg-surface px-2.5 py-1.5 font-medium text-muted-foreground transition-colors hover:border-slate-500 dark:hover:border-slate-400 hover:bg-surface-muted dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:text-subtle-foreground dark:disabled:text-muted-foreground"><ChevronLeft size={13} />上一页</button>
                <button type="button" onClick={() => void load(page + 1)} disabled={loading || page >= pagination.totalPages} className="inline-flex items-center gap-1 border border-border bg-surface px-2.5 py-1.5 font-medium text-muted-foreground transition-colors hover:border-slate-500 dark:hover:border-slate-400 hover:bg-surface-muted dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:text-subtle-foreground dark:disabled:text-muted-foreground">下一页<ChevronRight size={13} /></button>
              </div>
            </div>
          ) : null}
        </section>

        <footer className="flex justify-end py-3 font-mono text-[10px] tracking-[0.1em] text-subtle-foreground">进入页面与手动刷新时读取 · 成交与手续费尚未对账</footer>
      </div>
    </PCLayout>
  )
}
