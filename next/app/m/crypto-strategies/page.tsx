'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, ChevronDown, ChevronRight, Circle, Database, ExternalLink, RefreshCw, ShieldCheck, X } from 'lucide-react'

import { CurrentPositionsPanel } from '@/components/polymarket/CurrentPositionsPanel'
import { StrategyControlPanel } from '@/components/polymarket/StrategyControlPanel'
import { ThemeToggle } from '@/components/theme/ThemeToggle'

type Strategy = {
  id: 'hourly' | 'eth_15m' | 'btc_15m'
  name: string
  asset: string
  rule: string
  summary: { total: number; claimed: number; submitted: number; rejected: number }
  log: { available: boolean; lastModifiedAt: string | null; ageSeconds: number | null }
}

type Order = {
  auditKey: string
  strategyId: Strategy['id']
  strategyKey: string | null
  strategyName: string
  strategyRule: string
  asset: string
  conditionId: string
  eventSlug: string
  outcome: string
  status: 'claimed' | 'submitted' | 'rejected' | 'suppressed_duplicate' | 'suppressed_opposite' | 'uncertain'
  requestedShares: number | null
  requestedNotionalUsd: number
  executionMaxPrice: number | null
  maxPrice: number
  retryPrice: number | null
  exchangeOrderId: string | null
  error: string | null
  claimedAt: string
  submittedAt: string | null
  updatedAt: string
  monitorKey: string | null
  checkpointMinute: number | null
}

type Dashboard = { success: boolean; updatedAt: string; strategies: Strategy[]; orders: Order[]; error?: string }

const strategyLabels: Record<Strategy['id'], string> = {
  hourly: '每小时阈值策略',
  eth_15m: 'ETH 15 分钟叠加策略',
  btc_15m: 'BTC 15 分钟叠加策略',
}

const statusTone = {
  submitted: 'text-emerald-700 dark:text-emerald-400',
  claimed: 'text-amber-700 dark:text-amber-400',
  rejected: 'text-rose-700 dark:text-rose-400',
  uncertain: 'text-orange-700 dark:text-orange-400',
  suppressed_duplicate: 'text-muted-foreground',
  suppressed_opposite: 'text-muted-foreground',
}

