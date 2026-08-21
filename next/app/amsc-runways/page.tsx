'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Database, RefreshCw, Wifi, WifiOff } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'

type Runtime = { connected: boolean; lastMessageAt: string | null; reconnectCount: number; bufferedEventCount: number; resumeCursor: string | null }
type Observation = { id: number; cityCode: string | null; airportCode: string | null; observationId: string | null; observedAtUtc: string | null; stationTemperatureC: number | null; stationTemperatureF: number | null; runwayCount: number | null; eventType: string | null; cursor: string | null; receivedAt: string; pointsJson: string; rawJson: string }
type Response = { success: boolean; runtime?: Runtime | null; observations?: Observation[]; error?: string }

function time(value: string | null) { if (!value) return '—'; const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false }) }
function json(value: string) { try { return JSON.stringify(JSON.parse(value), null, 2) } catch { return value } }
function points(value: string) { try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? parsed.filter((point) => point && typeof point === 'object' && (point as { runwayNo?: unknown }).runwayNo != null) as Array<Record<string, unknown>> : [] } catch { return [] } }

export default function AmscRunwaysPage() {
  const [cityCode, setCityCode] = useState('')
  const [data, setData] = useState<Response | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      setError(null)
      const query = new URLSearchParams({ limit: '160' })
      if (cityCode) query.set('cityCode', cityCode)
      const response = await fetch(`/api/amsc-runways?${query}`, { cache: 'no-store' })
      const result = await response.json() as Response
      if (!response.ok || !result.success) throw new Error(result.error || '读取跑道归档失败')
      setData(result)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '读取跑道归档失败') } finally { setLoading(false) }
  }, [cityCode])
  useEffect(() => { setLoading(true); void load(); const timer = window.setInterval(() => void load(), 5_000); return () => window.clearInterval(timer) }, [load])
  const observations = data?.observations ?? []
  const runtime = data?.runtime

  return <PCLayout><main className="mx-auto w-full max-w-7xl px-5 py-5">
    <header className="mb-5 flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-xl font-semibold text-slate-950">跑道实时流</h1><p className="mt-1 text-sm text-slate-500">AMSC WSS 跑道观测归档，保存原始事件及按跑道点位拆分的数据；断线时使用已落库 cursor 续传。</p></div><button type="button" onClick={() => { setLoading(true); void load() }} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新</button></header>
    {error ? <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"><AlertCircle className="h-4 w-4" />{error}</div> : null}
    <section className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric label="WSS 状态" value={runtime?.connected ? '已连接' : '未连接'} hint={`最后消息 ${time(runtime?.lastMessageAt ?? null)}`} icon={runtime?.connected ? <Wifi className="h-4 w-4 text-emerald-600" /> : <WifiOff className="h-4 w-4 text-slate-400" />} /><Metric label="已归档观测" value={String(observations.length)} hint="去重后的观测记录" icon={<Database className="h-4 w-4 text-violet-600" />} /><Metric label="续传 cursor" value={runtime?.resumeCursor || '—'} hint="仅在写库成功后推进" icon={<Database className="h-4 w-4 text-sky-600" />} /><Metric label="采集器重连" value={String(runtime?.reconnectCount ?? '—')} hint={`缓冲 ${runtime?.bufferedEventCount ?? 0} 条`} icon={<RefreshCw className="h-4 w-4 text-sky-600" />} /></section>
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3"><div className="text-sm font-semibold text-slate-900">跑道观测</div><div className="text-xs text-slate-400">按接收时间倒序</div><select value={cityCode} onChange={(event) => setCityCode(event.target.value)} className="ml-auto h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700"><option value="">全部城市</option>{['BJ', 'SH', 'WH', 'CD', 'GZ', 'CQ', 'QD'].map((city) => <option key={city} value={city}>{city}</option>)}</select></div><div className="divide-y divide-slate-100">{observations.map((observation) => <ObservationCard key={observation.id} observation={observation} />)}{!loading && !observations.length ? <div className="px-4 py-16 text-center text-sm text-slate-400">暂无跑道数据，请检查 AMSC_RUNWAY_ENABLED、城市订阅和服务日志。</div> : null}</div></section>
  </main></PCLayout>
}

function ObservationCard({ observation }: { observation: Observation }) {
  const runwayPoints = points(observation.pointsJson)
  return <article className="px-4 py-4 transition hover:bg-slate-50/70"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2"><span className="font-semibold text-slate-950">{observation.cityCode || '未知城市'} · {observation.airportCode || '—'}</span><span className="rounded bg-sky-50 px-2 py-0.5 font-mono text-xs text-sky-700">{observation.eventType || '—'}</span></div><div className="mt-1 text-sm text-slate-600">观测 {time(observation.observedAtUtc)} · 站温 {observation.stationTemperatureC ?? '—'}°C / {observation.stationTemperatureF ?? '—'}°F · {observation.runwayCount ?? runwayPoints.length} 条跑道</div><div className="mt-1 font-mono text-[11px] text-slate-400">{observation.observationId || '无 observationId'} · cursor {observation.cursor || '—'}</div></div><div className="text-xs text-slate-500">接收 {time(observation.receivedAt)}</div></div><div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">{runwayPoints.map((point, index) => <div key={`${String(point.runwayNo)}-${String(point.position)}-${index}`} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-700"><b className="text-slate-900">{String(point.runwayNo)} · {String(point.position)}</b><div className="mt-1">2 分钟风 {String(point.wind2Minute ?? '—')} · 10 分钟风 {String(point.wind10Minute ?? '—')}</div><div className="mt-1">{String(point.temperatureC ?? '—')}°C · 湿度 {String(point.humidityPercent ?? '—')}% · QNH {String(point.qnhHpa ?? '—')} hPa</div></div>)}</div><details className="mt-3"><summary className="cursor-pointer text-xs text-violet-700 hover:text-violet-900">原始 WSS 消息</summary><pre className="mt-2 max-h-60 overflow-auto rounded bg-slate-950 p-2 text-[10px] leading-4 text-slate-100">{json(observation.rawJson)}</pre></details></article>
}

function Metric({ label, value, hint, icon }: { label: string; value: string; hint: string; icon: React.ReactNode }) { return <div className="rounded-xl border border-slate-200 bg-white p-3"><div className="flex items-center justify-between text-xs text-slate-500"><span>{label}</span>{icon}</div><div className="mt-2 truncate text-lg font-semibold text-slate-950" title={value}>{value}</div><div className="mt-1 truncate text-[11px] text-slate-500" title={hint}>{hint}</div></div> }
