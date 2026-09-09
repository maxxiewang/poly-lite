'use client'

import { useCallback, useEffect, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, Clock3, Database, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'

type Strategy = {
  id: 'hourly' | 'eth_15m' | 'btc_15m'
  name: string
  asset: string
  rule: string
  summary: { total: number; claimed: number; submitted: number; rejected: number }
  log: { available: boolean; lastModifiedAt: string | null; ageSeconds: number | null }
}

type Order = {
  strategyId: Strategy['id']
  strategyName: string
  asset: string
  eventSlug: string
  outcome: string
  status: 'claimed' | 'submitted' | 'rejected'
  requestedShares: number | null
  requestedNotionalUsd: number
  maxPrice: number
  exchangeOrderId: string | null
  error: string | null
  claimedAt: string
}

type Dashboard = { success: boolean; updatedAt: string; strategies: Strategy[]; orders: Order[]; error?: string }

const statusStyle = {
  submitted: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  claimed: 'border-amber-200 bg-amber-50 text-amber-700',
  rejected: 'border-rose-200 bg-rose-50 text-rose-700',
}

function formatTime(value: string | null) {
  if (!value) return '—'
  return new Date(value).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function formatAge(seconds: number | null) {
  if (seconds == null) return '日志不可用'
  if (seconds < 60) return `${seconds}s 前`
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m 前`
  return `${Math.floor(seconds / 3_600)}h 前`
}

function activityClass(log: Strategy['log']) {
  if (!log.available) return 'bg-slate-100 text-slate-500'
  return (log.ageSeconds ?? Infinity) <= 180 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
}

export default function MobileCryptoStrategiesPage() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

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
    const timer = window.setInterval(() => void load(), 10_000)
    return () => window.clearInterval(timer)
  }, [load])

  return (
    <div className="min-h-full bg-slate-50 px-3 pb-5 pt-4">
      <header className="mb-4 flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-700"><Activity size={15} />Crypto 策略</div>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-slate-950">实盘监控</h1>
          <p className="mt-1 text-xs leading-5 text-slate-500">仅查询审计与日志，不会下单或修改 Worker。</p>
        </div>
        <button onClick={() => void load()} disabled={loading} aria-label="刷新策略状态" className="mt-1 rounded-lg border border-slate-200 bg-white p-2 text-slate-600 shadow-sm active:bg-slate-100 disabled:opacity-50"><RefreshCw size={17} className={loading ? 'animate-spin' : ''} /></button>
      </header>

      <div className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-700"><ShieldCheck size={13} />只读数据面 · 10 秒刷新</div>
      {error && <div className="mb-4 flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-5 text-rose-800"><AlertTriangle size={16} className="mt-0.5 shrink-0" />{error}</div>}

      <div className="space-y-3">
        {(dashboard?.strategies ?? []).map((strategy) => (
          <section key={strategy.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div><h2 className="text-sm font-semibold text-slate-900">{strategy.name}</h2><p className="mt-1 text-xs text-slate-500">{strategy.asset} · {strategy.rule}</p></div>
              <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-medium ${activityClass(strategy.log)}`}>{formatAge(strategy.log.ageSeconds)}</span>
            </div>
            <div className="mt-4 grid grid-cols-4 divide-x divide-slate-100 border-y border-slate-100 py-3 text-center">
              <div><div className="text-base font-semibold text-slate-900">{strategy.summary.total}</div><div className="mt-0.5 text-[10px] text-slate-500">总尝试</div></div>
              <div><div className="text-base font-semibold text-emerald-700">{strategy.summary.submitted}</div><div className="mt-0.5 text-[10px] text-slate-500">已提交</div></div>
              <div><div className="text-base font-semibold text-amber-700">{strategy.summary.claimed}</div><div className="mt-0.5 text-[10px] text-slate-500">待核对</div></div>
              <div><div className="text-base font-semibold text-rose-700">{strategy.summary.rejected}</div><div className="mt-0.5 text-[10px] text-slate-500">已拒绝</div></div>
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500"><Clock3 size={13} />日志更新时间：{formatTime(strategy.log.lastModifiedAt)}</p>
          </section>
        ))}
        {loading && !dashboard && <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">正在读取只读审计数据…</div>}
      </div>

      <section className="mt-5">
        <div className="mb-2 flex items-center justify-between"><div><h2 className="text-sm font-semibold text-slate-900">最近订单审计</h2><p className="mt-0.5 text-[11px] text-slate-500">按 claim 时间倒序</p></div><Database size={17} className="text-slate-400" /></div>
        <div className="space-y-2">
          {(dashboard?.orders ?? []).map((order) => (
            <article key={`${order.strategyId}-${order.eventSlug}-${order.claimedAt}`} className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-xs font-semibold text-slate-800">{order.strategyName} · {order.asset}</p><p className="mt-1 truncate text-[11px] text-slate-500" title={order.eventSlug}>{order.eventSlug}</p></div><span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium ${statusStyle[order.status]}`}>{order.status === 'submitted' ? <CheckCircle2 size={11} /> : order.status === 'rejected' ? <XCircle size={11} /> : <Clock3 size={11} />}{order.status}</span></div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-xs"><div><p className="text-slate-400">方向</p><p className="mt-0.5 font-medium text-slate-800">{order.outcome}</p></div><div><p className="text-slate-400">请求</p><p className="mt-0.5 font-medium text-slate-800">{order.requestedShares == null ? `$${order.requestedNotionalUsd.toFixed(2)}` : `${order.requestedShares} shares`}</p></div><div><p className="text-slate-400">价格上限</p><p className="mt-0.5 font-medium text-slate-800">{(order.maxPrice * 100).toFixed(0)}¢</p></div></div>
              <p className="mt-3 text-[11px] text-slate-500">{formatTime(order.claimedAt)}</p>
              {order.exchangeOrderId && <p className="mt-1 truncate text-[11px] text-slate-500">订单：{order.exchangeOrderId}</p>}
              {order.error && <p className="mt-2 break-words text-[11px] leading-4 text-rose-700">{order.error}</p>}
            </article>
          ))}
          {!loading && (dashboard?.orders.length ?? 0) === 0 && <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">尚无订单审计记录。</div>}
        </div>
      </section>
      {dashboard && <p className="mt-4 text-center text-[11px] text-slate-400">最后读取：{formatTime(dashboard.updatedAt)}</p>}
    </div>
  )
}
