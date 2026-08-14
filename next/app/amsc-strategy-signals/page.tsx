'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, Clock3, Database, RefreshCw, Signal, Wifi, WifiOff } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'

type RuntimeStatus = {
  enabled: boolean
  connected: boolean
  startedAt: string | null
  lastConnectedAt: string | null
  lastMessageAt: string | null
  lastError: string | null
  reconnectCount: number
  bufferedEventCount: number
}

type Connection = {
  id: number
  strategyCodesJson: string
  ticketRequestedAt: string
  status: string
  receivedCount: number
  savedCount: number
  invalidJsonCount: number
  error: string | null
}

type StrategySignal = {
  id: number
  eventType: 'strategy_signal'
  strategyCode: string | null
  rawJson: string
  dataJson: string | null
  receivedAt: string
  eventId: string | null
  signalId: string | null
  cityCode: string | null
  cityName: string | null
  marketDate: string | null
  bucketLabel: string | null
  side: string | null
  signalPrice: number | null
  orderStatus: string | null
  signalTime: string | null
  orderCreatedAt: string | null
  availableAt: string | null
  publishedAt: string | null
  delaySeconds: number | null
  wuSnapshotId: number | null
  wuForecastHighF: number | null
  wuCollectedAtUtc: string | null
  tafSnapshotId: number | null
  tafForecastHighC: number | null
  tafIssueTimeUtc: string | null
  tafCollectedAtUtc: string | null
}

type ApiResponse = {
  success: boolean
  runtime?: RuntimeStatus | null
  connections?: Connection[]
  events?: StrategySignal[]
  error?: string
}

const strategyCodes = ['STRATEGY_80', 'STRATEGY_81', 'STRATEGY_82', 'STRATEGY_83', 'STRATEGY_84']
const emptySignals: StrategySignal[] = []

