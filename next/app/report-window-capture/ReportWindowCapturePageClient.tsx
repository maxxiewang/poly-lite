'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { PCLayout } from '@/components/layout/PCLayout'

type FeedStatus = {
  connected?: boolean; subscribedAssetCount?: number; trackedBucketCount?: number; liveSessionCount?: number
  pendingEventCount?: number; recordedEventCount?: number; droppedEventCount?: number; lastMessageAt?: string | null
  lastOpenAt?: string | null; lastError?: string | null; reconnectCount?: number
}
type RuntimeStatus = { enabled: boolean; startedAt: string | null; lastHeartbeatAt: string | null; lastError: string | null; details?: { disabledByConfig?: boolean; feed?: FeedStatus } }
type Session = {
  id: number; city_name: string; airport_code: string | null; event_slug: string; event_title: string; bucket_label: string; no_asset_id: string
  window_key: string; window_starts_at: string; window_ends_at: string; status: 'running' | 'completed'; trigger_bid: number; trigger_ask: number
  trigger_at: string; event_count: number; dropped_event_count: number; started_at: string; stopped_at: string | null
}
type TradeEvent = { id: number; event_type: 'last_trade_price'; token_side: 'YES' | 'NO'; trade_side: string | null; price: number; size: number; no_best_bid: number | null; no_best_ask: number | null; event_timestamp: string | null; received_at: string; raw_json: string }

function time(value: string | null | undefined) { return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '--' }
function age(value: string | null | undefined) {
  if (!value) return '--'
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1_000))
  return seconds < 60 ? `${seconds}s 前` : `${Math.floor(seconds / 60)}m 前`
}
function cents(value: number | null | undefined) { return value == null || !Number.isFinite(value) ? '--' : `${Math.round(value * 1000) / 10}c` }

