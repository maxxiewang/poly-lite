'use client'

import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'

type Status = { enabled: boolean; lastHeartbeatAt: string | null; lastError: string | null; details?: { sourceWallet?: string; pollIntervalMs?: number; lastSuccessAt?: string | null; lastLatencyMs?: number | null; detectedBuyCount?: number; claimedOrderCount?: number } }
type Order = { id: number; source_transaction_hash: string | null; event_slug: string | null; title: string | null; outcome: string | null; target_price: number | null; target_usdc_size: number | null; amount_usd: number; max_spend_usd: number; status: 'pending' | 'submitted' | 'failed' | 'skipped'; error: string | null; reason: string | null; detected_at: string }
function time(value: string | null) { return value ? new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }) : '--' }
function age(value: string | null) { if (!value) return '--'; const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000)); return seconds < 60 ? `${seconds}s 前` : `${Math.floor(seconds / 60)}m 前` }
function statusStyle(value: Order['status']) { return ({ pending: 'bg-amber-100 text-amber-800', submitted: 'bg-emerald-100 text-emerald-800', failed: 'bg-rose-100 text-rose-800', skipped: 'bg-gray-100 text-gray-700' } as const)[value] }
function statusText(value: Order['status']) { return ({ pending: '提交中', submitted: '已提交', failed: '失败', skipped: '跳过' } as const)[value] }

export default function CopyTradeMobilePage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [statusResponse, ordersResponse] = await Promise.all([fetch('/api/copy-trade/status', { cache: 'no-store' }), fetch('/api/copy-trade/orders?limit=50', { cache: 'no-store' })])
      const statusJson = await statusResponse.json() as Status
      const ordersJson = await ordersResponse.json() as { success: boolean; orders?: Order[]; error?: string }
      if (!statusResponse.ok || !ordersResponse.ok || !ordersJson.success) throw new Error(ordersJson.error || '无法加载跟单状态')
      setStatus(statusJson); setOrders(ordersJson.orders ?? [])
    } catch (cause) { setError(cause instanceof Error ? cause.message : '加载失败') } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const details = status?.details
  return <div className="min-h-full bg-slate-50 px-3 py-4 pb-20">
    <div className="mb-4 flex items-start justify-between gap-3"><div><h1 className="text-xl font-bold text-slate-950">钱包跟单</h1><p className="mt-1 text-xs leading-5 text-slate-500">仅跟目标钱包 BUY；每个事件仅提交一次 FAK。</p></div><button type="button" onClick={() => void load()} disabled={loading} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 disabled:opacity-60"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新</button></div>
    {error || status?.lastError ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">{error || status?.lastError}</div> : null}
    <section className="grid grid-cols-2 gap-2"><Metric label="Worker" value={status?.enabled ? '运行中' : '未启用'} hint={`心跳 ${age(status?.lastHeartbeatAt ?? null)}`} /><Metric label="轮询" value={details?.pollIntervalMs ? `${details.pollIntervalMs}ms` : '--'} hint={`成功 ${age(details?.lastSuccessAt ?? null)}`} /><Metric label="已发现 BUY" value={String(details?.detectedBuyCount ?? 0)} hint="本次启动以来" /><Metric label="已占用事件" value={String(details?.claimedOrderCount ?? 0)} hint={`延迟 ${details?.lastLatencyMs ?? '--'}ms`} /></section>
    <section className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white"><div className="border-b border-slate-100 px-3 py-3"><h2 className="text-sm font-semibold text-slate-900">FAK 跟单记录</h2><p className="mt-1 text-[11px] text-slate-500">“已提交”代表请求已接受，非最终成交确认。</p></div><div className="divide-y divide-slate-100">{orders.map((order) => <article key={order.id} className="p-3"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate text-sm font-medium text-slate-900">{order.event_slug ? <a className="inline-flex items-center gap-1 hover:text-teal-700" href={`https://polymarket.com/event/${order.event_slug}`} target="_blank" rel="noreferrer">{order.title || order.event_slug}<ExternalLink className="h-3 w-3 shrink-0" /></a> : order.title || '--'}</div><div className="mt-1 text-xs text-slate-500">{order.outcome || '--'} · {time(order.detected_at)}</div></div><span className={`shrink-0 rounded px-2 py-1 text-xs font-medium ${statusStyle(order.status)}`}>{statusText(order.status)}</span></div><div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600"><span>目标 {order.target_price == null ? '--' : `${(order.target_price * 100).toFixed(1)}c`} · ${order.target_usdc_size?.toFixed(2) ?? '--'}</span><span>FAK ${order.amount_usd.toFixed(2)} / ${order.max_spend_usd.toFixed(2)}</span></div>{order.error ? <div className="mt-2 break-words text-xs text-rose-700">{order.error}</div> : null}</article>)}{!orders.length ? <div className="px-4 py-10 text-center text-sm text-slate-400">暂无新目标 BUY 记录</div> : null}</div></section>
  </div>
}
function Metric({ label, value, hint }: { label: string; value: string; hint: string }) { return <div className="rounded-xl border border-slate-200 bg-white p-3"><div className="text-[11px] text-slate-500">{label}</div><div className="mt-1 text-lg font-semibold text-slate-950">{value}</div><div className="mt-1 truncate text-[11px] text-slate-500">{hint}</div></div> }
