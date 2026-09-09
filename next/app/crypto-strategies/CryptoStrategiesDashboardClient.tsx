'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ChevronRight, Circle, Database, RefreshCw, ShieldCheck, X } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'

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
  strategyId: Strategy['id']
  strategyName: string
  asset: string
  conditionId: string
  eventSlug: string
  outcome: string
  status: 'claimed' | 'submitted' | 'rejected'
  requestedShares: number | null
  requestedNotionalUsd: number
  maxPrice: number
  exchangeOrderId: string | null
  error: string | null
  claimedAt: string
  submittedAt: string | null
  updatedAt: string
}

type Dashboard = { success: boolean; updatedAt: string; readOnly: boolean; strategies: Strategy[]; orders: Order[]; error?: string }

const statusTone = {
  submitted: 'text-emerald-700',
  claimed: 'text-amber-700',
  rejected: 'text-rose-700',
}

function formatTime(value: string | null) {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function formatAge(seconds: number | null) {
  if (seconds == null) return 'UNAVAILABLE'
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`
  return `${Math.floor(seconds / 3_600)}h ago`
}

function activityTone(log: Strategy['log']) {
  if (!log.available) return 'text-slate-400'
  if ((log.ageSeconds ?? Infinity) <= 180) return 'text-teal-700'
  return 'text-amber-700'
}

function errorSummary(error: string | null) {
  if (!error) return null
  const firstLine = error.split(/\r?\n/).find((line) => line.trim())?.trim() || error
  const concise = firstLine.replace(/^(?:Error|TypeError|Error \[\w+\]):\s*/i, '').replace(/\s+at\s+.+$/, '')
  return concise.length > 76 ? `${concise.slice(0, 73)}…` : concise
}

function statusLabel(status: Order['status']) {
  return status === 'claimed' ? 'pending' : status
}

function DrawerSection({ title, children, muted = false }: { title: string; children: React.ReactNode; muted?: boolean }) {
  return <section className="border-b border-slate-200 py-5"><h3 className={`mb-3 text-[10px] font-semibold uppercase tracking-[0.15em] ${muted ? 'text-slate-400' : 'text-slate-500'}`}>{title}</h3>{children}</section>
}

function DetailItem({ label, value, mono = false, span = false, status }: { label: string; value: string; mono?: boolean; span?: boolean; status?: Order['status'] }) {
  return <div className={`min-w-0 py-3 ${span ? 'col-span-2' : ''}`}><div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.13em] text-slate-400">{label}</div>{status ? <div className={`flex items-center gap-1.5 text-sm font-medium ${statusTone[status]}`}><Circle size={7} fill="currentColor" />{value}</div> : <div className={`truncate text-slate-800 ${mono ? 'font-mono text-[12px] tabular-nums' : 'text-sm'}`} title={value}>{value}</div>}</div>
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
    strategy_id: order.strategyId,
    condition_id: order.conditionId,
    event_slug: order.eventSlug,
    exchange_order_id: order.exchangeOrderId,
    claimed_at: order.claimedAt,
    submitted_at: order.submittedAt,
    updated_at: order.updatedAt,
  }

  return (
    <div className="fixed inset-0 z-[70] flex justify-end bg-slate-950/20" role="dialog" aria-modal="true" aria-label="订单审计详情" onMouseDown={onClose}>
      <aside className="flex h-full w-full max-w-[560px] flex-col border-l border-slate-300 bg-[#fcfcfb] shadow-[-12px_0_32px_rgba(15,23,42,0.10)]" onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="min-w-0"><div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">order inspection</div><div className="mt-1 truncate font-mono text-sm font-semibold text-slate-950">{order.conditionId}</div></div>
          <button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center border border-slate-300 text-slate-600 hover:border-slate-500 hover:text-slate-950" aria-label="关闭订单详情"><X size={17} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="grid grid-cols-2 border-y border-slate-200 text-sm"><DetailItem label="Strategy" value={order.strategyName} /><DetailItem label="Asset" value={order.asset} mono /><DetailItem label="Market" value={order.eventSlug} span /><DetailItem label="Direction" value={order.outcome} mono /><DetailItem label="Status" value={statusLabel(order.status)} status={order.status} /></div>
          <DrawerSection title="Order parameters"><div className="grid grid-cols-2 gap-x-8 gap-y-4 text-sm"><DetailItem label={order.requestedShares == null ? 'Requested notional' : 'Requested size'} value={order.requestedShares == null ? `$${order.requestedNotionalUsd.toFixed(2)}` : `${order.requestedShares} shares`} mono /><DetailItem label="Maximum price" value={`${(order.maxPrice * 100).toFixed(0)}¢`} mono /><DetailItem label="Claimed" value={formatTime(order.claimedAt)} mono /><DetailItem label="Submitted" value={formatTime(order.submittedAt)} mono /></div></DrawerSection>
          <DrawerSection title="Human-readable result"><p className={order.error ? 'text-sm leading-6 text-rose-800' : 'text-sm leading-6 text-slate-700'}>{errorSummary(order.error) || (order.exchangeOrderId ? 'Exchange order accepted.' : 'No exchange response recorded.')}</p></DrawerSection>
          <DrawerSection title="Full error trace" muted={!order.error}>{order.error ? <pre className="max-h-64 overflow-auto border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-5 text-slate-700 whitespace-pre-wrap break-words">{order.error}</pre> : <p className="text-xs text-slate-400">No error payload was recorded for this order.</p>}</DrawerSection>
          <DrawerSection title="Raw technical details"><pre className="overflow-auto border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-5 text-slate-700">{JSON.stringify(rawDetails, null, 2)}</pre></DrawerSection>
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
    const timer = window.setInterval(() => void load(), 10_000)
    return () => window.clearInterval(timer)
  }, [load])

  return (
    <PCLayout>
      <div className="mx-auto max-w-[1600px] px-5 py-6 lg:px-8">
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-slate-300 pb-5">
          <div className="flex items-baseline gap-4"><h1 className="text-lg font-semibold tracking-[-0.025em] text-slate-950">Crypto strategy operations</h1><span className="hidden text-xs text-slate-500 lg:inline">Order ledger · worker activity</span></div>
          <div className="flex items-center gap-4 text-xs"><span className="inline-flex items-center gap-1.5 font-medium text-slate-500"><ShieldCheck size={13} className="text-teal-700" />READ-ONLY</span><span className="hidden font-mono tabular-nums text-slate-400 xl:inline">SYNC {dashboard ? formatTime(dashboard.updatedAt) : '—'}</span><button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-1.5 border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition-colors hover:border-slate-500 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} />REFRESH</button></div>
        </header>

        {error ? <div className="mt-4 flex items-center gap-2 border-l-2 border-rose-600 bg-rose-50 px-3 py-2.5 text-sm text-rose-900" title={error}><AlertTriangle size={16} />Audit feed unavailable: {errorSummary(error)}</div> : null}

        <section className="mt-5 border border-slate-300 bg-white" aria-labelledby="strategy-status-title">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5"><div className="flex items-center gap-3"><h2 id="strategy-status-title" className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-700">Strategy status</h2><span className="text-[11px] text-slate-400">Ledger totals · live log freshness</span></div><span className="font-mono text-[10px] uppercase tracking-[0.12em] text-slate-400">3 workers</span></div>
          <div className="overflow-x-auto"><table className="min-w-[900px] w-full text-left"><thead className="border-b border-slate-200 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-[0.13em] text-slate-500"><tr><th className="px-4 py-2.5">Strategy</th><th className="px-3 py-2.5 text-right">Tried</th><th className="px-3 py-2.5 text-right">Submitted</th><th className="px-3 py-2.5 text-right">Pending</th><th className="px-3 py-2.5 text-right">Rejected</th><th className="px-4 py-2.5">Last activity</th><th className="px-4 py-2.5">Rule</th></tr></thead><tbody className="divide-y divide-slate-200 text-sm">
            {(dashboard?.strategies ?? []).map((strategy) => <tr key={strategy.id} className="hover:bg-slate-50/80"><td className="px-4 py-3"><div className="font-medium text-slate-900">{strategy.name}</div><div className="mt-0.5 font-mono text-[11px] text-slate-400">{strategy.asset}</div></td><td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">{strategy.summary.total}</td><td className="px-3 py-3 text-right font-mono tabular-nums text-emerald-700">{strategy.summary.submitted}</td><td className="px-3 py-3 text-right font-mono tabular-nums text-amber-700">{strategy.summary.claimed}</td><td className="px-3 py-3 text-right font-mono tabular-nums text-rose-700">{strategy.summary.rejected}</td><td className={`whitespace-nowrap px-4 py-3 font-mono text-[11px] tabular-nums ${activityTone(strategy.log)}`} title={formatTime(strategy.log.lastModifiedAt)}><span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-current align-middle" />{formatAge(strategy.log.ageSeconds)}</td><td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-500">{strategy.rule}</td></tr>)}
            {loading && !dashboard ? <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-500">Reading audit ledger…</td></tr> : null}
          </tbody></table></div>
        </section>

        <section className="mt-5 border border-slate-300 bg-white" aria-labelledby="audit-title">
          <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-4 py-3"><div className="flex items-center gap-3"><Database size={15} className="text-teal-700" /><div><h2 id="audit-title" className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-700">Recent order audit</h2><p className="mt-0.5 text-[11px] text-slate-500">Sorted by claim time. Select a row for the complete operational record.</p></div></div><span className="hidden whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.12em] text-slate-400 md:inline">Latest 30 executions</span></div>
          <div className="overflow-x-auto"><table className="min-w-[1180px] w-full text-left text-[12px]"><thead className="border-b border-slate-200 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-[0.13em] text-slate-500"><tr><th className="whitespace-nowrap px-4 py-2.5">Claimed</th><th className="px-3 py-2.5">Strategy</th><th className="px-3 py-2.5">Market / direction</th><th className="whitespace-nowrap px-3 py-2.5">Order parameters</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5">Diagnostic</th><th className="w-10 px-2 py-2.5"><span className="sr-only">Inspect</span></th></tr></thead><tbody className="divide-y divide-slate-200">
            {(dashboard?.orders ?? []).map((order) => <tr key={`${order.strategyId}-${order.conditionId}`} onClick={() => setSelectedOrder(order)} className="group cursor-pointer text-slate-700 transition-colors hover:bg-teal-50/35"><td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-500">{formatTime(order.claimedAt)}</td><td className="whitespace-nowrap px-3 py-2.5"><div className="font-medium text-slate-800">{order.strategyName}</div><div className="mt-0.5 font-mono text-[10px] text-slate-400">{order.asset}</div></td><td className="max-w-[310px] px-3 py-2.5"><div className="truncate font-medium text-slate-800" title={order.eventSlug}>{order.eventSlug}</div><div className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-teal-700">{order.outcome}</div></td><td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-700">{order.requestedShares == null ? `$${order.requestedNotionalUsd.toFixed(2)}` : `${order.requestedShares} shares`} <span className="text-slate-400">· MAX {(order.maxPrice * 100).toFixed(0)}¢</span></td><td className="whitespace-nowrap px-3 py-2.5"><span className={`inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase ${statusTone[order.status]}`}><Circle size={6} fill="currentColor" />{statusLabel(order.status)}</span></td><td className="max-w-[260px] px-3 py-2.5"><div className={order.error ? 'truncate text-rose-700' : 'truncate text-slate-500'} title={order.error || order.exchangeOrderId || undefined}>{errorSummary(order.error) || (order.exchangeOrderId ? `ACK ${order.exchangeOrderId}` : '—')}</div></td><td className="px-2 py-2.5 text-right"><ChevronRight size={15} className="ml-auto text-slate-300 transition-colors group-hover:text-teal-700" /></td></tr>)}
            {!loading && (dashboard?.orders.length ?? 0) === 0 ? <tr><td colSpan={7} className="px-4 py-12 text-center text-sm text-slate-500">No audit records available.</td></tr> : null}
          </tbody></table></div>
        </section>
        <footer className="flex justify-end py-3 font-mono text-[10px] uppercase tracking-[0.1em] text-slate-400">Automatic refresh interval · 10 seconds</footer>
      </div>
      {selectedOrder ? <OrderDrawer order={selectedOrder} onClose={() => setSelectedOrder(null)} /> : null}
    </PCLayout>
  )
}
