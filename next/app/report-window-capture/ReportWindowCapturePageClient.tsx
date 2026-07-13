'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, LineChart, RefreshCw } from 'lucide-react'
import { useWeatherCities } from '@/app/weather-analysis/useWeatherCities'
import { WeatherEvidenceDialog } from '@/app/focus-weather/components/WeatherEvidenceDialog'
import { formatLocalDate, formatLocalTime, getFormattedDateForUrl } from '@/app/weatherlist/helpers'
import type { City } from '@/app/weatherlist/types'
import { PCLayout } from '@/components/layout/PCLayout'
import { REPORT_WINDOW_BY_ICAO } from '@/services/market-data/report-window-config'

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
type TradeFollowOrder = {
  id: number; city_name: string; airport_code: string | null; event_slug: string; bucket_label: string; window_key: string
  trigger_trade_price: number; trigger_trade_size: number; trigger_trade_notional: number; observed_no_ask: number | null
  no_ask_cap: number; notional_usd: number; max_spend_usd: number; status: 'pending' | 'skipped' | 'submitted' | 'failed'
  order_type: 'FAK' | 'GTD'; limit_price: number | null; share_size: number | null; expiration: number | null; cancel_after_ms: number | null
  cancel_status: 'pending' | 'requested' | 'failed' | null; cancel_error: string | null
  reason: string | null; error: string | null; response_json: string | null; attempted_at: string; completed_at: string | null
}

function time(value: string | null | undefined) { return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '--' }
function age(value: string | null | undefined) {
  if (!value) return '--'
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1_000))
  return seconds < 60 ? `${seconds}s 前` : `${Math.floor(seconds / 60)}m 前`
}
function cents(value: number | null | undefined) { return value == null || !Number.isFinite(value) ? '--' : `${Math.round(value * 1000) / 10}c` }
function followStatus(status: TradeFollowOrder['status']) { return ({ pending: '提交中', skipped: '跳过', submitted: '已下单', failed: '下单失败' } as const)[status] }
function followStatusClass(status: TradeFollowOrder['status']) { return ({ pending: 'bg-blue-100 text-blue-700', skipped: 'bg-gray-100 text-gray-700', submitted: 'bg-emerald-100 text-emerald-700', failed: 'bg-rose-100 text-rose-700' } as const)[status] }
function followReasonText(reason: string | null) {
  const labels: Record<string, string> = {
    trade_follow_after_real_order_window: '已超过报时后 2 分钟实盘期限',
    trade_follow_real_order_disabled: '实盘开关未开启，仅记录',
    current_no_bid_or_ask_missing: '当前 NO bid 或 ask 缺失，无法计算 mid',
    current_no_ask_invalid: '当前 NO ask 无效',
    trade_follow_fak_config_invalid: 'FAK 下单配置无效',
    trade_follow_gtd_config_invalid: 'GTD 挂单配置无效',
    place_report_window_trade_follow_fak_ok: 'FAK 下单请求已接受',
    place_report_window_trade_follow_fak_failed: 'FAK 下单失败',
    place_report_window_trade_follow_gtd_ok: 'GTD 挂单请求已接受',
    place_report_window_trade_follow_gtd_failed: 'GTD 挂单失败',
    gtd_cancel_requested: 'GTD 撤单请求已发送',
    gtd_cancel_failed: 'GTD 撤单失败',
  }
  return reason ? labels[reason] ?? reason : '--'
}

function cityReportWindowText(city: City) {
  return reportWindowTextForAirport(city.airportCode)
}

function reportWindowTextForAirport(airportCode: string | null | undefined) {
  const normalizedCode = airportCode?.toUpperCase()
  const rule = normalizedCode ? REPORT_WINDOW_BY_ICAO[normalizedCode] : undefined
  if (!normalizedCode || !rule) return '--'
  return `${normalizedCode} · UTC ${rule.reportMinutes.map((minute) => `HH:${String(minute).padStart(2, '0')}`).join('/')}`
}

function useCityTimeClocks(cities: City[]) {
  const [currentTimes, setCurrentTimes] = useState<Record<number, string>>({})
  const [currentDates, setCurrentDates] = useState<Record<number, string>>({})
  const [todayUrlDate, setTodayUrlDate] = useState('')

  useEffect(() => {
    const update = () => {
      const times: Record<number, string> = {}
      const dates: Record<number, string> = {}
      cities.forEach((city) => {
        times[city.id] = formatLocalTime(city.timezone)
        dates[city.id] = formatLocalDate(city.timezone)
      })
      setCurrentTimes(times)
      setCurrentDates(dates)
      setTodayUrlDate(getFormattedDateForUrl())
    }
    update()
    const interval = setInterval(update, 1_000)
    return () => clearInterval(interval)
  }, [cities])

  return { currentTimes, currentDates, todayUrlDate }
}

