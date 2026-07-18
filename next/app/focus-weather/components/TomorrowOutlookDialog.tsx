'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, Check, GripHorizontal, Minus, RefreshCw, X } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'

export type TomorrowOutlookDirection = 'up' | 'flat' | 'down'
export type TomorrowOutlookStatus = 'complete' | 'no_data' | 'error'

export type TomorrowOutlook = {
  id: number
  cityId: number
  icao: string
  localDate: string
  metarObservedAtUtc: string
  metarObservedAtLocal: string
  metarTempC: number
  metarRaw: string
  nextReportAtUtc: string
  nextReportAtLocal: string
  tomorrowRunId: number | null
  requestedAtUtc: string | null
  modelCurrentTempC: number | null
  modelNextTempC: number | null
  modelDeltaC: number | null
  anchoredNextTempC: number | null
  intervalMaxTempC: number | null
  intervalMinTempC: number | null
  cloudCoverCurrentPct: number | null
  cloudCoverNextPct: number | null
  precipitationProbabilityMaxPct: number | null
  windSpeedCurrentMps: number | null
  windSpeedNextMps: number | null
  direction: TomorrowOutlookDirection | null
  status: TomorrowOutlookStatus
  algorithmVersion: string
  error: string | null
  actualMetarObservedAtUtc: string | null
  actualMetarTempC: number | null
  actualDeltaC: number | null
  actualDirection: TomorrowOutlookDirection | null
  directionHit: boolean | null
  verifiedAtUtc: string | null
}

type MinuteRow = {
  time: string
  temperature: number | null
  cloudCover: number | null
  precipitationProbability: number | null
  windSpeed: number | null
}

type OutlookPayload = {
  success: boolean
  localDate: string
  latest: TomorrowOutlook | null
  rows: TomorrowOutlook[]
  selectedMinuteRows: MinuteRow[]
  stats: {
    verifiedCount: number
    hitCount: number
    hitRate: number | null
    byDirection: Array<{ direction: TomorrowOutlookDirection; count: number; hitCount: number; hitRate: number | null }>
  }
  error?: string
  detail?: string
}

const directionMeta = {
  up: { label: '上涨', icon: ArrowUp, className: 'border-rose-200 bg-rose-50 text-rose-700', stroke: '#e11d48' },
  flat: { label: '持平', icon: Minus, className: 'border-slate-200 bg-slate-100 text-slate-700', stroke: '#475569' },
  down: { label: '下降', icon: ArrowDown, className: 'border-sky-200 bg-sky-50 text-sky-700', stroke: '#0284c7' },
} satisfies Record<TomorrowOutlookDirection, { label: string; icon: typeof ArrowUp; className: string; stroke: string }>

function localDate(city: City) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: city.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function timeOnly(value: string | null | undefined) {
  if (!value) return '--'
  const match = value.match(/(?:T|\s)(\d{2}:\d{2})/)
  return match?.[1] ?? '--'
}

function temp(value: number | null | undefined, digits = 1) {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(digits)}°C` : '--'
}

function delta(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? `${value >= 0 ? '+' : ''}${value.toFixed(2)}°C` : '--'
}

function DirectionBadge({ direction }: { direction: TomorrowOutlookDirection | null }) {
  if (!direction) return <span className="inline-flex h-7 items-center rounded border border-amber-200 bg-amber-50 px-2 text-xs font-bold text-amber-700">无结论</span>
  const meta = directionMeta[direction]
  const Icon = meta.icon
  return (
    <span className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-xs font-bold ${meta.className}`}>
      <Icon size={14} />
      {meta.label}
    </span>
  )
}

