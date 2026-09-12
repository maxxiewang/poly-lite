'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, ChevronDown, ChevronRight, Circle, Database, ExternalLink, RefreshCw, ShieldCheck, X } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'
import { CurrentPositionsPanel } from '@/components/polymarket/CurrentPositionsPanel'
import { StrategyControlPanel } from '@/components/polymarket/StrategyControlPanel'

type Strategy = {
  id: 'hourly' | 'eth_15m' | 'btc_15m'
  name: string
  asset: string
  rule: string
  logFile: string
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

type Dashboard = { success: boolean; updatedAt: string; readOnly: boolean; strategies: Strategy[]; orders: Order[]; error?: string }

const statusTone = {
  submitted: 'text-emerald-700 dark:text-emerald-400',
  claimed: 'text-amber-700 dark:text-amber-400',
  rejected: 'text-rose-700 dark:text-rose-400',
  uncertain: 'text-orange-700 dark:text-orange-400',
  suppressed_duplicate: 'text-muted-foreground',
  suppressed_opposite: 'text-muted-foreground',
}

const strategyLabels: Record<Strategy['id'], string> = {
  hourly: '每小时阈值策略',
  eth_15m: 'ETH 15 分钟叠加策略',
  btc_15m: 'BTC 15 分钟叠加策略',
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
  if ((log.ageSeconds ?? Infinity) <= 180) return 'text-teal-700 dark:text-teal-400'
  return 'text-amber-700 dark:text-amber-400'
}

function errorSummary(error: string | null) {
  if (!error) return null
  const firstLine = error.split(/\r?\n/).find((line) => line.trim())?.trim() || error
  const concise = firstLine.replace(/^(?:Error|TypeError|Error \[\w+\]):\s*/i, '').replace(/\s+at\s+.+$/, '')
  return concise.length > 76 ? `${concise.slice(0, 73)}…` : concise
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

function MarketLink({ order }: { order: Order }) {
  const windowStart = marketWindowStart(order.eventSlug)
  const label = marketLabel(order.eventSlug) + (windowStart ? ` ${windowStart}` : '')
  return (
    <div className="flex min-w-[230px] items-center justify-between gap-4">
      <div className="min-w-0">
        <a href={polymarketEventHref(order.eventSlug)} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="inline-flex max-w-full items-center gap-1 text-[15px] font-semibold leading-5 text-foreground hover:text-teal-800 dark:text-teal-400 dark:hover:text-teal-400" title={'在 Polymarket 打开 ' + order.eventSlug}>
          <span className="truncate">{label}</span><ExternalLink size={13} className="shrink-0" aria-hidden="true" />
        </a>
      </div>
      <DirectionSignal outcome={order.outcome} />
    </div>
  )
}

function DirectionSignal({ outcome }: { outcome: string }) {
  const up = outcome.toUpperCase() === 'UP'
  const down = outcome.toUpperCase() === 'DOWN'
  const tone = up ? 'text-emerald-700 dark:text-emerald-400' : down ? 'text-rose-700 dark:text-rose-400' : 'text-muted-foreground'
  return <span title={outcome} aria-label={outcome} className={'inline-flex shrink-0 items-center ' + tone}>{up ? <ArrowUpRight size={18} strokeWidth={2.6} aria-hidden="true" /> : down ? <ArrowDownRight size={18} strokeWidth={2.6} aria-hidden="true" /> : outcome}</span>
}

function auditStrategyLabel(order: Pick<Order, 'strategyName'>) {
  return order.strategyName
}

function DrawerSection({ title, children, muted = false }: { title: string; children: React.ReactNode; muted?: boolean }) {
  return <section className="border-b border-border-muted py-5"><h3 className={`mb-3 text-[10px] font-semibold uppercase tracking-[0.15em] ${muted ? 'text-subtle-foreground' : 'text-muted-foreground'}`}>{title}</h3>{children}</section>
}

function DetailItem({ label, value, mono = false, span = false, status }: { label: string; value: string; mono?: boolean; span?: boolean; status?: Order['status'] }) {
  return <div className={`min-w-0 py-3 ${span ? 'col-span-2' : ''}`}><div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.13em] text-subtle-foreground">{label}</div>{status ? <div className={`flex items-center gap-1.5 text-sm font-medium ${statusTone[status]}`}><Circle size={7} fill="currentColor" />{value}</div> : <div className={`truncate text-foreground ${mono ? 'font-mono text-[12px] tabular-nums' : 'text-sm'}`} title={value}>{value}</div>}</div>
}

function OrderDrawer({ order, onClose }: { order: Order; onClose: () => void }) {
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
    <div className="fixed inset-0 z-[70] flex justify-end bg-slate-950/20 dark:bg-black/50" role="dialog" aria-modal="true" aria-label="订单审计详情" onMouseDown={onClose}>
      <aside className="flex h-full w-full max-w-[560px] flex-col border-l border-border bg-surface shadow-[-12px_0_32px_rgba(15,23,42,0.10)]" onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-border-muted px-6 py-4">
          <div className="min-w-0"><div className="text-[10px] font-semibold tracking-[0.16em] text-muted-foreground">订单详情</div><div className="mt-1 truncate font-mono text-sm font-semibold text-foreground">{order.conditionId}</div></div>
          <button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center border border-border text-muted-foreground hover:border-slate-500 dark:hover:border-slate-400 hover:text-foreground dark:hover:text-foreground" aria-label="关闭订单详情"><X size={17} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="grid grid-cols-2 border-y border-border-muted text-sm"><DetailItem label="策略" value={order.strategyName} /><DetailItem label="资产" value={order.asset} mono /><DetailItem label="策略规则" value={order.strategyRule} span />{order.strategyKey ? <DetailItem label="策略键" value={order.strategyKey} span mono /> : null}<DetailItem label="市场" value={order.eventSlug} span /><DetailItem label="方向" value={order.outcome} mono /><DetailItem label="状态" value={statusLabel(order.status)} status={order.status} />{order.monitorKey ? <DetailItem label="监控点" value={`${order.monitorKey} / ${order.checkpointMinute}m`} mono /> : null}</div>
          <DrawerSection title="订单参数"><div className="grid grid-cols-2 gap-x-8 gap-y-4 text-sm"><DetailItem label={order.requestedShares == null ? '请求金额' : '请求数量'} value={order.requestedShares == null ? `$${order.requestedNotionalUsd.toFixed(2)}` : `${order.requestedShares.toFixed(1)} 份`} mono /><DetailItem label="策略阈值" value={`${(order.maxPrice * 100).toFixed(0)}¢`} mono />{order.executionMaxPrice != null && order.executionMaxPrice !== order.maxPrice ? <DetailItem label="首次执行上限" value={`${(order.executionMaxPrice * 100).toFixed(0)}¢`} mono /> : null}{order.retryPrice != null ? <DetailItem label="重试执行上限" value={`${(order.retryPrice * 100).toFixed(0)}¢`} mono /> : null}<DetailItem label="认领时间" value={formatTime(order.claimedAt)} mono /><DetailItem label="提交时间" value={formatTime(order.submittedAt)} mono /></div></DrawerSection>
          <DrawerSection title="执行结果"><p className={order.error ? 'text-sm leading-6 text-rose-800 dark:text-rose-400' : 'text-sm leading-6 text-muted-foreground'}>{errorSummary(order.error) || (order.exchangeOrderId ? '订单已获交易所确认。' : '尚未记录交易所响应。')}</p></DrawerSection>
          <DrawerSection title="完整错误堆栈" muted={!order.error}>{order.error ? <pre className="max-h-64 overflow-auto border border-border-muted bg-surface-muted p-3 font-mono text-[11px] leading-5 text-muted-foreground whitespace-pre-wrap break-words">{order.error}</pre> : <p className="text-xs text-subtle-foreground">该订单没有记录错误信息。</p>}</DrawerSection>
          <DrawerSection title="原始技术字段"><pre className="overflow-auto border border-border-muted bg-surface-muted p-3 font-mono text-[11px] leading-5 text-muted-foreground">{JSON.stringify(rawDetails, null, 2)}</pre></DrawerSection>
        </div>
      </aside>
    </div>
  )
}

