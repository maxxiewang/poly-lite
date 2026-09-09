'use client'

import { useCallback, useEffect, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, Clock3, Database, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'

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

const statusStyle = {
  submitted: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  claimed: 'bg-amber-50 text-amber-700 border-amber-200',
  rejected: 'bg-rose-50 text-rose-700 border-rose-200',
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

function activityTone(log: Strategy['log']) {
  if (!log.available) return 'text-slate-500 bg-slate-100'
  if ((log.ageSeconds ?? Infinity) <= 180) return 'text-emerald-700 bg-emerald-50'
  return 'text-amber-700 bg-amber-50'
}

export function CryptoStrategiesDashboardClient() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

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
      <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-teal-700"><Activity size={21} /><span className="text-sm font-semibold">Crypto 策略监控</span></div>
            <h1 className="text-2xl font-semibold text-slate-950">只读实盘运行面板</h1>
            <p className="mt-2 text-sm text-slate-600">仅读取审计表和 PM2 日志活动；此页面不启动 Worker、不修改订单，也不会调用下单接口。</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-700"><ShieldCheck size={14} />只读</span>
            <button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50">
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />刷新
            </button>
          </div>
        </div>

        {error && <div className="mb-5 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><AlertTriangle size={18} />{error}</div>}

        <div className="grid gap-4 lg:grid-cols-3">
          {(dashboard?.strategies ?? []).map((strategy) => (
            <section key={strategy.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div><p className="text-sm font-semibold text-slate-950">{strategy.name}</p><p className="mt-1 text-xs text-slate-500">{strategy.asset} · {strategy.rule}</p></div>
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${activityTone(strategy.log)}`}>{formatAge(strategy.log.ageSeconds)}</span>
              </div>
              <div className="mt-5 grid grid-cols-4 gap-2 border-y border-slate-100 py-4 text-center">
                <div><p className="text-lg font-semibold text-slate-950">{strategy.summary.total}</p><p className="text-[11px] text-slate-500">总尝试</p></div>
                <div><p className="text-lg font-semibold text-emerald-700">{strategy.summary.submitted}</p><p className="text-[11px] text-slate-500">已提交</p></div>
                <div><p className="text-lg font-semibold text-amber-700">{strategy.summary.claimed}</p><p className="text-[11px] text-slate-500">待核对</p></div>
                <div><p className="text-lg font-semibold text-rose-700">{strategy.summary.rejected}</p><p className="text-[11px] text-slate-500">已拒绝</p></div>
              </div>
              <div className="mt-4 flex items-center gap-2 text-xs text-slate-500"><Clock3 size={14} />日志更新时间：{formatTime(strategy.log.lastModifiedAt)}</div>
            </section>
          ))}
          {loading && !dashboard && <div className="col-span-full rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">正在读取只读审计数据…</div>}
        </div>

        <section className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><div><h2 className="font-semibold text-slate-950">最近订单审计</h2><p className="mt-1 text-xs text-slate-500">按 claim 时间倒序；`claimed` 表示需要人工确认的未最终化记录。</p></div><Database size={18} className="text-slate-400" /></div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-5 py-3 font-medium">时间</th><th className="px-5 py-3 font-medium">策略</th><th className="px-5 py-3 font-medium">事件 / 方向</th><th className="px-5 py-3 font-medium">请求</th><th className="px-5 py-3 font-medium">状态</th><th className="px-5 py-3 font-medium">审计信息</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{(dashboard?.orders ?? []).map((order) => <tr key={`${order.strategyId}-${order.conditionId}`}><td className="whitespace-nowrap px-5 py-3 text-xs text-slate-600">{formatTime(order.claimedAt)}</td><td className="whitespace-nowrap px-5 py-3 text-slate-800">{order.strategyName}<div className="mt-0.5 text-xs text-slate-500">{order.asset}</div></td><td className="max-w-[260px] px-5 py-3"><div className="truncate text-slate-800" title={order.eventSlug}>{order.eventSlug}</div><div className="mt-0.5 text-xs text-slate-500">{order.outcome}</div></td><td className="whitespace-nowrap px-5 py-3 text-slate-700">{order.requestedShares == null ? `$${order.requestedNotionalUsd.toFixed(2)}` : `${order.requestedShares} shares`}<div className="mt-0.5 text-xs text-slate-500">上限 {(order.maxPrice * 100).toFixed(0)}¢</div></td><td className="px-5 py-3"><span className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs font-medium ${statusStyle[order.status]}`}>{order.status === 'submitted' ? <CheckCircle2 size={12} /> : order.status === 'rejected' ? <XCircle size={12} /> : <Clock3 size={12} />}{order.status}</span></td><td className="max-w-[250px] px-5 py-3 text-xs text-slate-600">{order.exchangeOrderId ? <div className="truncate" title={order.exchangeOrderId}>订单：{order.exchangeOrderId}</div> : null}{order.error ? <div className="mt-1 break-words text-rose-700">{order.error}</div> : !order.exchangeOrderId ? '—' : null}</td></tr>)}
                {!loading && (dashboard?.orders.length ?? 0) === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-sm text-slate-500">尚无可显示的订单审计记录。</td></tr>}</tbody>
            </table>
          </div>
        </section>
        {dashboard && <p className="mt-4 text-right text-xs text-slate-400">最后读取：{formatTime(dashboard.updatedAt)} · 每 10 秒自动刷新</p>}
      </div>
    </PCLayout>
  )
}