function formatTime(value: string | null) {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function formatAge(seconds: number | null) {
  if (seconds == null) return '日志不可用'
  if (seconds < 60) return `${seconds} 秒前`
  if (seconds < 3_600) return `${Math.floor(seconds / 60)} 分钟前`
  return `${Math.floor(seconds / 3_600)} 小时前`
}

function activityTone(log: Strategy['log']) {
  if (!log.available) return 'text-subtle-foreground'
  return (log.ageSeconds ?? Infinity) <= 180 ? 'text-teal-700 dark:text-teal-400' : 'text-amber-700 dark:text-amber-400'
}

function statusLabel(status: Order['status']) {
  return ({ claimed: '待处理', submitted: '已提交', rejected: '已拒绝', uncertain: '待核对', suppressed_duplicate: '重复跳过', suppressed_opposite: '反向跳过' } as const)[status]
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
  const tone = up ? 'text-emerald-700 dark:text-emerald-400' : down ? 'text-rose-700 dark:text-rose-400' : 'text-muted-foreground'
  return <span className={'inline-flex shrink-0 items-center gap-1 font-mono text-sm font-bold tracking-[0.08em] ' + tone}>{up ? <ArrowUpRight size={18} strokeWidth={2.6} aria-hidden="true" /> : down ? <ArrowDownRight size={18} strokeWidth={2.6} aria-hidden="true" /> : null}{outcome}</span>
}

function auditStrategyLabel(order: Pick<Order, 'strategyName'>) {
  return order.strategyName
}

function errorSummary(error: string | null) {
  if (!error) return null
  const firstLine = error.split(/\r?\n/).find((line) => line.trim())?.trim() || error
  const concise = firstLine.replace(/^(?:Error|TypeError|Error \[\w+\]):\s*/i, '').replace(/\s+at\s+.+$/, '')
  return concise.length > 64 ? `${concise.slice(0, 61)}…` : concise
}

function DrawerSection({ title, children, muted = false }: { title: string; children: React.ReactNode; muted?: boolean }) {
  return <section className="border-b border-border-muted py-4"><h3 className={`mb-2.5 text-[10px] font-semibold tracking-[0.14em] ${muted ? 'text-subtle-foreground' : 'text-muted-foreground'}`}>{title}</h3>{children}</section>
}

function DetailItem({ label, value, mono = false, span = false, status }: { label: string; value: string; mono?: boolean; span?: boolean; status?: Order['status'] }) {
  return <div className={`min-w-0 py-2.5 ${span ? 'col-span-2' : ''}`}><div className="mb-1 text-[10px] font-medium text-subtle-foreground">{label}</div>{status ? <div className={`flex items-center gap-1.5 text-sm font-medium ${statusTone[status]}`}><Circle size={7} fill="currentColor" />{value}</div> : <div className={`truncate text-foreground ${mono ? 'font-mono text-[12px] tabular-nums' : 'text-sm'}`} title={value}>{value}</div>}</div>
}

function MobileOrderDrawer({ order, onClose }: { order: Order; onClose: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  const rawDetails = {
    audit_key: order.auditKey,
    strategy_id: order.strategyId,
    strategy_key: order.strategyKey,
    strategy_name: order.strategyName,
    strategy_rule: order.strategyRule,
    condition_id: order.conditionId,
    event_slug: order.eventSlug,
    exchange_order_id: order.exchangeOrderId,
    claimed_at: order.claimedAt,
    submitted_at: order.submittedAt,
    updated_at: order.updatedAt,
    monitor_key: order.monitorKey,
    checkpoint_minute: order.checkpointMinute,
    execution_max_price: order.executionMaxPrice,
    retry_price: order.retryPrice,
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end bg-slate-950/25 dark:bg-black/50" role="dialog" aria-modal="true" aria-label="订单审计详情" onMouseDown={onClose}>
      <aside className="flex max-h-[92dvh] w-full flex-col border-t border-border bg-surface shadow-[0_-12px_32px_rgba(15,23,42,0.12)]" onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-border-muted px-4 py-3"><div className="min-w-0"><div className="text-[10px] font-semibold tracking-[0.15em] text-muted-foreground">订单详情</div><div className="mt-1 truncate font-mono text-xs font-semibold text-foreground">{order.conditionId}</div></div><button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center border border-border text-muted-foreground active:bg-slate-100 dark:active:bg-slate-800" aria-label="关闭订单详情"><X size={17} /></button></div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6"><div className="grid grid-cols-2 border-y border-border-muted"><DetailItem label="策略" value={order.strategyName} /><DetailItem label="资产" value={order.asset} mono /><DetailItem label="策略规则" value={order.strategyRule} span />{order.strategyKey ? <DetailItem label="策略键" value={order.strategyKey} span mono /> : null}<DetailItem label="市场" value={order.eventSlug} span /><DetailItem label="方向" value={order.outcome} mono /><DetailItem label="状态" value={statusLabel(order.status)} status={order.status} />{order.monitorKey ? <DetailItem label="监控点" value={`${order.monitorKey} / ${order.checkpointMinute}m`} mono /> : null}</div><DrawerSection title="订单参数"><div className="grid grid-cols-2 gap-x-5"><DetailItem label={order.requestedShares == null ? '请求金额' : '请求数量'} value={order.requestedShares == null ? `$${order.requestedNotionalUsd.toFixed(2)}` : `${order.requestedShares} 份`} mono /><DetailItem label="策略阈值" value={`${(order.maxPrice * 100).toFixed(0)}¢`} mono />{order.executionMaxPrice != null && order.executionMaxPrice !== order.maxPrice ? <DetailItem label="首次执行上限" value={`${(order.executionMaxPrice * 100).toFixed(0)}¢`} mono /> : null}{order.retryPrice != null ? <DetailItem label="重试执行上限" value={`${(order.retryPrice * 100).toFixed(0)}¢`} mono /> : null}<DetailItem label="认领时间" value={formatTime(order.claimedAt)} mono /><DetailItem label="提交时间" value={formatTime(order.submittedAt)} mono /></div></DrawerSection><DrawerSection title="执行结果"><p className={order.error ? 'text-sm leading-6 text-rose-800 dark:text-rose-400' : 'text-sm leading-6 text-muted-foreground'}>{errorSummary(order.error) || (order.exchangeOrderId ? '订单已获交易所确认。' : '尚未记录交易所响应。')}</p></DrawerSection><DrawerSection title="完整错误堆栈" muted={!order.error}>{order.error ? <pre className="max-h-52 overflow-auto border border-border-muted bg-surface-muted p-2.5 font-mono text-[11px] leading-5 text-muted-foreground whitespace-pre-wrap break-words">{order.error}</pre> : <p className="text-xs text-subtle-foreground">该订单没有记录错误信息。</p>}</DrawerSection><DrawerSection title="原始技术字段"><pre className="overflow-auto border border-border-muted bg-surface-muted p-2.5 font-mono text-[11px] leading-5 text-muted-foreground">{JSON.stringify(rawDetails, null, 2)}</pre></DrawerSection></div>
      </aside>
    </div>
  )
}

function MobileOrderRow({ order, onSelect }: { order: Order; onSelect: (order: Order) => void }) {
  const windowStart = marketWindowStart(order.eventSlug)
  return (
    <article className="px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <a
          href={polymarketEventHref(order.eventSlug)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-w-0 items-center gap-1 text-sm font-semibold text-foreground active:text-teal-800 dark:text-teal-400 dark:active:text-teal-400"
          title={'在 Polymarket 打开 ' + order.eventSlug}
        >
          <span className="truncate">{marketLabel(order.eventSlug)}</span>
          <ExternalLink size={13} className="shrink-0" aria-hidden="true" />
        </a>
        <DirectionSignal outcome={order.outcome} />
      </div>
      <button type="button" onClick={() => onSelect(order)} className="mt-1 block w-full text-left active:bg-teal-50/50 dark:active:bg-teal-950/40">
        <div className="truncate text-[11px] text-muted-foreground" title={order.strategyRule}>{auditStrategyLabel(order)} · {statusLabel(order.status)}{windowStart ? <span className="font-mono tabular-nums text-subtle-foreground"> · 北京时间 {windowStart}</span> : null}</div>
        <div className="mt-0.5 truncate font-mono text-[10px] text-subtle-foreground" title={order.strategyRule}>{order.strategyRule}</div>
        <div className="mt-2 grid grid-cols-[1.15fr_1fr_auto] gap-2 font-mono text-[10px] tabular-nums text-muted-foreground">
          <span>{order.requestedShares == null ? '$' + order.requestedNotionalUsd.toFixed(2) : order.requestedShares + ' 份'}</span>
          <span>策略 {(order.maxPrice * 100).toFixed(0)}¢{order.executionMaxPrice != null && order.executionMaxPrice !== order.maxPrice ? ` → 首次 ${(order.executionMaxPrice * 100).toFixed(0)}¢` : ''}{order.retryPrice != null ? ` → 重试 ${(order.retryPrice * 100).toFixed(0)}¢` : ''}</span>
          <span className="text-right">{formatTime(order.claimedAt)}</span>
        </div>
        <div className="mt-2 flex items-center gap-2"><span className={'min-w-0 flex-1 truncate text-[10px] ' + (order.error ? 'text-rose-700 dark:text-rose-400' : 'text-subtle-foreground')}>{errorSummary(order.error) || (order.exchangeOrderId ? '订单已确认' : '—')}</span><ChevronRight size={13} className="shrink-0 text-subtle-foreground" /></div>
      </button>
    </article>
  )
}

export default function MobileCryptoStrategiesPage() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [strategyStatusOpen, setStrategyStatusOpen] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)

  const load = useCallback(async () => {
    try {
      setError(null)
      const response = await fetch('/api/crypto-strategies/dashboard', { cache: 'no-store' })
      const body = await response.json() as Dashboard
      if (!response.ok || !body.success) throw new Error(body.error || '无法读取策略状态')
      setDashboard(body)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '无法读取策略状态')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="min-h-full bg-background px-3 pb-5 pt-4">
      <header className="flex items-center justify-between border-b border-border pb-3"><div><h1 className="text-base font-semibold tracking-[-0.025em] text-foreground">Crypto 策略运行台</h1><p className="mt-0.5 text-[11px] text-muted-foreground">订单审计 · 运行活动</p></div><div className="flex items-center gap-3"><span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground"><ShieldCheck size={12} className="text-teal-700 dark:text-teal-400" />审计只读</span><ThemeToggle /><button type="button" onClick={() => void load()} disabled={loading} aria-label="刷新策略状态" className="inline-flex h-8 w-8 items-center justify-center border border-border bg-surface text-muted-foreground active:bg-slate-100 dark:active:bg-slate-800 disabled:text-subtle-foreground dark:disabled:text-muted-foreground"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /></button></div></header>
      {error ? <div className="mt-3 flex gap-2 border-l-2 border-rose-600 dark:border-rose-500 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-2 text-xs leading-5 text-rose-900 dark:text-rose-300" title={error}><AlertTriangle size={15} className="mt-0.5 shrink-0" />审计数据不可用：{errorSummary(error)}</div> : null}

      <div className="mt-3"><CurrentPositionsPanel compact /></div>
      <StrategyControlPanel compact />

      <section className="mt-3 border border-border bg-surface" aria-labelledby="mobile-strategy-status-title"><button type="button" onClick={() => setStrategyStatusOpen((open) => !open)} aria-expanded={strategyStatusOpen} aria-controls="mobile-strategy-status-table" className="flex w-full items-center justify-between px-3 py-2.5 text-left active:bg-surface-muted dark:active:bg-slate-800"><span className="flex items-center gap-2"><span id="mobile-strategy-status-title" className="text-xs font-semibold tracking-[0.12em] text-muted-foreground">策略状态</span><span className="text-[10px] text-subtle-foreground">汇总与日志活跃度</span></span><span className="flex items-center gap-1.5 font-mono text-[10px] text-subtle-foreground">{dashboard?.strategies.length ?? 3} 个策略<ChevronDown size={14} className={`text-muted-foreground transition-transform ${strategyStatusOpen ? 'rotate-180' : ''}`} /></span></button>{strategyStatusOpen ? <div id="mobile-strategy-status-table" className="divide-y divide-border-muted border-t border-border-muted">{(dashboard?.strategies ?? []).map((strategy) => <div key={strategy.id} className="px-3 py-3"><div className="flex items-start justify-between gap-3"><div><div className="text-xs font-medium text-foreground">{strategyLabels[strategy.id]}</div><div className="mt-0.5 font-mono text-[10px] text-subtle-foreground">{strategy.asset} · {strategy.rule}</div></div><div className={`whitespace-nowrap font-mono text-[10px] ${activityTone(strategy.log)}`}><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-current align-middle" />{formatAge(strategy.log.ageSeconds)}</div></div><div className="mt-3 grid grid-cols-4 divide-x divide-border-muted border-y border-border-muted py-2 text-center"><div><div className="font-mono text-sm tabular-nums text-muted-foreground">{strategy.summary.total}</div><div className="mt-0.5 text-[9px] text-subtle-foreground">尝试</div></div><div><div className="font-mono text-sm tabular-nums text-emerald-700 dark:text-emerald-400">{strategy.summary.submitted}</div><div className="mt-0.5 text-[9px] text-subtle-foreground">提交</div></div><div><div className="font-mono text-sm tabular-nums text-amber-700 dark:text-amber-400">{strategy.summary.claimed}</div><div className="mt-0.5 text-[9px] text-subtle-foreground">待处理</div></div><div><div className="font-mono text-sm tabular-nums text-rose-700 dark:text-rose-400">{strategy.summary.rejected}</div><div className="mt-0.5 text-[9px] text-subtle-foreground">拒绝</div></div></div></div>)}{loading && !dashboard ? <div className="px-3 py-8 text-center text-xs text-muted-foreground">正在读取审计记录…</div> : null}</div> : null}</section>

      <section className="mt-3 border border-border bg-surface" aria-labelledby="mobile-audit-title"><div className="flex items-center justify-between border-b border-border-muted px-3 py-3"><div className="flex items-center gap-2"><Database size={14} className="text-teal-700 dark:text-teal-400" /><div><h2 id="mobile-audit-title" className="text-xs font-semibold tracking-[0.12em] text-muted-foreground">最近订单审计</h2><p className="mt-0.5 text-[10px] text-muted-foreground">点击订单详情；市场名称可直达 Polymarket</p></div></div><span className="font-mono text-[10px] text-subtle-foreground">最近 30 条</span></div><div className="divide-y divide-border-muted">{(dashboard?.orders ?? []).map((order) => <MobileOrderRow key={order.strategyId + '-' + order.auditKey} order={order} onSelect={setSelectedOrder} />)}{!loading && (dashboard?.orders.length ?? 0) === 0 ? <div className="px-3 py-10 text-center text-sm text-muted-foreground">暂无订单审计记录。</div> : null}{loading && !dashboard ? <div className="px-3 py-10 text-center text-sm text-muted-foreground">正在读取审计记录…</div> : null}</div></section>
      {dashboard ? <p className="mt-3 text-center font-mono text-[10px] text-subtle-foreground">最后读取：{formatTime(dashboard.updatedAt)} · 仅手动刷新</p> : null}
      {selectedOrder ? <MobileOrderDrawer order={selectedOrder} onClose={() => setSelectedOrder(null)} /> : null}
    </div>
  )
}