export function CryptoStrategiesDashboardClient() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)
  const [strategyStatusOpen, setStrategyStatusOpen] = useState(false)

  const load = useCallback(async () => {
    try {
      setError(null)
      const response = await fetch('/api/crypto-strategies/dashboard', { cache: 'no-store' })
      const body = await response.json() as Dashboard
      if (!response.ok || !body.success) throw new Error(body.error || '无法加载 Crypto 策略状态')
      setDashboard(body)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '无法加载 Crypto 策略状态')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <PCLayout>
      <div className="mx-auto max-w-[1600px] px-5 py-6 lg:px-8">
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border pb-5">
          <div className="flex items-baseline gap-4"><h1 className="text-lg font-semibold tracking-[-0.025em] text-foreground">Crypto 策略运行台</h1><span className="hidden text-xs text-muted-foreground lg:inline">订单审计 · 运行活动</span></div>
          <div className="flex items-center gap-4 text-xs"><span className="inline-flex items-center gap-1.5 font-medium text-muted-foreground"><ShieldCheck size={13} className="text-teal-700 dark:text-teal-400" />订单审计只读</span><span className="hidden font-mono tabular-nums text-subtle-foreground xl:inline">同步 {dashboard ? formatTime(dashboard.updatedAt) : '—'}</span><button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-1.5 border border-border bg-surface px-2.5 py-1.5 font-medium text-muted-foreground transition-colors hover:border-slate-500 dark:hover:border-slate-400 hover:bg-surface-muted dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:text-subtle-foreground dark:disabled:text-muted-foreground"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} />刷新</button></div>
        </header>

        {error ? <div className="mt-4 flex items-center gap-2 border-l-2 border-rose-600 dark:border-rose-500 bg-rose-50 dark:bg-rose-950/40 px-3 py-2.5 text-sm text-rose-900 dark:text-rose-300" title={error}><AlertTriangle size={16} />审计数据不可用：{errorSummary(error)}</div> : null}

        <CurrentPositionsPanel />
        <StrategyControlPanel />

        <section className="mt-5 border border-border bg-surface" aria-labelledby="strategy-status-title">
          <button type="button" onClick={() => setStrategyStatusOpen((open) => !open)} aria-expanded={strategyStatusOpen} aria-controls="strategy-status-table" className="flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-surface-muted dark:hover:bg-slate-800"><span className="flex items-center gap-3"><span id="strategy-status-title" className="text-xs font-semibold tracking-[0.14em] text-muted-foreground">策略状态</span><span className="text-[11px] text-subtle-foreground">策略汇总与日志活跃度</span></span><span className="flex items-center gap-2 font-mono text-[10px] tracking-[0.12em] text-subtle-foreground">{dashboard?.strategies.length ?? 3} 个策略<ChevronDown size={14} className={`text-muted-foreground transition-transform ${strategyStatusOpen ? 'rotate-180' : ''}`} /></span></button>
          {strategyStatusOpen ? <div id="strategy-status-table" className="overflow-x-auto border-t border-border-muted"><table className="min-w-[900px] w-full text-left"><thead className="border-b border-border-muted bg-surface-muted/70 text-[10px] font-semibold tracking-[0.13em] text-muted-foreground"><tr><th className="px-4 py-2.5">策略</th><th className="px-3 py-2.5 text-right">尝试</th><th className="px-3 py-2.5 text-right">已提交</th><th className="px-3 py-2.5 text-right">待处理</th><th className="px-3 py-2.5 text-right">已拒绝</th><th className="px-4 py-2.5">最近活动</th><th className="px-4 py-2.5">规则</th></tr></thead><tbody className="divide-y divide-border-muted text-sm">
            {(dashboard?.strategies ?? []).map((strategy) => <tr key={strategy.id} className="hover:bg-surface-muted/80 dark:hover:bg-slate-800/60"><td className="px-4 py-3"><div className="font-medium text-foreground">{strategyLabels[strategy.id]}</div><div className="mt-0.5 font-mono text-[11px] text-subtle-foreground">{strategy.asset}</div></td><td className="px-3 py-3 text-right font-mono tabular-nums text-muted-foreground">{strategy.summary.total}</td><td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">{strategy.summary.submitted}</td><td className="px-3 py-3 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">{strategy.summary.claimed}</td><td className="px-3 py-3 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">{strategy.summary.rejected}</td><td className={`whitespace-nowrap px-4 py-3 font-mono text-[11px] tabular-nums ${activityTone(strategy.log)}`} title={formatTime(strategy.log.lastModifiedAt)}><span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-current align-middle" />{formatAge(strategy.log.ageSeconds)}</td><td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-muted-foreground">{strategy.rule}</td></tr>)}
            {loading && !dashboard ? <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-muted-foreground">正在读取审计记录…</td></tr> : null}
          </tbody></table></div> : null}
        </section>

        <section className="mt-5 overflow-hidden rounded-xl border border-border-muted bg-surface shadow-sm" aria-labelledby="audit-title">
          <div className="flex items-center justify-between gap-4 border-b border-border-muted px-5 py-4"><div className="flex items-center gap-3"><Database size={18} className="text-subtle-foreground" /><div><h2 id="audit-title" className="font-semibold text-foreground">最近订单审计</h2><p className="mt-1 text-xs text-muted-foreground">按认领时间排序；点击订单行可查看完整运行记录。</p></div></div><span className="hidden whitespace-nowrap font-mono text-[11px] text-subtle-foreground md:inline">最近 30 条执行记录</span></div>
          <div className="overflow-x-auto"><table className="min-w-[1180px] w-full text-left text-sm"><thead className="border-b border-border-muted bg-surface-muted text-xs text-muted-foreground"><tr><th className="whitespace-nowrap px-5 py-3 font-medium">认领时间</th><th className="px-5 py-3 font-medium">策略</th><th className="px-5 py-3 font-medium">市场 / 方向</th><th className="whitespace-nowrap px-5 py-3 font-medium">订单参数</th><th className="px-5 py-3 font-medium">状态</th><th className="px-5 py-3 font-medium">诊断信息</th><th className="w-10 px-3 py-3"><span className="sr-only">查看详情</span></th></tr></thead><tbody className="divide-y divide-border-muted">
            {(dashboard?.orders ?? []).map((order) => <tr key={`${order.strategyId}-${order.auditKey}`} onClick={() => setSelectedOrder(order)} className="group cursor-pointer text-muted-foreground transition-colors hover:bg-teal-50/35 dark:hover:bg-teal-950/30"><td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground">{formatTime(order.claimedAt)}</td><td className="px-3 py-2.5"><div className="font-medium text-foreground">{auditStrategyLabel(order)}</div><div className="mt-0.5 max-w-[270px] truncate font-mono text-[10px] text-subtle-foreground" title={order.strategyRule}>{order.strategyRule}</div></td><td className="max-w-[310px] px-3 py-2.5"><MarketLink order={order} /></td><td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-muted-foreground">{order.requestedShares == null ? `$${order.requestedNotionalUsd.toFixed(2)}` : `${order.requestedShares.toFixed(1)} 份`} <span className="text-subtle-foreground">· 策略 {(order.maxPrice * 100).toFixed(0)}¢{order.executionMaxPrice != null && order.executionMaxPrice !== order.maxPrice ? ` → 首次 ${(order.executionMaxPrice * 100).toFixed(0)}¢` : ''}{order.retryPrice != null ? ` → 重试 ${(order.retryPrice * 100).toFixed(0)}¢` : ''}</span></td><td className="whitespace-nowrap px-3 py-2.5"><span className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-medium ${statusTone[order.status]}`}><Circle size={6} fill="currentColor" />{statusLabel(order.status)}</span></td><td className="max-w-[260px] px-3 py-2.5">{order.error ? <div className="truncate text-rose-700 dark:text-rose-400" title={order.error}>{errorSummary(order.error)}</div> : order.exchangeOrderId ? <div className="truncate font-medium text-emerald-700 dark:text-emerald-400" title={`订单已确认 ${order.exchangeOrderId}`}>已确认</div> : <div className="truncate text-muted-foreground">—</div>}</td><td className="px-2 py-2.5 text-right"><ChevronRight size={15} className="ml-auto text-subtle-foreground transition-colors group-hover:text-teal-700 dark:text-teal-400 dark:group-hover:text-teal-400" /></td></tr>)}
            {!loading && (dashboard?.orders.length ?? 0) === 0 ? <tr><td colSpan={7} className="px-4 py-12 text-center text-sm text-muted-foreground">暂无可显示的订单审计记录。</td></tr> : null}
          </tbody></table></div>
        </section>
        <footer className="flex justify-end py-3 font-mono text-[10px] tracking-[0.1em] text-subtle-foreground">进入页面与手动刷新时读取</footer>
      </div>
      {selectedOrder ? <OrderDrawer order={selectedOrder} onClose={() => setSelectedOrder(null)} /> : null}
    </PCLayout>
  )
}
