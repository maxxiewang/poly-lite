'use client'

import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'

type Status = { enabled: boolean; startedAt: string | null; lastHeartbeatAt: string | null; lastError: string | null; details?: { sourceWallet?: string; pollIntervalMs?: number; lastPollAt?: string | null; lastSuccessAt?: string | null; lastHttpStatus?: number | null; lastLatencyMs?: number | null; lastSeenTimestamp?: number | null; baselineAt?: string | null; baselineActivityCount?: number | null; detectedBuyCount?: number; claimedOrderCount?: number } }
type Order = { id: number; event_key: string; source_wallet: string; source_transaction_hash: string | null; source_timestamp: number | null; event_slug: string | null; market_slug: string | null; asset_id: string; outcome: string | null; title: string | null; target_price: number | null; target_size: number | null; target_usdc_size: number | null; amount_usd: number; max_spend_usd: number; status: 'pending' | 'submitted' | 'failed' | 'skipped'; reason: string | null; error: string | null; detected_at: string; updated_at: string }
function time(value: string | null | undefined) { return value ? new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }) : '--' }
function age(value: string | null | undefined) { if (!value) return '--'; const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000)); return seconds < 60 ? `${seconds}s 前` : `${Math.floor(seconds / 60)}m 前` }
function statusText(status: Order['status']) { return ({ pending: '提交中', submitted: '已提交', failed: '提交失败', skipped: '已跳过' } as const)[status] }
function statusClass(status: Order['status']) { return ({ pending: 'bg-amber-100 text-amber-800', submitted: 'bg-emerald-100 text-emerald-800', failed: 'bg-rose-100 text-rose-800', skipped: 'bg-gray-100 text-gray-700' } as const)[status] }