function MinuteTemperatureChart({ rows, targetAt, direction, timezone }: { rows: MinuteRow[]; targetAt: string; direction: TomorrowOutlookDirection | null; timezone: string }) {
  const points = rows.filter((row): row is MinuteRow & { temperature: number } => typeof row.temperature === 'number' && Number.isFinite(row.temperature))
  if (points.length < 2) return <div className="flex h-48 items-center justify-center text-sm text-slate-400">暂无分钟曲线</div>
  const width = 900
  const height = 220
  const padding = { left: 48, right: 18, top: 20, bottom: 34 }
  const values = points.map((row) => row.temperature)
  const min = Math.min(...values) - 0.2
  const max = Math.max(...values) + 0.2
  const range = Math.max(max - min, 0.5)
  const start = Date.parse(points[0].time)
  const end = Date.parse(points[points.length - 1].time)
  const x = (time: string) => padding.left + ((Date.parse(time) - start) / Math.max(end - start, 1)) * (width - padding.left - padding.right)
  const y = (value: number) => padding.top + ((max - value) / range) * (height - padding.top - padding.bottom)
  const path = points.map((row, index) => `${index ? 'L' : 'M'} ${x(row.time).toFixed(1)} ${y(row.temperature).toFixed(1)}`).join(' ')
  const targetMs = Date.parse(targetAt)
  const targetX = Number.isFinite(targetMs) ? Math.min(width - padding.right, Math.max(padding.left, padding.left + ((targetMs - start) / Math.max(end - start, 1)) * (width - padding.left - padding.right))) : null
  const stroke = direction ? directionMeta[direction].stroke : '#64748b'
  const ticks = [0, Math.floor((points.length - 1) / 2), points.length - 1]
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="block h-52 w-full" role="img" aria-label="Tomorrow.io未来60分钟温度曲线">
      {[0, 0.5, 1].map((ratio) => {
        const value = max - range * ratio
        const lineY = y(value)
        return (
          <g key={ratio}>
            <line x1={padding.left} x2={width - padding.right} y1={lineY} y2={lineY} stroke="#e2e8f0" strokeDasharray="4 4" />
            <text x={padding.left - 8} y={lineY + 4} textAnchor="end" className="fill-slate-400 text-[11px]">{value.toFixed(1)}°</text>
          </g>
        )
      })}
      {targetX != null ? (
        <g>
          <line x1={targetX} x2={targetX} y1={padding.top} y2={height - padding.bottom} stroke="#f59e0b" strokeWidth="2" strokeDasharray="5 4" />
          <text x={Math.min(targetX + 6, width - 68)} y={padding.top + 12} className="fill-amber-600 text-[11px] font-semibold">下一报</text>
        </g>
      ) : null}
      <path d={path} fill="none" stroke={stroke} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      {ticks.map((index) => (
        <text key={index} x={x(points[index].time)} y={height - 10} textAnchor="middle" className="fill-slate-400 text-[11px] font-mono">
          {new Intl.DateTimeFormat('zh-CN', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(points[index].time))}
        </text>
      ))}
    </svg>
  )
}