function formatTime(value: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function formatPrice(value: number | null) { return value == null || !Number.isFinite(value) ? '—' : `${(value * 100).toFixed(0)}¢` }
function formatFahrenheit(value: number | null) { return value == null || !Number.isFinite(value) ? '暂无 WU' : `${value.toFixed(1)}°F · ${((value - 32) * 5 / 9).toFixed(1)}°C` }
function formatCelsius(value: number | null) { return value == null || !Number.isFinite(value) ? '暂无 TAF' : `${value.toFixed(1)}°C` }
function formatJson(value: string) { try { return JSON.stringify(JSON.parse(value), null, 2) } catch { return value } }

function statusClass(status: string | null) {
  if (status?.toUpperCase() === 'FILLED') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (status?.toUpperCase().includes('CANCEL')) return 'border-slate-200 bg-slate-50 text-slate-600'
  return 'border-amber-200 bg-amber-50 text-amber-700'
}

export default function AmscStrategySignalsPage() {
  const [strategyCode, setStrategyCode] = useState('')
  const [data, setData] = useState<ApiResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setError(null)
      const query = new URLSearchParams({ limit: '160' })
      if (strategyCode) query.set('strategyCode', strategyCode)
      const response = await fetch(`/api/amsc-strategy-signals?${query.toString()}`, { cache: 'no-store' })
      const result = await response.json() as ApiResponse
      if (!response.ok || !result.success) throw new Error(result.error || '读取策略信号失败')
      setData(result)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取策略信号失败')
    } finally {
      setLoading(false)
    }
  }, [strategyCode])

  useEffect(() => {
    setLoading(true)
    void load()
    const timer = window.setInterval(() => void load(), 5_000)
    return () => window.clearInterval(timer)
  }, [load])

  const events = data?.events ?? emptySignals
  const filled = useMemo(() => events.filter((event) => event.orderStatus?.toUpperCase() === 'FILLED').length, [events])
  const runtime = data?.runtime

  return <PCLayout><main className="mx-auto w-full max-w-7xl px-5 py-5">
    <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="flex items-center gap-2"><Signal className="h-5 w-5 text-violet-600" /><h1 className="text-xl font-semibold text-slate-950">策略信号</h1></div>
        <p className="mt-1 text-sm text-slate-500">仅展示 AMSC 推送的交易信号；每条均冻结到达瞬间的 WU 当日最高温与可用 TAF 预测。</p>
      </div>
      <button type="button" onClick={() => { setLoading(true); void load() }} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新</button>
    </header>

    {error ? <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"><AlertCircle className="h-4 w-4" />{error}</div> : null}

    <section className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Metric label="WSS 状态" value={runtime?.connected ? '已连接' : '未连接'} hint={`最后消息 ${formatTime(runtime?.lastMessageAt ?? null)}`} icon={runtime?.connected ? <Wifi className="h-4 w-4 text-emerald-600" /> : <WifiOff className="h-4 w-4 text-slate-400" />} tone={runtime?.connected ? 'green' : 'gray'} />
      <Metric label="当前列表信号" value={String(events.length)} hint="仅 type=strategy_signal" icon={<Database className="h-4 w-4 text-violet-600" />} />
      <Metric label="已成交" value={String(filled)} hint="按订单状态 FILLED" icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" />} tone="green" />
      <Metric label="采集器重连" value={String(runtime?.reconnectCount ?? '—')} hint={`缓冲 ${runtime?.bufferedEventCount ?? 0} 条`} icon={<Clock3 className="h-4 w-4 text-sky-600" />} tone="sky" />
    </section>

    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3"><div className="text-sm font-semibold text-slate-900">信号流水</div><div className="text-xs text-slate-400">按接收时间倒序 · 到达后不可变快照</div><select value={strategyCode} onChange={(event) => setStrategyCode(event.target.value)} className="ml-auto h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"><option value="">全部策略</option>{strategyCodes.map((code) => <option key={code} value={code}>{code}</option>)}</select></div>
      <div className="divide-y divide-slate-100">{events.map((event) => <SignalCard key={event.id} event={event} />)}{!loading && !events.length ? <div className="px-4 py-16 text-center text-sm text-slate-400">暂无策略信号。采集器仍会归档其他 WSS 事件，但本页只展示 strategy_signal。</div> : null}</div>
    </section>

    <section className="mt-5 rounded-xl border border-slate-200 bg-white p-4"><h2 className="text-sm font-semibold text-slate-900">最近连接</h2><div className="mt-3 grid gap-2 md:grid-cols-2">{(data?.connections ?? []).map((connection) => <div key={connection.id} className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600"><div className="flex justify-between gap-2"><b className="text-slate-800">#{connection.id} · {connection.status}</b><span>{formatTime(connection.ticketRequestedAt)}</span></div><div className="mt-1">归档 {connection.savedCount}/{connection.receivedCount} · 未解析 {connection.invalidJsonCount}</div>{connection.error ? <div className="mt-1 truncate text-rose-600" title={connection.error}>{connection.error}</div> : null}</div>)}</div></section>
  </main></PCLayout>
}

function SignalCard({ event }: { event: StrategySignal }) {
  return <article className="px-4 py-4 transition hover:bg-slate-50/70"><div className="grid gap-3 lg:grid-cols-[170px_1.1fr_1.25fr_1.1fr] lg:items-center">
    <div className="text-xs"><div className="font-medium text-slate-500">接收 {formatTime(event.receivedAt)}</div><div className="mt-1 font-mono text-[11px] text-slate-400">{event.eventId || `#${event.id}`}</div></div>
    <div><div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-slate-950">{event.cityName || event.cityCode || '未知城市'}</span><span className="font-mono text-xs text-slate-500">{event.cityCode || '—'}</span><span className="rounded bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700">{event.strategyCode || '—'}</span><span className={`rounded border px-2 py-0.5 text-xs font-semibold ${statusClass(event.orderStatus)}`}>{event.orderStatus || '未知状态'}</span></div><div className="mt-1 text-sm font-medium text-slate-700">{event.marketDate || '—'} · {event.bucketLabel || '—'} · {event.side || '—'} @ <b>{formatPrice(event.signalPrice)}</b></div><div className="mt-1 font-mono text-[11px] text-slate-400">{event.signalId || '无 signalId'}</div></div>
    <div className="grid grid-cols-2 gap-2"><Snapshot label="WU 当日最高" value={formatFahrenheit(event.wuForecastHighF)} hint={event.wuSnapshotId ? `快照 #${event.wuSnapshotId} · ${formatTime(event.wuCollectedAtUtc)}` : '该城市/日期无可用 WU 快照'} tone="amber" /><Snapshot label="TAF 最高温" value={formatCelsius(event.tafForecastHighC)} hint={event.tafSnapshotId ? `快照 #${event.tafSnapshotId} · 签发 ${formatTime(event.tafIssueTimeUtc)}` : 'TAF 不可用，已保留空快照'} tone="sky" /></div>
    <div className="text-xs text-slate-600"><div>信号：<b>{formatTime(event.signalTime)}</b></div><div className="mt-1">可用：<b>{formatTime(event.availableAt)}</b>{event.delaySeconds != null ? ` · 延迟 ${event.delaySeconds}s` : ''}</div><div className="mt-1">发布：<b>{formatTime(event.publishedAt)}</b></div><details className="mt-2"><summary className="cursor-pointer text-violet-700 hover:text-violet-900">原始消息</summary><pre className="mt-2 max-h-52 overflow-auto rounded bg-slate-950 p-2 text-[10px] leading-4 text-slate-100">{formatJson(event.rawJson)}</pre></details></div>
  </div></article>
}

function Snapshot({ label, value, hint, tone }: { label: string; value: string; hint: string; tone: 'amber' | 'sky' }) { const colors = tone === 'amber' ? 'border-amber-100 bg-amber-50/60' : 'border-sky-100 bg-sky-50/60'; return <div className={`rounded-lg border px-2.5 py-2 ${colors}`}><div className="text-[10px] font-medium text-slate-500">{label}</div><div className="mt-0.5 text-xs font-semibold text-slate-900">{value}</div><div className="mt-1 line-clamp-2 text-[10px] text-slate-500" title={hint}>{hint}</div></div> }
function Metric({ label, value, hint, icon, tone = 'gray' }: { label: string; value: string; hint: string; icon: React.ReactNode; tone?: 'gray' | 'green' | 'sky' }) { const colors = tone === 'green' ? 'border-emerald-200 bg-emerald-50/50' : tone === 'sky' ? 'border-sky-200 bg-sky-50/50' : 'border-slate-200 bg-white'; return <div className={`rounded-xl border p-3 ${colors}`}><div className="flex items-center justify-between text-xs text-slate-500"><span>{label}</span>{icon}</div><div className="mt-2 text-lg font-semibold text-slate-950">{value}</div><div className="mt-1 truncate text-[11px] text-slate-500" title={hint}>{hint}</div></div> }
