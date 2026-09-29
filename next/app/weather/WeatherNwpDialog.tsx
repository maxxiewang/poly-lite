'use client'

import { useEffect, useRef, useState } from 'react'
import { RefreshCw, X } from 'lucide-react'

import type { WeatherCity } from './cities'

type Model = { key: string; label: string; points: Array<{ time: string; temperature: number }> }
type NwpResponse = { success: boolean; date?: string; models?: Model[]; errors?: string[]; error?: string }
type Card = { city: WeatherCity; date: string }

function formatTemperature(value: number | null | undefined) {
  return value == null ? '—' : `${value.toFixed(1)}°C`
}

const MODEL_STYLE: Record<string, { color: string; dot: string; surface: string; border: string; docs: string }> = {
  ecmwf_ifs: { color: '#0f766e', dot: '#14b8a6', surface: 'from-teal-50 via-white to-cyan-50', border: 'border-teal-200', docs: 'https://open-meteo.com/en/docs/ecmwf-api' },
  dwd_icon: { color: '#7c3aed', dot: '#8b5cf6', surface: 'from-violet-50 via-white to-indigo-50', border: 'border-violet-200', docs: 'https://open-meteo.com/en/docs/dwd-api' },
  gfs_global: { color: '#2563eb', dot: '#3b82f6', surface: 'from-blue-50 via-white to-sky-50', border: 'border-blue-200', docs: 'https://open-meteo.com/en/docs/gfs-api' },
}