export function CopyTradePageClient() {
  const [status, setStatus] = useState<Status | null>(null)
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [statusResponse, ordersResponse] = await Promise.all([fetch('/api/copy-trade/status', { cache: 'no-store' }), fetch('/api/copy-trade/orders?limit=100', { cache: 'no-store' })])
      const statusJson = await statusResponse.json() as Status
      const ordersJson = await ordersResponse.json() as { success: boolean; orders?: Order[]; error?: string }
      if (!statusResponse.ok || !ordersResponse.ok || !ordersJson.success) throw new Error(ordersJson.error || '无法加载钱包跟单状态')
      setStatus(statusJson); setOrders(ordersJson.orders ?? [])
    } catch (cause) { setError(cause instanceof Error ? cause.message : '加载失败') } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { const timer = setInterval(() => void load(), 3_000); return () => clearInterval(timer) }, [load])
  const details = status?.details
  const unhealthy = Boolean(status?.lastError || (status?.enabled && status.lastHeartbeatAt && Date.now() - new Date(status.lastHeartbeatAt).getTime() > 10_000))
  return <PCLayout><div className="mx-auto max-w-7xl px-5 py-4">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-semibold text-gray-950">钱包跟单</h1><p className="mt-1 text-sm text-gray-500">仅监听目标钱包的 BUY 成交；每个 eventSlug 使用数据库唯一锁，只会提交一次 $1.00 FAK，最多支出 $1.05。</p></div><button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新</button></div>
    {error || status?.lastError ? <div className="mb-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error || status?.lastError}</div> : null}
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><Card label="Worker" value={!status?.enabled ? '未启用' : unhealthy ? '异常' : '运行中'} hint={`心跳 ${age(status?.lastHeartbeatAt)}`} tone={unhealthy ? 'red' : status?.enabled ? 'green' : 'gray'} /><Card label="轮询" value={details?.pollIntervalMs ? `${details.pollIntervalMs}ms` : '--'} hint={`最近成功 ${age(details?.lastSuccessAt)}`} /><Card label="目标钱包" value={details?.sourceWallet ? `${details.sourceWallet.slice(0, 8)}…${details.sourceWallet.slice(-4)}` : '--'} hint={`最近响应 ${details?.lastLatencyMs ?? '--'}ms · HTTP ${details?.lastHttpStatus ?? '--'}`} /><Card label="已发现 BUY" value={String(details?.detectedBuyCount ?? 0)} hint={`启动基线 ${details?.baselineActivityCount ?? '--'} 条`} /><Card label="已占用事件" value={String(details?.claimedOrderCount ?? 0)} hint="同一事件不会重复下单" /></section>
    <section className="mt-4 overflow-hidden rounded-lg border border-gray-200 bg-white"><div className="border-b border-gray-200 px-4 py-3"><h2 className="text-sm font-semibold text-gray-900">FAK 跟单记录</h2><p className="mt-1 text-xs text-gray-500">“已提交”表示 SDK 已接受 FAK 请求；最终成交状态应以账户 User Channel 或订单查询为准。</p></div><div className="overflow-x-auto"><table className="min-w-[1180px] w-full text-left text-xs"><thead className="bg-gray-50 text-gray-500"><tr><th className="px-3 py-2.5 font-medium">检测时间</th><th className="px-3 py-2.5 font-medium">目标交易</th><th className="px-3 py-2.5 font-medium">事件 / 结果</th><th className="px-3 py-2.5 font-medium">目标 BUY</th><th className="px-3 py-2.5 font-medium">本次 FAK</th><th className="px-3 py-2.5 font-medium">状态</th><th className="px-3 py-2.5 font-medium">结果</th></tr></thead><tbody className="divide-y divide-gray-100">{orders.map((order) => <tr key={order.id} className="text-gray-700"><td className="whitespace-nowrap px-3 py-2.5">{time(order.detected_at)}</td><td className="px-3 py-2.5 font-mono text-[11px]">{order.source_transaction_hash ? `${order.source_transaction_hash.slice(0, 10)}…` : '--'}</td><td className="max-w-[310px] px-3 py-2.5">{order.event_slug ? <a href={`https://polymarket.com/event/${order.event_slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-gray-900 hover:text-teal-700">{order.title || order.event_slug}<ExternalLink className="h-3 w-3 shrink-0" /></a> : order.title || '--'}<div className="mt-1 text-gray-500">{order.outcome || '--'}</div></td><td className="whitespace-nowrap px-3 py-2.5">{order.target_price == null ? '--' : `${(order.target_price * 100).toFixed(1)}c`} · ${order.target_usdc_size?.toFixed(2) ?? '--'}</td><td className="whitespace-nowrap px-3 py-2.5">${order.amount_usd.toFixed(2)} / 上限 ${order.max_spend_usd.toFixed(2)}</td><td className="px-3 py-2.5"><span className={`rounded px-2 py-1 font-medium ${statusClass(order.status)}`}>{statusText(order.status)}</span></td><td className="max-w-[280px] truncate px-3 py-2.5 text-gray-500" title={order.error || order.reason || ''}>{order.error || order.reason || '--'}</td></tr>)}{!orders.length ? <tr><td colSpan={7} className="px-3 py-12 text-center text-gray-400">启动后将先建立当前活动基线；之后发现新的 BUY 才会显示在这里。</td></tr> : null}</tbody></table></div></section>
  </div></PCLayout>
}
function Card({ label, value, hint, tone = 'gray' }: { label: string; value: string; hint: string; tone?: 'gray' | 'green' | 'red' }) { const color = ({ gray: 'border-gray-200 bg-white', green: 'border-emerald-200 bg-emerald-50', red: 'border-rose-200 bg-rose-50' } as const)[tone]; return <div className={`rounded-lg border px-4 py-3 ${color}`}><div className="text-xs text-gray-500">{label}</div><div className="mt-1 truncate text-xl font-semibold text-gray-950">{value}</div><div className="mt-1 truncate text-xs text-gray-500">{hint}</div></div> }
