'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'

type PollingStatus = {
  enabled: boolean; lastPollAt: string | null; lastSuccessAt: string | null; lastError: string | null
  consecutiveErrors: number; rateLimitedUntil: string | null; activeStationCount: number; lastCandidateCount: number; lastCandidateAt: string | null
}
type SkyviewerStatus = { enabled: boolean; connected: boolean; subscribedIcaos: string[]; lastMessageAt: string | null; lastError: string | null; reconnectCount: number }
type SkyviewerConsumption = { lastConsumedAt: string | null; received: number; evaluated: number; candidates: number; ignored: { missingMarket: number; missingBaseline: number; outsideWindow: number; completedWindow: number } }
type MarketFeedStatus = { connected?: boolean; subscribedAssetCount?: number; lastOpenAt?: string | null; lastMessageAt?: string | null; lastCloseAt?: string | null; lastError?: string | null; reconnectCount?: number; snapshotCount?: number }
type RuntimeStatus = { enabled: boolean; startedAt: string | null; lastHeartbeatAt: string | null; lastError: string | null; details?: { polling?: PollingStatus; pollingDisabledByConfig?: boolean; marketFeed?: MarketFeedStatus; skyviewer?: SkyviewerStatus; skyviewerConsumption?: SkyviewerConsumption } }
type Execution = { id: number; city_name: string; event_slug: string; bucket_label: string; metar_observed_at: string; observed_ask: number | null; no_ask_cap: number; notional_usd: number; max_spend_usd: number; order_type: string; status: string; reason: string | null; error: string | null; attempted_at: string }
type SourceEvent = { id: number; source: string; icao: string; observed_at: string; arrived_at: string | null; raw_metar: string; received_at: string; consumption_status: string | null; consumption_detail: string | null }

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
  const [sourceEvents, setSourceEvents] = useState<SourceEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [statusResponse, executionsResponse, sourceEventsResponse] = await Promise.all([fetch('/api/metar-trader/status', { cache: 'no-store' }), fetch('/api/metar-trader/executions?limit=100', { cache: 'no-store' }), fetch('/api/metar-trader/source-events?limit=40', { cache: 'no-store' })])
      const statusJson = await statusResponse.json() as RuntimeStatus
      const executionsJson = await executionsResponse.json() as { success: boolean; executions?: Execution[]; error?: string }
      const sourceEventsJson = await sourceEventsResponse.json() as { success: boolean; events?: SourceEvent[]; error?: string }
      if (!statusResponse.ok || !executionsJson.success || !sourceEventsJson.success) throw new Error(executionsJson.error || sourceEventsJson.error || '无法加载报文抢跑状态')
      setStatus(statusJson); setExecutions(executionsJson.executions ?? []); setSourceEvents(sourceEventsJson.events ?? [])
    } catch (cause) { setError(cause instanceof Error ? cause.message : '加载失败') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const polling = status?.details?.polling
  const skyviewer = status?.details?.skyviewer
  const marketFeed = status?.details?.marketFeed
  const consumption = status?.details?.skyviewerConsumption
  const unhealthy = Boolean(status?.lastError || polling?.lastError || marketFeed?.lastError || (status?.enabled && status.lastHeartbeatAt && Date.now() - new Date(status.lastHeartbeatAt).getTime() > 30_000))
  const submitted = useMemo(() => executions.filter((item) => item.status === 'submitted').length, [executions])

  return <PCLayout><div className="mx-auto max-w-7xl px-5 py-4">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-xl font-semibold text-gray-950">报文抢跑</h1><p className="mt-1 text-sm text-gray-500">官方 METAR 新报文淘汰温度桶后，按实时 NO ask 执行 FAK。</p></div>
      <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新</button>
    </div>
    {error ? <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}
    {status?.lastError || polling?.lastError || marketFeed?.lastError ? <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{status?.lastError || polling?.lastError || marketFeed?.lastError}</div> : null}
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Stat label="Worker" value={!status?.enabled ? '未运行' : unhealthy ? '异常' : '运行中'} hint={`心跳 ${age(status?.lastHeartbeatAt)}`} tone={unhealthy ? 'red' : status?.enabled ? 'green' : 'gray'} />
      <Stat label="Skyviewer" value={!skyviewer?.enabled ? '未配置' : skyviewer.connected ? '已连接' : '未连接'} hint={skyviewer?.lastError || `报文 ${age(skyviewer?.lastMessageAt)}`} tone={skyviewer?.connected ? 'green' : skyviewer?.lastError ? 'red' : 'gray'} />
      <Stat label="轮询站点" value={`${polling?.activeStationCount ?? 0}`} hint={polling?.rateLimitedUntil ? `429 冷却至 ${time(polling.rateLimitedUntil)}` : `最近成功 ${age(polling?.lastSuccessAt)}`} />
      <Stat label="行情 WS" value={marketFeed?.connected ? '已连接' : '未连接'} hint={`桶 ${marketFeed?.snapshotCount ?? 0}，资产 ${marketFeed?.subscribedAssetCount ?? 0}，消息 ${age(marketFeed?.lastMessageAt)}`} tone={marketFeed?.connected ? 'green' : marketFeed?.lastError ? 'red' : 'gray'} />
      <Stat label="已提交" value={`${submitted}`} hint={`最近记录 ${executions.length} 条`} tone="green" />
    </section>
    <section className="mt-4 rounded-lg border border-gray-200 bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 px-4 py-3"><div><h2 className="text-sm font-semibold text-gray-900">Skyviewer Fast METAR</h2><p className="mt-1 text-xs text-gray-500">中国机场实时 raw METAR 推送。到达、消费和下单结果分别记录。</p></div><span className={`rounded px-2 py-1 text-xs font-medium ${skyviewer?.connected ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-700'}`}>{skyviewer?.connected ? 'WebSocket 已连接' : 'WebSocket 未连接'}</span></div>
      <div className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]"><Info label="订阅 ICAO" value={skyviewer?.subscribedIcaos?.join(' · ') || '--'} /><Info label="最近报文到达" value={time(skyviewer?.lastMessageAt)} hint={`重连 ${skyviewer?.reconnectCount ?? 0} 次`} /><Info label="最近消费结果" value={consumption ? `评估 ${consumption.evaluated} / 候选 ${consumption.candidates}` : '--'} hint={consumption ? `窗口外 ${consumption.ignored.outsideWindow}，已完成 ${consumption.ignored.completedWindow}` : undefined} /></div>
      <div className="border-t border-gray-100 px-4 py-3"><h3 className="mb-2 text-xs font-semibold text-gray-700">最近到达与消费</h3><div className="overflow-x-auto"><table className="min-w-[980px] w-full text-left text-xs"><thead className="bg-gray-50 text-gray-500"><tr><th className="px-3 py-2 font-medium">接收时间</th><th className="px-3 py-2 font-medium">ICAO</th><th className="px-3 py-2 font-medium">报文时间</th><th className="px-3 py-2 font-medium">消费结果</th><th className="px-3 py-2 font-medium">raw METAR</th></tr></thead><tbody className="divide-y divide-gray-100">{sourceEvents.map((item) => <tr key={item.id} className="text-gray-700"><td className="whitespace-nowrap px-3 py-2">{time(item.received_at)}</td><td className="px-3 py-2 font-semibold text-gray-900">{item.icao}</td><td className="whitespace-nowrap px-3 py-2">{time(item.observed_at)}</td><td className="px-3 py-2"><span className={`rounded px-2 py-1 font-medium ${item.consumption_status === 'evaluated' ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-700'}`}>{item.consumption_status === 'evaluated' ? '已评估' : item.consumption_status === 'ignored' ? '未参与' : '待处理'}</span><span className="ml-2 text-gray-500">{item.consumption_detail?.split(';')[0] ?? '--'}</span></td><td className="max-w-[460px] truncate px-3 py-2 font-mono text-[11px] text-gray-500" title={item.raw_metar}>{item.raw_metar}</td></tr>)}{!sourceEvents.length ? <tr><td colSpan={5} className="px-3 py-8 text-center text-gray-400">尚未收到 Skyviewer 报文</td></tr> : null}</tbody></table></div></div>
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

function Info({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="min-w-0 rounded-md bg-gray-50 px-3 py-2"><div className="text-[11px] text-gray-500">{label}</div><div className="mt-1 break-words text-sm font-semibold text-gray-900">{value}</div>{hint ? <div className="mt-1 text-xs text-gray-500">{hint}</div> : null}</div>
}