function ModelCurve({ model, date }: { model: Model; date: string }) {
  const points = model.points.filter((point) => {
    if (!point.time.startsWith(`${date}T`) || !Number.isFinite(point.temperature)) return false
    const hour = Number(point.time.slice(11, 13))
    return Number.isInteger(hour) && hour >= 0 && hour <= 23
  })
  const peak = points.reduce<Model['points'][number] | null>((best, point) => best == null || point.temperature > best.temperature ? point : best, null)
  const style = MODEL_STYLE[model.key] ?? MODEL_STYLE.gfs_global
  const width = Math.max(720, 24 + Math.max(points.length - 1, 0) * 56)
  const height = 180
  const values = points.map((point) => point.temperature)
  const minimum = Math.min(...values)
  const maximum = Math.max(...values)
  const range = Math.max(maximum - minimum, 1)
  const positions = points.map((point, index) => ({
    x: 12 + (points.length === 1 ? (width - 24) / 2 : index / (points.length - 1) * (width - 24)),
    y: 26 + (maximum - point.temperature) / range * (height - 52),
    time: point.time.slice(11, 16),
    value: point.temperature,
  }))
  const linePath = positions.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const areaPath = positions.length ? `${linePath} L ${positions[positions.length - 1].x.toFixed(2)} ${height - 12} L ${positions[0].x.toFixed(2)} ${height - 12} Z` : ''

  return <section className={`overflow-hidden rounded-[24px] border bg-gradient-to-br ${style.surface} ${style.border} shadow-[0_8px_24px_rgba(15,23,42,0.04)]`}>
    <div className="px-4 py-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">{model.label}</h3>
          <p className="mt-1 text-sm text-slate-500">当天 00:00–23:00 温度走势 · 每小时一个点</p>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-2xl bg-white/85 px-3 py-2"><div className="text-[11px] uppercase tracking-[0.16em] text-slate-400">00:00</div><div className="mt-1 font-mono text-sm font-semibold text-slate-900">{formatTemperature(points.find((point) => point.time.endsWith('T00:00'))?.temperature)}</div></div>
          <div className="rounded-2xl bg-white/85 px-3 py-2"><div className="text-[11px] uppercase tracking-[0.16em] text-slate-400">Max</div><div className="mt-1 font-mono text-sm font-semibold text-slate-900">{formatTemperature(peak?.temperature)}</div></div>
          <div className="rounded-2xl bg-white/85 px-3 py-2"><div className="text-[11px] uppercase tracking-[0.16em] text-slate-400">Peak</div><div className="mt-1 font-mono text-sm font-semibold text-slate-900">{peak?.time.slice(11, 16) ?? '—'}</div></div>
        </div>
      </div>
      <div className="mt-4 rounded-[20px] border border-white/80 bg-white/85 px-3 py-3">
        {positions.length ? <div className="overflow-x-auto pb-2"><div style={{ width }}>
          <svg viewBox={`0 0 ${width} ${height}`} className="h-44 w-full" role="img" aria-label={`${model.label} ${date} 当地 00:00–23:00 逐小时温度曲线`}>
            <defs><linearGradient id={`nwp-fill-${model.key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={style.dot} stopOpacity="0.28" /><stop offset="100%" stopColor={style.dot} stopOpacity="0.02" /></linearGradient></defs>
            <path d={areaPath} fill={`url(#nwp-fill-${model.key})`} />
            {positions.map((point) => <line key={`${point.time}-grid`} x1={point.x} x2={point.x} y1="16" y2="168" stroke="rgba(148,163,184,0.14)" strokeDasharray="4 6" />)}
            <path d={linePath} fill="none" stroke={style.color} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
            {positions.map((point) => <g key={point.time}><circle cx={point.x} cy={point.y} r="5" fill={style.dot} /><circle cx={point.x} cy={point.y} r="2.5" fill="white" /><text x={point.x} y={Math.max(point.y - 12, 15)} textAnchor="middle" fontSize="11" fill="#0f172a">{point.value.toFixed(1)}</text></g>)}
          </svg>
          <div className="relative mt-1 h-5 text-[11px] text-slate-500" style={{ width }}>{positions.map((point) => <span key={`${point.time}-axis`} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: point.x }}>{point.time}</span>)}</div>
        </div></div> : <p className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-4 text-sm text-slate-500">这个模型当前没有返回当天小时数据。</p>}
      </div>
      <div className="mt-3 text-right text-xs text-slate-500"><a href={style.docs} target="_blank" rel="noreferrer" className="hover:text-teal-700 hover:underline">模型来源 · Open-Meteo ↗</a></div>
    </div>
  </section>
}

export function WeatherNwpDialog({ card, onClose }: { card: Card; onClose: () => void }) {
  const { city, date } = card
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [response, setResponse] = useState<NwpResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onCloseRef.current() }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('keydown', closeOnEscape)
      previousFocus?.focus()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setResponse(null)
    fetch(`/api/weather-dashboard/nwp?cityId=${city.id}${refreshKey ? '&refresh=1' : ''}`, { signal: controller.signal, cache: 'no-store' })
      .then(async (result) => {
        const payload = await result.json() as NwpResponse
        if (!result.ok || !payload.success) throw new Error(payload.error || '模型请求失败')
        if (payload.date !== date) throw new Error('模型日期与市场当地日期不一致，请刷新卡片')
        setResponse(payload)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '模型请求失败')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [city.id, date, refreshKey])

  const models = response?.models ?? []

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-2 sm:p-5" onMouseDown={onClose}>
      <section role="dialog" aria-modal="true" aria-label={`${city.nameCn} NWP 温度曲线`} className="flex max-h-[94vh] w-full max-w-[1120px] flex-col overflow-hidden border border-border bg-surface shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-3 py-3 sm:px-5">
          <div>
            <h2 className="text-base font-semibold text-foreground">{city.nameCn} · {city.airportCode} · 机场多模型曲线</h2>
            <p className="mt-1 font-mono text-[12px] text-subtle-foreground">{date} · 当地时间 {city.timezone} · ECMWF + DWD + GFS</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading} className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-[12px] text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:opacity-50"><RefreshCw size={12} className={loading ? 'animate-spin' : ''} />刷新</button>
            <button ref={closeButtonRef} type="button" onClick={onClose} aria-label="关闭曲线" className="rounded-sm border border-border p-1 text-muted-foreground hover:bg-surface-muted hover:text-foreground"><X size={15} /></button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {error ? <p className="m-4 border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-400">{error}</p> : null}
          {loading ? <p className="px-4 py-6 text-center font-mono text-[13px] text-subtle-foreground">正在读取 ECMWF、DWD 和 GFS…</p> : null}
          {!loading && !error && !models.length ? <p className="px-4 py-6 text-center text-[13px] text-subtle-foreground">当天没有可用的模型预报</p> : null}

          {!loading && models.length ? <div className="grid gap-3 px-3 py-4 sm:px-4">{models.map((model) => <ModelCurve key={model.key} model={model} date={date} />)}</div> : null}

          {response?.errors?.length ? <p className="px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400 sm:px-5">部分模型暂不可用：{response.errors.join('；')}</p> : null}
          <p className="border-t border-border-muted px-3 py-2 text-[11px] leading-5 text-subtle-foreground sm:px-5">来源：Open-Meteo 当前模型预报，机场坐标处逐小时温度；它不等于市场最终结算温度，也不是历史预报快照。</p>
        </div>
      </section>
    </div>
  )
}
