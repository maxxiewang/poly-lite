'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, ChevronDown, Circle, ExternalLink, Info, RefreshCw, ShieldCheck } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'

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

type StatsPayload = {
  success: boolean
  updatedAt?: string
  readOnly?: boolean
  methodology?: { profitBasis: string; fillsReconciled: boolean; maxTradeRows: number; maxResolutionSlugs: number }
  resolution?: { requestedSlugs: number; resolvedSlugs: number; unresolvedSlugs: number; scopeTradeCount: number }
  summary?: { execution: Execution; performance: Performance }
  legs?: Leg[]
  trades?: Trade[]
  error?: string
}

function formatTime(value: string | null) {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function usd(value: number) {
  const sign = value < 0 ? '-' : value > 0 ? '+' : ''
  return sign + new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(Math.abs(value))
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
  if (value > 0) return 'text-teal-700'
  if (value < 0) return 'text-rose-700'
  return 'text-slate-500'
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

function DirectionSignal({ outcome }: { outcome: string }) {
  const up = outcome.toUpperCase() === 'UP'
  const down = outcome.toUpperCase() === 'DOWN'
  const tone = up ? 'text-emerald-700' : down ? 'text-rose-700' : 'text-slate-600'
  return <span title={outcome} aria-label={outcome} className={'inline-flex shrink-0 items-center ' + tone}>{up ? <ArrowUpRight size={16} strokeWidth={2.6} aria-hidden="true" /> : down ? <ArrowDownRight size={16} strokeWidth={2.6} aria-hidden="true" /> : outcome}</span>
}

function SettlementBadge({ trade }: { trade: Trade }) {
  const { settlement } = trade
  if (settlement.won === true) {
    return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-emerald-700"><Circle size={6} fill="currentColor" />胜</span>
  }
  if (settlement.won === false) {
    return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-rose-700"><Circle size={6} fill="currentColor" />负</span>
  }
  return <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-700"><Circle size={6} fill="currentColor" />待结算</span>
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="border-r border-slate-200 px-4 py-3 last:border-r-0">
      <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-slate-500">{label}</div>
      <div className={'mt-0.5 font-mono text-sm tabular-nums ' + (tone ?? 'text-slate-900')}>{value}</div>
    </div>
  )
}

export function CryptoStrategiesStatsClient() {
  const [payload, setPayload] = useState<StatsPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [legsOpen, setLegsOpen] = useState(true)
  const [tradesOpen, setTradesOpen] = useState(true)

  const load = useCallback(async () => {
    try {
      setError(null)
      const response = await fetch('/api/crypto-strategies/stats', { cache: 'no-store' })
      const body = (await response.json()) as StatsPayload
      if (!response.ok || !body.success) throw new Error(body.error || '无法读取 Crypto 策略统计')
      setPayload(body)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取 Crypto 策略统计')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const summary = payload?.summary
  const legs = payload?.legs ?? []
  const trades = payload?.trades ?? []

  return (
    <PCLayout>
      <div className="mx-auto max-w-[1600px] px-5 py-6 lg:px-8">
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-slate-300 pb-5">
          <div className="flex items-baseline gap-4">
            <h1 className="text-lg font-semibold tracking-[-0.025em] text-slate-950">Crypto 统计分析</h1>
            <span className="hidden text-xs text-slate-500 lg:inline">策略胜率 · 利润估算</span>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-500"><ShieldCheck size={13} className="text-teal-700" />只读</span>
            <span className="hidden font-mono tabular-nums text-slate-400 xl:inline">同步 {payload ? formatTime(payload.updatedAt ?? null) : '—'}</span>
            <button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-1.5 border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition-colors hover:border-slate-500 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} />刷新</button>
          </div>
        </header>

        {error ? (
          <div className="mt-4 flex items-center gap-2 border-l-2 border-rose-600 bg-rose-50 px-3 py-2.5 text-sm text-rose-900" title={error}><AlertTriangle size={16} />统计不可用：{error}</div>
        ) : null}

        {summary ? (
          <section className="mt-5 grid grid-cols-2 border border-slate-300 bg-white sm:grid-cols-4" aria-label="统计概览">
            <Metric label="总利润（估算）" value={usd(summary.performance.totalProfitUsd)} tone={profitTone(summary.performance.totalProfitUsd)} />
            <Metric label="总胜率" value={percent(summary.performance.winRate)} />
            <Metric label="已结算" value={`${summary.performance.settled} 笔`} />
            <Metric label="已提交" value={`${summary.execution.submitted} 笔`} />
          </section>
        ) : null}

        <section className="mt-4 flex items-start gap-2 border-l-2 border-teal-600 bg-teal-50/60 px-3 py-2.5 text-xs leading-5 text-teal-900" aria-label="统计口径说明">
          <Info size={15} className="mt-0.5 shrink-0" />
          <p>利润为按策略阈值价成交的估算（假设 FAK 以 <span className="font-mono">max_price</span> 成交）：赢则每份赎回 $1.00，输则本金归零。尚未对账实际成交价/份额与手续费；胜负来自 Polymarket 盘口结算结果（<span className="font-mono">outcomePrices ≥ 0.99</span> 者为胜）。仅统计状态为「已提交」的订单。</p>
        </section>

        <section className="mt-5 border border-slate-300 bg-white" aria-labelledby="legs-title">
          <button type="button" onClick={() => setLegsOpen((open) => !open)} aria-expanded={legsOpen} aria-controls="legs-table" className="flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-slate-50">
            <span className="flex items-center gap-3"><BarChart3 size={15} className="text-teal-700" /><span id="legs-title" className="text-xs font-semibold tracking-[0.14em] text-slate-700">策略统计</span><span className="text-[11px] text-slate-400">按策略腿分组</span></span>
            <span className="flex items-center gap-2 font-mono text-[10px] tracking-[0.12em] text-slate-400">{legs.length} 条策略<ChevronDown size={14} className={`text-slate-500 transition-transform ${legsOpen ? 'rotate-180' : ''}`} /></span>
          </button>
          {legsOpen ? (
            <div id="legs-table" className="overflow-x-auto border-t border-slate-200">
              <table className="min-w-[1100px] w-full text-left">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-[10px] font-semibold tracking-[0.13em] text-slate-500">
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
                <tbody className="divide-y divide-slate-200 text-sm">
                  {legs.map((leg) => (
                    <tr key={leg.strategyKey} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{leg.name}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400">{leg.strategyKey}</div>
                      </td>
                      <td className="px-3 py-3 font-mono text-[11px] text-slate-600">{leg.asset}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">{leg.execution.total}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">{leg.execution.submitted}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">{leg.performance.settled}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-700">{leg.performance.wins}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-rose-700">{leg.performance.losses}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">{percent(leg.performance.winRate)}</td>
                      <td className={`px-3 py-3 text-right font-mono tabular-nums ${profitTone(leg.performance.totalProfitUsd)}`}>{usd(leg.performance.totalProfitUsd)}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">{leg.performance.avgProfitUsd == null ? '—' : usd(leg.performance.avgProfitUsd)}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">{leg.performance.profitPerDayUsd == null ? '—' : usd(leg.performance.profitPerDayUsd)}</td>
                    </tr>
                  ))}
                  {loading && !payload ? <tr><td colSpan={11} className="px-4 py-8 text-center text-sm text-slate-500">正在读取统计数据…</td></tr> : null}
                  {!loading && legs.length === 0 ? <tr><td colSpan={11} className="px-4 py-12 text-center text-sm text-slate-500">暂无已提交订单的统计记录。</td></tr> : null}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        <section className="mt-5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm" aria-labelledby="trades-title">
          <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
            <div className="flex items-center gap-3">
              <BarChart3 size={18} className="text-slate-400" />
              <div>
                <h2 id="trades-title" className="font-semibold text-slate-950">成交明细</h2>
                <p className="mt-1 text-xs text-slate-500">已提交订单，按提交时间排序；结算方向与胜负来自盘口结算。</p>
              </div>
            </div>
            <span className="hidden whitespace-nowrap font-mono text-[11px] text-slate-400 md:inline">最近 {trades.length} 笔</span>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-[1180px] w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="whitespace-nowrap px-5 py-3 font-medium">提交时间</th>
                  <th className="px-5 py-3 font-medium">策略</th>
                  <th className="px-5 py-3 font-medium">市场 / 方向</th>
                  <th className="whitespace-nowrap px-5 py-3 font-medium">金额 / 份额</th>
                  <th className="whitespace-nowrap px-5 py-3 font-medium">入场价</th>
                  <th className="px-5 py-3 font-medium">结算方向</th>
                  <th className="px-5 py-3 font-medium">胜负</th>
                  <th className="whitespace-nowrap px-5 py-3 font-medium text-right">利润（估算）</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {trades.map((trade) => {
                  const windowStart = marketWindowStart(trade.eventSlug)
                  return (
                    <tr key={`${trade.strategyKey}-${trade.conditionId}-${trade.submittedAt ?? trade.claimedAt ?? ''}`} className="text-slate-700 transition-colors hover:bg-teal-50/35">
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-500">{formatTime(trade.submittedAt ?? trade.claimedAt)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5"><div className="font-medium text-slate-800">{legs.find((leg) => leg.strategyKey === trade.strategyKey)?.name ?? trade.strategyKey}</div></td>
                      <td className="max-w-[310px] px-3 py-2.5">
                        <div className="flex items-center justify-between gap-3">
                          <a href={polymarketEventHref(trade.eventSlug)} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-[15px] font-semibold leading-5 text-slate-900 hover:text-teal-800" title={'在 Polymarket 打开 ' + trade.eventSlug}>
                            <span className="truncate">{marketLabel(trade.eventSlug)}{windowStart ? ` ${windowStart}` : ''}</span><ExternalLink size={13} className="shrink-0" aria-hidden="true" />
                          </a>
                          <DirectionSignal outcome={trade.outcome} />
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-700">{trade.requestedShares == null ? `$${trade.requestedNotionalUsd.toFixed(2)}` : `${sharesText(trade.requestedShares)} 份`}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-700">{price(trade.entryPrice)}{trade.retryPrice != null ? <span className="text-slate-400"> → {price(trade.retryPrice)}</span> : null}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">{trade.settlement.winningOutcome ? <DirectionSignal outcome={trade.settlement.winningOutcome} /> : <span className="text-xs text-slate-400">待结算</span>}</td>
                      <td className="whitespace-nowrap px-3 py-2.5"><SettlementBadge trade={trade} /></td>
                      <td className={`whitespace-nowrap px-3 py-2.5 text-right font-mono text-[12px] tabular-nums ${trade.settlement.profitUsd == null ? 'text-slate-400' : profitTone(trade.settlement.profitUsd)}`}>{trade.settlement.profitUsd == null ? '—' : usd(trade.settlement.profitUsd)}</td>
                    </tr>
                  )
                })}
                {!loading && trades.length === 0 ? <tr><td colSpan={8} className="px-4 py-12 text-center text-sm text-slate-500">暂无已提交订单。</td></tr> : null}
              </tbody>
            </table>
          </div>
        </section>

        <footer className="flex justify-end py-3 font-mono text-[10px] tracking-[0.1em] text-slate-400">进入页面与手动刷新时读取 · 成交与手续费尚未对账</footer>
      </div>
    </PCLayout>
  )
}
