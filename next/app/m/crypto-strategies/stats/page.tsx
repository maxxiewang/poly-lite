'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, ChevronDown, ChevronLeft, ChevronRight, Circle, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react'

import { ThemeToggle } from '@/components/theme/ThemeToggle'
import { buildTradeWindows, marketLabel, marketWindowStart, type TradeRole } from '@/services/crypto-strategies/trade-windows'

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
  pagination?: { page: number; pageSize: number; total: number; totalPages: number }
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
  return <span className={'inline-flex shrink-0 items-center ' + tone}>{up ? <ArrowUpRight size={16} strokeWidth={2.6} aria-hidden="true" /> : down ? <ArrowDownRight size={16} strokeWidth={2.6} aria-hidden="true" /> : outcome}</span>
}

function SettlementBadge({ trade }: { trade: Trade }) {
  if (trade.settlement.won === true) return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400"><Circle size={6} fill="currentColor" />胜</span>
  if (trade.settlement.won === false) return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-rose-700 dark:text-rose-400"><Circle size={6} fill="currentColor" />负</span>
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
  return <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-medium ${view.tone}`}>{view.label}</span>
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
        <span>{trade.requestedShares == null ? trade.requestedNotionalUsd.toFixed(2) : trade.requestedShares + ' 份'}</span>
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

function ReversalEventCard({ event }: { event: ReversalEvent }) {
  return (
    <article className="bg-amber-50/40 px-3 py-3 dark:bg-amber-950/10">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><ReversalEventTag eventType={event.eventType} /><div className="mt-1 font-mono text-[10px] tabular-nums text-subtle-foreground">{formatTime(event.createdAt)}</div></div>
        <span className="inline-flex shrink-0 items-center gap-1"><DirectionSignal outcome={event.outcome} /><span className="font-mono text-[10px] text-muted-foreground">SELL {event.outcome}</span></span>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-[10px] tabular-nums text-muted-foreground">
        <span>{event.shares == null ? '份额 —' : `${sharesText(event.shares)} 份`}</span>
        <span className="text-right">{event.price != null ? `成交 ${price(event.price)}` : event.minPrice != null ? `下限 ${price(event.minPrice)}` : '价格 —'}</span>
      </div>
      {event.error ? <p className="mt-2 break-words text-[10px] leading-4 text-rose-700 dark:text-rose-400">{event.error}</p> : null}
      <p className="mt-2 text-[10px] text-subtle-foreground">反向平仓审计，不计入当前胜率或利润估算</p>
    </article>
  )
}

export default function MobileCryptoStrategiesStatsPage() {
  const [payload, setPayload] = useState<StatsPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [legsOpen, setLegsOpen] = useState(false)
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
  const reversalEvents = payload?.reversalEvents ?? []
  const pagination = payload?.pagination ?? null
  const legName = (key: string) => legs.find((leg) => leg.strategyKey === key)?.name ?? key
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
  const initializedWindowsPageRef = useRef<number | null>(null)
  useEffect(() => {
    if (windows.length === 0 || initializedWindowsPageRef.current === page) return
    initializedWindowsPageRef.current = page
    setOpenWindows(new Set(windows.filter((window) => window.summary.count > 1).map((window) => window.eventSlug)))
  }, [windows, page])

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
          <button type="button" onClick={() => void load(page)} disabled={loading} aria-label="刷新统计" className="inline-flex h-8 w-8 items-center justify-center border border-border bg-surface text-muted-foreground active:bg-slate-100 dark:active:bg-slate-800 disabled:text-subtle-foreground dark:disabled:text-muted-foreground"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /></button>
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
          <div className="flex items-center gap-2"><BarChart3 size={14} className="text-teal-700 dark:text-teal-400" /><div><h2 id="mobile-trades-title" className="text-xs font-semibold tracking-[0.12em] text-muted-foreground">入场与平仓审计</h2><p className="mt-0.5 text-[10px] text-muted-foreground">平仓不计入当前胜率或利润估算</p></div></div>
          <span className="font-mono text-[10px] text-subtle-foreground">{pagination ? `共 ${pagination.total} 笔` : `最近 ${trades.length} 笔`}</span>
        </div>
        {windows.length === 0 ? (
          <div className="px-3 py-10 text-center text-sm text-muted-foreground">{loading && !payload ? '正在读取统计数据…' : '暂无已提交订单。'}</div>
        ) : (
          <div className="divide-y divide-border-muted">
            {windows.map((window) => {
              const open = openWindows.has(window.eventSlug)
              const reversals = reversalsByEventSlug.get(window.eventSlug) ?? []
              return (
                <div key={window.eventSlug}>
                  <button type="button" onClick={() => toggleWindow(window.eventSlug)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left active:bg-surface-muted dark:active:bg-slate-800">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="whitespace-nowrap font-mono text-xs font-semibold text-foreground">{window.marketLabel}</span>
                      <span className="whitespace-nowrap font-mono text-[10px] text-muted-foreground">{window.windowLabel}</span>
                    </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span className="font-mono text-[10px] tabular-nums text-subtle-foreground">
                        {window.summary.count}单{reversals.length ? <span className="text-amber-700 dark:text-amber-400"> · {reversals.length} 平仓</span> : null} <span className={profitTone(window.summary.profitUsd)}>{usd(window.summary.profitUsd)}</span>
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
                      {reversals.length ? <div className="border-t border-dashed border-amber-300/70 px-3 py-2 text-[10px] font-medium tracking-[0.08em] text-amber-800 dark:border-amber-800 dark:text-amber-300">反向平仓审计</div> : null}
                      {reversals.map((event, index) => <ReversalEventCard key={`${event.eventType}-${event.exchangeTradeId ?? event.exchangeOrderId ?? 'event'}-${event.createdAt}-${index}`} event={event} />)}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
        {pagination && pagination.total > 0 ? (
          <div className="flex items-center justify-between gap-2 border-t border-border-muted px-3 py-2.5">
            <span className="font-mono text-[10px] tabular-nums text-subtle-foreground">第 {pagination.page} / {pagination.totalPages} 页 · 共 {pagination.total} 笔</span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => void load(page - 1)} disabled={loading || page <= 1} aria-label="上一页" className="inline-flex h-8 w-8 items-center justify-center border border-border bg-surface text-muted-foreground active:bg-slate-100 dark:active:bg-slate-800 disabled:text-subtle-foreground dark:disabled:text-muted-foreground"><ChevronLeft size={15} /></button>
              <button type="button" onClick={() => void load(page + 1)} disabled={loading || page >= pagination.totalPages} aria-label="下一页" className="inline-flex h-8 w-8 items-center justify-center border border-border bg-surface text-muted-foreground active:bg-slate-100 dark:active:bg-slate-800 disabled:text-subtle-foreground dark:disabled:text-muted-foreground"><ChevronRight size={15} /></button>
            </div>
          </div>
        ) : null}
      </section>

      {payload ? <p className="mt-3 text-center font-mono text-[10px] text-subtle-foreground">最后读取：{formatTime(payload.updatedAt ?? null)} · 仅手动刷新</p> : null}
    </div>
  )
}