export function ReportWindowCapturePageClient() {
  const [status, setStatus] = useState<RuntimeStatus | null>(null)
  const [sessions, setSessions] = useState<Session[]>([])
  const [selected, setSelected] = useState<{ session: Session; events: TradeEvent[] } | null>(null)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cityFilter, setCityFilter] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [statusResponse, sessionsResponse] = await Promise.all([
        fetch('/api/report-window-capture/status', { cache: 'no-store' }),
        fetch('/api/report-window-capture/sessions?limit=100', { cache: 'no-store' }),
      ])
      const statusJson = await statusResponse.json() as RuntimeStatus
      const sessionsJson = await sessionsResponse.json() as { success: boolean; sessions?: Session[]; error?: string }
      if (!statusResponse.ok || !sessionsJson.success) throw new Error(sessionsJson.error || '无法加载盘口录制')
      setStatus(statusJson)
      setSessions(sessionsJson.sessions ?? [])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  const select = useCallback(async (session: Session) => {
    setDetailLoading(true)
    try {
      const response = await fetch(`/api/report-window-capture/sessions/${session.id}`, { cache: 'no-store' })
      const json = await response.json() as { success: boolean; session?: Session; events?: TradeEvent[]; error?: string }
      if (!response.ok || !json.success || !json.session) throw new Error(json.error || '无法加载录制详情')
      setSelected({ session: json.session, events: json.events ?? [] })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '加载详情失败')
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])
  const feed = status?.details?.feed
  const unhealthy = Boolean(status?.lastError || feed?.lastError || (status?.enabled && status.lastHeartbeatAt && Date.now() - new Date(status.lastHeartbeatAt).getTime() > 30_000))
  const selectedNotional = useMemo(() => selected?.events.reduce((sum, item) => sum + item.price * item.size, 0) ?? 0, [selected])
  const cities = useMemo(() => Array.from(new Set(sessions.map((session) => session.city_name))).sort((left, right) => left.localeCompare(right)), [sessions])
  const filteredSessions = useMemo(() => cityFilter ? sessions.filter((session) => session.city_name === cityFilter) : sessions, [cityFilter, sessions])

  return <PCLayout><div className="mx-auto max-w-7xl px-5 py-4">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-xl font-semibold text-gray-950">盘口录制</h1><p className="mt-1 text-sm text-gray-500">仅在城市报时前后 5 分钟内，按闪崩同口径选出的有效最低档满足 NO bid/ask 80c-98c 时开始录制全部真实成交；启动后持续至窗口结束。</p></div>
      <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新</button>
    </div>
    {error ? <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}
    {status?.lastError || feed?.lastError ? <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{status?.lastError || feed?.lastError}</div> : null}
    <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Stat label="Worker" value={!status?.enabled ? '未运行' : unhealthy ? '异常' : '运行中'} hint={`心跳 ${age(status?.lastHeartbeatAt)}`} tone={unhealthy ? 'red' : status?.enabled ? 'green' : 'gray'} />
      <Stat label="行情 WS" value={feed?.connected ? '已连接' : '未连接'} hint={feed?.lastError || `消息 ${age(feed?.lastMessageAt)}`} tone={feed?.connected ? 'green' : feed?.lastError ? 'red' : 'gray'} />
      <Stat label="跟踪桶位" value={`${feed?.trackedBucketCount ?? 0}`} hint={`订阅资产 ${feed?.subscribedAssetCount ?? 0}`} />
      <Stat label="进行中录制" value={`${feed?.liveSessionCount ?? 0}`} hint="窗口结束后自动关闭" tone={(feed?.liveSessionCount ?? 0) > 0 ? 'green' : 'gray'} />
      <Stat label="本次写入成交" value={`${feed?.recordedEventCount ?? 0}`} hint={`丢弃上限 ${feed?.droppedEventCount ?? 0}`} />
    </section>
    <section className="mt-4 overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3"><div><h2 className="text-sm font-semibold text-gray-900">录制 Session</h2><p className="mt-1 text-xs text-gray-500">触发价只用于说明录制为什么开始；录制内容为之后收到的 YES 与 NO `last_trade_price` 成交。</p></div><div className="flex items-center gap-3"><label className="flex items-center gap-2 text-xs text-gray-600">城市<select value={cityFilter} onChange={(event) => setCityFilter(event.target.value)} className="h-8 min-w-32 rounded-md border border-gray-200 bg-white px-2 text-xs text-gray-800 outline-none focus:border-teal-500"><option value="">全部城市</option>{cities.map((city) => <option key={city} value={city}>{city}</option>)}</select></label><span className="text-xs text-gray-500">{filteredSessions.length}/{sessions.length} 条 · 保留 30 天</span></div></div>
      <div className="overflow-x-auto"><table className="min-w-[1040px] w-full text-left text-xs"><thead className="bg-gray-50 text-gray-500"><tr><th className="px-4 py-3 font-medium">开始</th><th className="px-4 py-3 font-medium">城市 / 桶位</th><th className="px-4 py-3 font-medium">报时窗口</th><th className="px-4 py-3 font-medium">触发 NO bid / ask</th><th className="px-4 py-3 font-medium">成交</th><th className="px-4 py-3 font-medium">状态</th><th className="px-4 py-3 font-medium"></th></tr></thead><tbody className="divide-y divide-gray-100">{filteredSessions.map((session) => <tr key={session.id} className={`text-gray-700 ${selected?.session.id === session.id ? 'bg-teal-50/70' : ''}`}><td className="whitespace-nowrap px-4 py-3">{time(session.started_at)}</td><td className="px-4 py-3"><a href={`https://polymarket.com/event/${session.event_slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-gray-900 hover:text-teal-700">{session.city_name} · {session.bucket_label}<ExternalLink className="h-3 w-3" /></a><div className="mt-1 text-gray-500">{session.airport_code || '--'}</div></td><td className="whitespace-nowrap px-4 py-3">{time(session.window_starts_at)} - {time(session.window_ends_at)}</td><td className="whitespace-nowrap px-4 py-3">{cents(session.trigger_bid)} / {cents(session.trigger_ask)}</td><td className="whitespace-nowrap px-4 py-3">{session.event_count}{session.dropped_event_count ? <span className="ml-1 text-amber-700">(+{session.dropped_event_count} 未存)</span> : null}</td><td className="px-4 py-3"><span className={`rounded px-2 py-1 font-medium ${session.status === 'running' ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-700'}`}>{session.status === 'running' ? '录制中' : '已结束'}</span></td><td className="px-4 py-3"><button type="button" onClick={() => void select(session)} disabled={detailLoading} className="rounded border border-gray-200 bg-white px-2 py-1 font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">查看</button></td></tr>)}{!filteredSessions.length ? <tr><td colSpan={7} className="px-4 py-12 text-center text-gray-400">{sessions.length ? '该城市暂无录制 Session' : '尚未有符合门槛的桶位进入录制'}</td></tr> : null}</tbody></table></div>
    </section>
    {selected ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-label="成交明细" onClick={() => setSelected(null)}><section className="flex max-h-[calc(100vh-2rem)] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl" onClick={(event) => event.stopPropagation()}><div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-5 py-4"><div><h2 className="text-base font-semibold text-gray-900">成交明细 · {selected.session.city_name} / {selected.session.bucket_label}</h2><p className="mt-1 text-xs text-gray-500">{selected.events.length} 笔成交，合计名义额约 ${selectedNotional.toFixed(2)}。盘口 bid/ask 为收到该成交事件时的本地缓存顶层价。</p></div><button type="button" onClick={() => setSelected(null)} className="rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">关闭</button></div><div className="min-h-0 overflow-auto"><table className="min-w-[1040px] w-full text-left text-xs"><thead className="sticky top-0 z-10 bg-gray-50 text-gray-500"><tr><th className="px-4 py-3 font-medium">收到</th><th className="px-4 py-3 font-medium">成交时间</th><th className="px-4 py-3 font-medium">token</th><th className="px-4 py-3 font-medium">方向</th><th className="px-4 py-3 font-medium">成交价</th><th className="px-4 py-3 font-medium">份额</th><th className="px-4 py-3 font-medium">金额</th><th className="px-4 py-3 font-medium">当时 NO bid / ask</th><th className="px-4 py-3 font-medium">raw</th></tr></thead><tbody className="divide-y divide-gray-100">{selected.events.map((event) => <tr key={event.id} className="text-gray-700"><td className="whitespace-nowrap px-4 py-2.5">{time(event.received_at)}</td><td className="whitespace-nowrap px-4 py-2.5">{time(event.event_timestamp)}</td><td className={`px-4 py-2.5 font-semibold ${event.token_side === 'YES' ? 'text-emerald-700' : 'text-rose-700'}`}>{event.token_side}</td><td className="px-4 py-2.5">{event.trade_side || '--'}</td><td className="px-4 py-2.5 font-medium text-gray-900">{cents(event.price)}</td><td className="px-4 py-2.5">{event.size.toFixed(2)}</td><td className="px-4 py-2.5">${(event.price * event.size).toFixed(2)}</td><td className="px-4 py-2.5">{cents(event.no_best_bid)} / {cents(event.no_best_ask)}</td><td className="px-4 py-2.5"><details><summary className="cursor-pointer text-gray-500 hover:text-gray-900">查看</summary><pre className="mt-2 max-w-[360px] overflow-x-auto whitespace-pre-wrap rounded bg-gray-50 p-2 text-[10px] text-gray-600">{event.raw_json}</pre></details></td></tr>)}{!selected.events.length ? <tr><td colSpan={9} className="px-4 py-10 text-center text-gray-400">本窗口内没有该桶位的真实成交</td></tr> : null}</tbody></table></div></section></div> : null}
  </div></PCLayout>
}

function Stat({ label, value, hint, tone = 'gray' }: { label: string; value: string; hint: string; tone?: 'gray' | 'green' | 'red' }) {
  const colors = tone === 'green' ? 'border-emerald-200 bg-emerald-50' : tone === 'red' ? 'border-red-200 bg-red-50' : 'border-gray-200 bg-white'
  return <div className={`rounded-lg border px-4 py-3 ${colors}`}><div className="text-xs text-gray-500">{label}</div><div className="mt-1 text-xl font-semibold text-gray-950">{value}</div><div className="mt-1 text-xs text-gray-500">{hint}</div></div>
}