export function ReportWindowCapturePageClient() {
  const [status, setStatus] = useState<RuntimeStatus | null>(null)
  const [sessions, setSessions] = useState<Session[]>([])
  const [tradeFollowOrders, setTradeFollowOrders] = useState<TradeFollowOrder[]>([])
  const [selected, setSelected] = useState<{ session: Session; events: TradeEvent[] } | null>(null)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cityFilter, setCityFilter] = useState('')
  const [cityTimeDialogOpen, setCityTimeDialogOpen] = useState(false)
  const [tradeFollowDialogOpen, setTradeFollowDialogOpen] = useState(false)
  const [weatherEvidenceCity, setWeatherEvidenceCity] = useState<City | null>(null)
  const { cities: cityTimeList } = useWeatherCities()
  const { currentDates, currentTimes, todayUrlDate } = useCityTimeClocks(cityTimeList)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [statusResponse, sessionsResponse, tradeFollowOrdersResponse] = await Promise.all([
        fetch('/api/report-window-capture/status', { cache: 'no-store' }),
        fetch('/api/report-window-capture/sessions?limit=100', { cache: 'no-store' }),
        fetch('/api/report-window-capture/trade-follow-orders?limit=100', { cache: 'no-store' }),
      ])
      const statusJson = await statusResponse.json() as RuntimeStatus
      const sessionsJson = await sessionsResponse.json() as { success: boolean; sessions?: Session[]; error?: string }
      const tradeFollowOrdersJson = await tradeFollowOrdersResponse.json() as { success: boolean; orders?: TradeFollowOrder[]; error?: string }
      if (!statusResponse.ok || !sessionsJson.success || !tradeFollowOrdersResponse.ok || !tradeFollowOrdersJson.success) throw new Error(sessionsJson.error || tradeFollowOrdersJson.error || '无法加载盘口录制')
      setStatus(statusJson)
      setSessions(sessionsJson.sessions ?? [])
      setTradeFollowOrders(tradeFollowOrdersJson.orders ?? [])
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

  const openWeatherEvidence = useCallback((session: Session) => {
    const airportCode = session.airport_code?.toUpperCase()
    const city = cityTimeList.find((item) => item.airportCode?.toUpperCase() === airportCode)
      ?? cityTimeList.find((item) => item.nameEn === session.city_name)
    if (!city) {
      setError(`未找到 ${session.city_name} 的城市配置`)
      return
    }
    setWeatherEvidenceCity(city)
  }, [cityTimeList])

  useEffect(() => { void load() }, [load])
  const feed = status?.details?.feed
  const unhealthy = Boolean(status?.lastError || feed?.lastError || (status?.enabled && status.lastHeartbeatAt && Date.now() - new Date(status.lastHeartbeatAt).getTime() > 30_000))
  const selectedNotional = useMemo(() => selected?.events.reduce((sum, item) => sum + item.price * item.size, 0) ?? 0, [selected])
  // Completed empty windows are useful for storage diagnostics, but add no value to the trading-record view.
  const visibleSessions = useMemo(() => sessions.filter((session) => session.status === 'running' || session.event_count > 0), [sessions])
  const cities = useMemo(() => Array.from(new Set([...cityTimeList.map((city) => city.nameEn), ...sessions.map((session) => session.city_name)])).sort((left, right) => left.localeCompare(right)), [cityTimeList, sessions])
  const filteredSessions = useMemo(() => cityFilter ? visibleSessions.filter((session) => session.city_name === cityFilter) : visibleSessions, [cityFilter, visibleSessions])

  return <PCLayout><div className="mx-auto max-w-7xl px-5 py-4">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div><div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold text-gray-950">盘口录制</h1><button type="button" onClick={() => setCityTimeDialogOpen(true)} className="rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">城市时间</button><button type="button" onClick={() => setTradeFollowDialogOpen(true)} className="rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-800 hover:bg-sky-100">成交跟随 {tradeFollowOrders.length}</button></div><p className="mt-1 text-sm text-gray-500">仅在城市报时前后 5 分钟内，按 CLOB 全量 book 的有效最低档满足 NO bid/ask 80c-98c 时开始录制全部真实成交；启动后持续至窗口结束。</p></div>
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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-4 py-3"><div><h2 className="text-sm font-semibold text-gray-900">录制 Session</h2><p className="mt-1 text-xs text-gray-500">触发价只用于说明录制为什么开始；录制内容为之后收到的 YES 与 NO `last_trade_price` 成交。</p></div><div className="flex items-center gap-3"><label className="flex items-center gap-2 text-xs text-gray-600">城市<select value={cityFilter} onChange={(event) => setCityFilter(event.target.value)} className="h-8 min-w-32 rounded-md border border-gray-200 bg-white px-2 text-xs text-gray-800 outline-none focus:border-teal-500"><option value="">全部城市</option>{cities.map((city) => <option key={city} value={city}>{city}</option>)}</select></label><span className="text-xs text-gray-500">{filteredSessions.length}/{visibleSessions.length} 条 · 保留 30 天</span></div></div>
      <div className="overflow-x-auto"><table className="min-w-[1180px] w-full text-left text-xs"><thead className="bg-gray-50 text-gray-500"><tr><th className="px-4 py-3 font-medium">开始</th><th className="px-4 py-3 font-medium">城市 / 桶位</th><th className="px-4 py-3 font-medium">城市报时</th><th className="px-4 py-3 font-medium">录制时间</th><th className="px-4 py-3 font-medium">触发 NO bid / ask</th><th className="px-4 py-3 font-medium">成交</th><th className="px-4 py-3 font-medium">状态</th><th className="px-4 py-3 font-medium"></th></tr></thead><tbody className="divide-y divide-gray-100">{filteredSessions.map((session) => <tr key={session.id} className={`text-gray-700 ${selected?.session.id === session.id ? 'bg-teal-50/70' : ''}`}><td className="whitespace-nowrap px-4 py-3">{time(session.started_at)}</td><td className="px-4 py-3"><a href={`https://polymarket.com/event/${session.event_slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-gray-900 hover:text-teal-700">{session.city_name} · {session.bucket_label}<ExternalLink className="h-3 w-3" /></a><div className="mt-1 text-gray-500">{session.airport_code || '--'}</div></td><td className="whitespace-nowrap px-4 py-3"><span className="inline-flex rounded-md bg-sky-50 px-2 py-1 font-mono text-[11px] font-semibold text-sky-700">{reportWindowTextForAirport(session.airport_code)}</span></td><td className="whitespace-nowrap px-4 py-3">{time(session.window_starts_at)} - {time(session.window_ends_at)}</td><td className="whitespace-nowrap px-4 py-3">{cents(session.trigger_bid)} / {cents(session.trigger_ask)}</td><td className="whitespace-nowrap px-4 py-3">{session.event_count}{session.dropped_event_count ? <span className="ml-1 text-amber-700">(+{session.dropped_event_count} 未存)</span> : null}</td><td className="px-4 py-3"><span className={`rounded px-2 py-1 font-medium ${session.status === 'running' ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-700'}`}>{session.status === 'running' ? '录制中' : '已结束'}</span></td><td className="px-4 py-3"><div className="flex items-center gap-1"><button type="button" onClick={() => openWeatherEvidence(session)} className="inline-flex h-7 w-7 items-center justify-center rounded border border-gray-200 bg-white text-gray-600 hover:bg-gray-50" title="机场实况与模型温度曲线"><LineChart className="h-3.5 w-3.5" /></button><button type="button" onClick={() => void select(session)} disabled={detailLoading} className="rounded border border-gray-200 bg-white px-2 py-1 font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">查看</button></div></td></tr>)}{!filteredSessions.length ? <tr><td colSpan={8} className="px-4 py-12 text-center text-gray-400">{visibleSessions.length ? '该城市暂无录制 Session' : '尚无含真实成交或进行中的录制 Session'}</td></tr> : null}</tbody></table></div>
    </section>
    {selected ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-label="成交明细" onClick={() => setSelected(null)}><section className="flex max-h-[calc(100vh-2rem)] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl" onClick={(event) => event.stopPropagation()}><div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-5 py-4"><div><div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold text-gray-900">成交明细 · {selected.session.city_name} / {selected.session.bucket_label}</h2><span className="inline-flex rounded-md bg-sky-50 px-2 py-1 font-mono text-[11px] font-semibold text-sky-700">{reportWindowTextForAirport(selected.session.airport_code)}</span></div><p className="mt-1 text-xs text-gray-500">{selected.events.length} 笔成交，合计名义额约 ${selectedNotional.toFixed(2)}。盘口 bid/ask 为收到该成交事件时的本地缓存顶层价。</p></div><button type="button" onClick={() => setSelected(null)} className="rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">关闭</button></div><div className="min-h-0 overflow-auto"><table className="min-w-[1040px] w-full text-left text-xs"><thead className="sticky top-0 z-10 bg-gray-50 text-gray-500"><tr><th className="px-4 py-3 font-medium">收到</th><th className="px-4 py-3 font-medium">成交时间</th><th className="px-4 py-3 font-medium">token</th><th className="px-4 py-3 font-medium">方向</th><th className="px-4 py-3 font-medium">成交价</th><th className="px-4 py-3 font-medium">份额</th><th className="px-4 py-3 font-medium">金额</th><th className="px-4 py-3 font-medium">当时 NO bid / ask</th><th className="px-4 py-3 font-medium">raw</th></tr></thead><tbody className="divide-y divide-gray-100">{selected.events.map((event) => <tr key={event.id} className="text-gray-700"><td className="whitespace-nowrap px-4 py-2.5">{time(event.received_at)}</td><td className="whitespace-nowrap px-4 py-2.5">{time(event.event_timestamp)}</td><td className={`px-4 py-2.5 font-semibold ${event.token_side === 'YES' ? 'text-emerald-700' : 'text-rose-700'}`}>{event.token_side}</td><td className="px-4 py-2.5">{event.trade_side || '--'}</td><td className="px-4 py-2.5 font-medium text-gray-900">{cents(event.price)}</td><td className="px-4 py-2.5">{event.size.toFixed(2)}</td><td className="px-4 py-2.5">${(event.price * event.size).toFixed(2)}</td><td className="px-4 py-2.5">{cents(event.no_best_bid)} / {cents(event.no_best_ask)}</td><td className="px-4 py-2.5"><details><summary className="cursor-pointer text-gray-500 hover:text-gray-900">查看</summary><pre className="mt-2 max-w-[360px] overflow-x-auto whitespace-pre-wrap rounded bg-gray-50 p-2 text-[10px] text-gray-600">{event.raw_json}</pre></details></td></tr>)}{!selected.events.length ? <tr><td colSpan={9} className="px-4 py-10 text-center text-gray-400">本窗口内没有该桶位的真实成交</td></tr> : null}</tbody></table></div></section></div> : null}
    {cityTimeDialogOpen ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 py-6" role="dialog" aria-modal="true" aria-label="城市时间" onClick={() => setCityTimeDialogOpen(false)}><section className="max-h-[82vh] w-full max-w-4xl overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl" onClick={(event) => event.stopPropagation()}><div className="flex items-center justify-between border-b border-gray-100 px-4 py-2.5"><div><div className="text-sm font-semibold text-gray-950">城市时间</div><div className="mt-0.5 text-xs text-gray-500">按时区排序，点击城市打开 Polymarket。</div></div><button type="button" onClick={() => setCityTimeDialogOpen(false)} className="rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50">关闭</button></div><div className="max-h-[72vh] overflow-auto"><table className="w-full min-w-[860px] text-left text-xs"><thead className="sticky top-0 bg-gray-50 text-gray-500"><tr><th className="px-3 py-2 font-medium">城市</th><th className="w-52 px-3 py-2 font-medium">报时窗口</th><th className="w-24 px-3 py-2 font-medium">时区</th><th className="w-28 px-3 py-2 font-medium">日期</th><th className="w-32 px-3 py-2 text-right font-medium">时间</th></tr></thead><tbody className="divide-y divide-gray-100">{cityTimeList.map((city) => <tr key={city.id} className="hover:bg-gray-50"><td className="px-3 py-2"><div className="flex min-w-0 items-center gap-2"><span className="shrink-0 text-gray-500">{city.country}</span><a href={`https://polymarket.com/event/highest-temperature-in-${city.nameEn.toLowerCase().replace(/\s+/g, '-')}-on-${todayUrlDate || getFormattedDateForUrl()}`} target="_blank" rel="noreferrer" className="font-semibold text-gray-950 hover:text-teal-700 hover:underline">{city.nameEn}</a><span className="text-gray-400">{city.nameCn}</span></div></td><td className="px-3 py-2"><span className="inline-flex rounded-md bg-sky-50 px-2 py-1 font-mono text-[11px] font-semibold text-sky-700">{cityReportWindowText(city)}</span></td><td className="px-3 py-2 font-mono text-gray-500">{city.utcOffset}</td><td className="px-3 py-2 text-gray-500">{currentDates[city.id] || '--'}</td><td className="px-3 py-2 text-right font-mono text-base font-semibold text-teal-700">{currentTimes[city.id] || '--:--:--'}</td></tr>)}</tbody></table></div></section></div> : null}
    {tradeFollowDialogOpen ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 px-4 py-6" role="dialog" aria-modal="true" aria-label="报时成交跟随订单" onClick={() => setTradeFollowDialogOpen(false)}><section className="flex max-h-[82vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl" onClick={(event) => event.stopPropagation()}><div className="flex items-center justify-between border-b border-gray-100 px-4 py-3"><div><div className="text-sm font-semibold text-gray-950">报时成交跟随</div><div className="mt-0.5 text-xs text-gray-500">仅报时后 2 分钟内允许实盘。有效最低档出现 BUY NO &gt; 90c、单笔 &gt; $50：NO ask &lt; 99c 用 FAK，否则以 mid 挂 GTD 并在 60 秒后撤单。</div></div><button type="button" onClick={() => setTradeFollowDialogOpen(false)} className="rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50">关闭</button></div><div className="min-h-0 overflow-auto"><table className="min-w-[1100px] w-full text-left text-xs"><thead className="sticky top-0 bg-gray-50 text-gray-500"><tr><th className="px-3 py-2 font-medium">时间</th><th className="px-3 py-2 font-medium">城市 / 桶位</th><th className="px-3 py-2 font-medium">触发成交</th><th className="px-3 py-2 font-medium">当前 NO ask</th><th className="px-3 py-2 font-medium">下单</th><th className="px-3 py-2 font-medium">状态</th><th className="px-3 py-2 font-medium">结果</th></tr></thead><tbody className="divide-y divide-gray-100">{tradeFollowOrders.map((order) => <tr key={order.id} className="text-gray-700"><td className="whitespace-nowrap px-3 py-2.5">{time(order.attempted_at)}</td><td className="px-3 py-2.5"><a href={`https://polymarket.com/event/${order.event_slug}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-gray-900 hover:text-teal-700">{order.city_name} · {order.bucket_label}<ExternalLink className="h-3 w-3" /></a><div className="mt-1 text-gray-500">{order.airport_code || '--'}</div></td><td className="whitespace-nowrap px-3 py-2.5">BUY NO {cents(order.trigger_trade_price)} · {order.trigger_trade_size.toFixed(2)} · ${order.trigger_trade_notional.toFixed(2)}</td><td className="whitespace-nowrap px-3 py-2.5">{cents(order.observed_no_ask)} / 上限 {cents(order.no_ask_cap)}</td><td className="whitespace-nowrap px-3 py-2.5">{order.order_type === 'GTD' ? <><span className="font-medium">{order.share_size?.toFixed(0) || 5} shares GTD @ {cents(order.limit_price)}</span><br /><span className="text-gray-500">{order.cancel_after_ms ? `${Math.round(order.cancel_after_ms / 1_000)}s 撤单` : '--'}</span></> : <><span className="font-medium">${order.notional_usd.toFixed(2)} FAK</span><br /><span className="text-gray-500">最多 ${order.max_spend_usd.toFixed(2)}</span></>}</td><td className="px-3 py-2.5"><span className={`rounded px-2 py-1 font-medium ${followStatusClass(order.status)}`}>{followStatus(order.status)}</span>{order.cancel_status ? <div className={`mt-1 text-[11px] ${order.cancel_status === 'failed' ? 'text-rose-700' : 'text-gray-500'}`}>撤单 {order.cancel_status === 'requested' ? '已请求' : order.cancel_status === 'failed' ? '失败' : '待执行'}</div> : null}</td><td className="max-w-[260px] px-3 py-2.5 text-gray-500">{order.cancel_error || order.error || followReasonText(order.reason)}</td></tr>)}{!tradeFollowOrders.length ? <tr><td colSpan={7} className="px-4 py-12 text-center text-gray-400">尚无符合条件的报时成交跟随记录</td></tr> : null}</tbody></table></div></section></div> : null}
    {weatherEvidenceCity ? <WeatherEvidenceDialog city={weatherEvidenceCity} onClose={() => setWeatherEvidenceCity(null)} /> : null}
  </div></PCLayout>
}

function Stat({ label, value, hint, tone = 'gray' }: { label: string; value: string; hint: string; tone?: 'gray' | 'green' | 'red' }) {
  const colors = tone === 'green' ? 'border-emerald-200 bg-emerald-50' : tone === 'red' ? 'border-red-200 bg-red-50' : 'border-gray-200 bg-white'
  return <div className={`rounded-lg border px-4 py-3 ${colors}`}><div className="text-xs text-gray-500">{label}</div><div className="mt-1 text-xl font-semibold text-gray-950">{value}</div><div className="mt-1 text-xs text-gray-500">{hint}</div></div>
}