export function TomorrowOutlookDialog({ city, onClose }: { city: City; onClose: () => void }) {
  const [date, setDate] = useState(() => localDate(city))
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [payload, setPayload] = useState<OutlookPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState({ x: 24, y: 48 })
  const dragRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null)

  useEffect(() => {
    const width = Math.min(1040, window.innerWidth - 32)
    setPosition({ x: Math.max(16, (window.innerWidth - width) / 2), y: Math.max(16, Math.min(56, window.innerHeight * 0.08)) })
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ cityId: String(city.id), date, limit: '150' })
      if (selectedId) params.set('outlookId', String(selectedId))
      const response = await fetch(`/api/focus-weather/tomorrow-outlook?${params.toString()}`, { cache: 'no-store' })
      const next = (await response.json()) as OutlookPayload
      if (!response.ok || !next.success) throw new Error(next.detail || next.error || '加载失败')
      setPayload(next)
      if (!selectedId && next.latest) setSelectedId(next.latest.id)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }, [city.id, date, selectedId])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag) return
      const maxX = Math.max(16, window.innerWidth - Math.min(1040, window.innerWidth - 32) - 16)
      const maxY = Math.max(16, window.innerHeight - 80)
      setPosition({
        x: Math.min(maxX, Math.max(16, drag.x + event.clientX - drag.startX)),
        y: Math.min(maxY, Math.max(16, drag.y + event.clientY - drag.startY)),
      })
    }
    const up = () => { dragRef.current = null }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
  }, [])

  const selected = useMemo(() => payload?.rows.find((row) => row.id === selectedId) ?? payload?.latest ?? null, [payload, selectedId])

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/35 backdrop-blur-[2px]" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section
        className="absolute flex max-h-[88vh] w-[min(1040px,calc(100vw-32px))] flex-col overflow-hidden rounded-md border border-slate-200 bg-white shadow-2xl"
        style={{ left: position.x, top: position.y }}
      >
        <header
          className="flex cursor-move items-center gap-3 border-b border-slate-200 px-4 py-3"
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest('button,input')) return
            dragRef.current = { startX: event.clientX, startY: event.clientY, x: position.x, y: position.y }
          }}
        >
          <GripHorizontal size={17} className="shrink-0 text-slate-400" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-base font-bold text-slate-950">Tomorrow.io 下一报走势</div>
            <div className="mt-0.5 truncate text-xs font-semibold text-slate-500">{city.nameCn} · {city.airportCode} · METAR锚定分钟预测</div>
          </div>
          <input type="date" value={date} onChange={(event) => { setDate(event.target.value); setSelectedId(null) }} className="h-8 rounded border border-slate-200 px-2 text-xs font-semibold text-slate-700" />
          <button type="button" onClick={() => void load()} title="刷新" className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /></button>
          <button type="button" onClick={onClose} title="关闭" className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50"><X size={16} /></button>
        </header>

        <div className="min-h-0 flex-1 overflow-auto p-4">
          {error ? <div className="rounded border border-rose-200 bg-rose-50 px-3 py-3 text-sm font-semibold text-rose-700">{error}</div> : null}
          {!error && !loading && !selected ? <div className="py-20 text-center text-sm text-slate-400">当日暂无Tomorrow下一报分析</div> : null}
          {selected ? (
            <div className="space-y-4">
              <div className="grid gap-2 md:grid-cols-4">
                <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[11px] font-bold text-slate-400">当前METAR</div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-950">{temp(selected.metarTempC, 1)} <span className="text-xs text-slate-500">{timeOnly(selected.metarObservedAtLocal)}</span></div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[11px] font-bold text-slate-400">目标下一报时间</div>
                  <div className="mt-1 flex items-center gap-2 font-mono text-lg font-bold text-slate-950"><ArrowRight size={16} />{timeOnly(selected.nextReportAtLocal)}</div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[11px] font-bold text-slate-400">Tomorrow 方向 / 预测变化</div>
                  <div className="mt-1 flex items-center gap-2"><DirectionBadge direction={selected.direction} /><span className="font-mono text-sm font-bold text-slate-800">{delta(selected.modelDeltaC)}</span></div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[11px] font-bold text-slate-400">METAR锚定下一报预估</div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-950">{temp(selected.anchoredNextTempC)}</div>
                </div>
              </div>

              <div className="rounded border border-blue-100 bg-blue-50/60 px-3 py-2 text-xs leading-relaxed text-slate-700">
                <span className="font-bold text-slate-900">计算方式：</span>
                当前实际 METAR {temp(selected.metarTempC, 1)}
                <span className="px-1 text-slate-400">+</span>
                Tomorrow.io 预测变化 {delta(selected.modelDeltaC)}
                <span className="px-1 text-slate-400">=</span>
                <span className="font-bold text-slate-950">下一报预估 {temp(selected.anchoredNextTempC)}</span>
                。下一份实际 METAR 到达后，只按上涨、持平、下降三个方向验证。
              </div>

              {selected.status !== 'complete' ? <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{selected.error || '数据不足'}</div> : null}

              <div className="rounded border border-slate-200 bg-white px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">Tomorrow.io 原始分钟预测</div>
                    <div className="mt-0.5 text-[11px] font-medium text-slate-400">蓝线为 Tomorrow.io 预测温度；橙色虚线为目标下一报时间，不是 METAR 实况线。</div>
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs font-semibold text-slate-500">
                    <span>云量 {selected.cloudCoverCurrentPct?.toFixed(0) ?? '--'}% → {selected.cloudCoverNextPct?.toFixed(0) ?? '--'}%</span>
                    <span>最大降水概率 {selected.precipitationProbabilityMaxPct?.toFixed(0) ?? '--'}%</span>
                    <span>风 {selected.windSpeedCurrentMps?.toFixed(1) ?? '--'} → {selected.windSpeedNextMps?.toFixed(1) ?? '--'} m/s</span>
                  </div>
                </div>
                <MinuteTemperatureChart rows={payload?.selectedMinuteRows ?? []} targetAt={selected.nextReportAtUtc} direction={selected.direction} timezone={city.timezone} />
              </div>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                <div className="rounded border border-slate-200 px-3 py-2 text-xs text-slate-600"><span className="font-bold text-slate-900">已验证</span><div className="mt-1 font-mono text-base font-bold">{payload?.stats.verifiedCount ?? 0}</div></div>
                <div className="rounded border border-slate-200 px-3 py-2 text-xs text-slate-600"><span className="font-bold text-slate-900">总命中</span><div className="mt-1 font-mono text-base font-bold">{payload?.stats.hitRate == null ? '--' : `${Math.round(payload.stats.hitRate * 100)}%`}</div></div>
                {(payload?.stats.byDirection ?? []).map((stat) => <div key={stat.direction} className="rounded border border-slate-200 px-3 py-2 text-xs text-slate-600"><span className="font-bold text-slate-900">{directionMeta[stat.direction].label}</span><div className="mt-1 font-mono text-base font-bold">{stat.hitRate == null ? '--' : `${Math.round(stat.hitRate * 100)}%`} <span className="text-xs text-slate-400">/{stat.count}</span></div></div>)}
              </div>

              <div className="overflow-hidden rounded border border-slate-200">
                <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-sm font-bold text-slate-900">今日预测记录</div>
                <div className="max-h-72 overflow-auto">
                  <table className="w-full min-w-[860px] table-fixed border-collapse text-left text-xs">
                    <colgroup><col className="w-[16%]" /><col className="w-[12%]" /><col className="w-[12%]" /><col className="w-[14%]" /><col className="w-[15%]" /><col className="w-[17%]" /><col className="w-[14%]" /></colgroup>
                    <thead className="sticky top-0 bg-white text-slate-500"><tr className="border-b border-slate-200"><th className="px-2 py-2" title="触发预测的实际 METAR">基准 METAR</th><th className="px-2 py-2" title="下一份 METAR 的目标时间">目标时间</th><th className="px-2 py-2">方向</th><th className="px-2 py-2" title="Tomorrow.io 对该窗口的预测温度变化">预测变化</th><th className="px-2 py-2" title="基准实际 METAR 加上 Tomorrow.io 预测变化">下一报预估</th><th className="px-2 py-2" title="目标窗口真实到达的 METAR 温度">实际 METAR</th><th className="px-2 py-2">方向验证</th></tr></thead>
                    <tbody>
                      {(payload?.rows ?? []).map((row) => (
                        <tr key={row.id} onClick={() => setSelectedId(row.id)} className={`cursor-pointer border-b border-slate-100 hover:bg-slate-50 ${row.id === selected.id ? 'bg-blue-50/60' : ''}`}>
                          <td className="px-2 py-2 font-mono font-semibold whitespace-nowrap">{timeOnly(row.metarObservedAtLocal)} · {temp(row.metarTempC, 1)}</td>
                          <td className="px-2 py-2 font-mono whitespace-nowrap">{timeOnly(row.nextReportAtLocal)}</td>
                          <td className="px-2 py-2"><DirectionBadge direction={row.direction} /></td>
                          <td className="px-2 py-2 font-mono font-bold whitespace-nowrap">{delta(row.modelDeltaC)}</td>
                          <td className="px-2 py-2 font-mono whitespace-nowrap">{temp(row.anchoredNextTempC)}</td>
                          <td className="px-2 py-2 font-mono whitespace-nowrap">{row.actualMetarTempC == null ? '等待' : temp(row.actualMetarTempC, 1)}</td>
                          <td className="px-2 py-2 whitespace-nowrap">{row.directionHit == null ? <span className="text-slate-400">待验证</span> : row.directionHit ? <span className="inline-flex items-center gap-1 font-bold text-emerald-700"><Check size={13} />命中</span> : <span className="font-bold text-rose-600">未命中</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <details className="rounded border border-slate-200 px-3 py-2 text-xs text-slate-600">
                <summary className="cursor-pointer font-bold text-slate-800">METAR原文</summary>
                <div className="mt-2 break-words font-mono leading-relaxed">{selected.metarRaw}</div>
              </details>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}
