'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'

type PollingStatus = {
  enabled: boolean; lastPollAt: string | null; lastSuccessAt: string | null; lastError: string | null
  consecutiveErrors: number; rateLimitedUntil: string | null; activeStationCount: number; lastCandidateCount: number; lastCandidateAt: string | null
}
type RuntimeStatus = { enabled: boolean; startedAt: string | null; lastHeartbeatAt: string | null; lastError: string | null; details?: { polling?: PollingStatus; pollingDisabledByConfig?: boolean; marketFeed?: { snapshotCount?: number } } }
type Execution = { id: number; city_name: string; event_slug: string; bucket_label: string; metar_observed_at: string; observed_ask: number | null; no_ask_cap: number; notional_usd: number; max_spend_usd: number; order_type: string; status: string; reason: string | null; error: string | null; attempted_at: string }

function age(value: string | null | undefined) {
  if (!value) return '--'
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000))
  return seconds < 60 ? `${seconds}s 前` : `${Math.floor(seconds / 60)}m 前`
}
function time(value: string | null | undefined) { return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '--' }
function cents(value: number | null | undefined) { return value == null || !Number.isFinite(value) ? '--' : `${Math.round(value * 100)}c` }
function eventHref(slug: string) { return `https://polymarket.com/event/${slug}` }
function executionClass(status: string) { return status === 'submitted' ? 'bg-emerald-100 text-emerald-800' : status === 'failed' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800' }

export function MetarTraderPageClient() {
  const [status, setStatus] = useState<RuntimeStatus | null>(null)
  const [executions, setExecutions] = useState<Execution[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [statusResponse, executionsResponse] = await Promise.all([fetch('/api/metar-trader/status', { cache: 'no-store' }), fetch('/api/metar-trader/executions?limit=100', { cache: 'no-store' })])
      const statusJson = await statusResponse.json() as RuntimeStatus
      const executionsJson = await executionsResponse.json() as { success: boolean; executions?: Execution[]; error?: string }
      if (!statusResponse.ok || !executionsJson.success) throw new Error(executionsJson.error || '无法加载报文抢跑状态')
      setStatus(statusJson); setExecutions(executionsJson.executions ?? [])
    } catch (cause) { setError(cause instanceof Error ? cause.message : '加载失败') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const polling = status?.details?.polling
  const unhealthy = Boolean(status?.lastError || polling?.lastError || (status?.enabled && status.lastHeartbeatAt && Date.now() - new Date(status.lastHeartbeatAt).getTime() > 30_000))
  const submitted = useMemo(() => executions.filter((item) => item.status === 'submitted').length, [executions])

  return <PCLayout><div className="mx-auto max-w-7xl px-5 py-4">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-xl font-semibold text-gray-950">报文抢跑</h1><p className="mt-1 text-sm text-gray-500">官方 METAR 新报文淘汰温度桶后，按实时 NO ask 执行 FAK。</p></div>
      <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新</button>
    </div>
    {error ? <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}
    {status?.lastError || polling?.lastError ? <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{status?.lastError || polling?.lastError}</div> : null}
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Worker" value={!status?.enabled ? '未运行' : unhealthy ? '异常' : '运行中'} hint={`心跳 ${age(status?.lastHeartbeatAt)}`} tone={unhealthy ? 'red' : status?.enabled ? 'green' : 'gray'} />
      <Stat label="轮询站点" value={`${polling?.activeStationCount ?? 0}`} hint={polling?.rateLimitedUntil ? `429 冷却至 ${time(polling.rateLimitedUntil)}` : `最近成功 ${age(polling?.lastSuccessAt)}`} />
      <Stat label="行情桶" value={`${status?.details?.marketFeed?.snapshotCount ?? 0}`} hint={`最近候选 ${polling?.lastCandidateCount ?? 0} 个`} />
      <Stat label="已提交" value={`${submitted}`} hint={`最近记录 ${executions.length} 条`} tone="green" />
    </section>
    <section className="mt-4 overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className="border-b border-gray-200 px-4 py-3"><h2 className="text-sm font-semibold text-gray-900">执行记录</h2></div>
      <div className="overflow-x-auto"><table className="min-w-[980px] w-full text-left text-xs"><thead className="bg-gray-50 text-gray-500"><tr><th className="px-4 py-3 font-medium">时间</th><th className="px-4 py-3 font-medium">城市 / 桶位</th><th className="px-4 py-3 font-medium">METAR</th><th className="px-4 py-3 font-medium">NO ask / 上限</th><th className="px-4 py-3 font-medium">金额</th><th className="px-4 py-3 font-medium">状态</th><th className="px-4 py-3 font-medium">原因</th></tr></thead><tbody className="divide-y divide-gray-100">{executions.map((item) => <tr key={item.id} className="text-gray-700"><td className="whitespace-nowrap px-4 py-3">{time(item.attempted_at)}</td><td className="px-4 py-3 font-medium text-gray-900"><a className="inline-flex items-center gap-1 hover:text-teal-700" href={eventHref(item.event_slug)} target="_blank" rel="noreferrer">{item.city_name} · {item.bucket_label}<ExternalLink className="h-3 w-3" /></a></td><td className="whitespace-nowrap px-4 py-3">{time(item.metar_observed_at)}</td><td className="whitespace-nowrap px-4 py-3">{cents(item.observed_ask)} / {cents(item.no_ask_cap)}</td><td className="whitespace-nowrap px-4 py-3">${item.notional_usd.toFixed(2)} / {item.order_type}</td><td className="px-4 py-3"><span className={`rounded px-2 py-1 font-medium ${executionClass(item.status)}`}>{item.status}</span></td><td className="max-w-[280px] truncate px-4 py-3 text-gray-500" title={item.error || item.reason || ''}>{item.error || item.reason || '--'}</td></tr>)}{!executions.length ? <tr><td colSpan={7} className="px-4 py-10 text-center text-gray-400">暂无报文抢跑执行记录</td></tr> : null}</tbody></table></div>
    </section>
  </div></PCLayout>
}

function Stat({ label, value, hint, tone = 'gray' }: { label: string; value: string; hint: string; tone?: 'gray' | 'green' | 'red' }) {
  const colors = tone === 'green' ? 'border-emerald-200 bg-emerald-50' : tone === 'red' ? 'border-red-200 bg-red-50' : 'border-gray-200 bg-white'
  return <div className={`rounded-lg border px-4 py-3 ${colors}`}><div className="text-xs text-gray-500">{label}</div><div className="mt-1 text-xl font-semibold text-gray-950">{value}</div><div className="mt-1 text-xs text-gray-500">{hint}</div></div>
}
