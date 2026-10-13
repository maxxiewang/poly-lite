'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Eye, LineChart, X } from 'lucide-react'

import type { WeatherCity } from './cities'
import { formatNwpPeak, type NwpCityOverview, type NwpHistory, type NwpOpinion, type NwpPeak, type NwpSourceHistory } from './nwp-opinion-types'

const SOURCES = [
  { key: 'qweather', label: '和风' },
  { key: 'tomorrow', label: 'Tomorrow.io' },
] as const

function sourceText(source: NonNullable<NwpCityOverview['sources']>['qweather']) {
  return source.current ? `${formatNwpPeak(source.current.peak)}（${source.current.capturedAtLocal.slice(11, 16)} 抓取）` : '暂无归档'
}

function isLate(city: WeatherCity, now: Date, capturedAtUtc: string | undefined) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: city.timezone, hour: '2-digit', hourCycle: 'h23' }).format(now))
  return hour >= 6 && hour <= 20 && (!capturedAtUtc || now.getTime() - Date.parse(capturedAtUtc) > 45 * 60_000)
}

export function NwpOpinionStatus({ city, date, now, overview, unread, loadFailed, onOpen }: {
  city: WeatherCity
  date: string
  now: Date
  overview: NwpCityOverview | null
  unread: boolean
  loadFailed: boolean
  onOpen: () => void
}) {
  const sources = overview?.status === 'available' && overview.date === date ? overview.sources : undefined
  const missing = sources && SOURCES.some(({ key }) => sources[key].captureCount > 0 && sources[key].missingHourlyCohorts.length > 0)
  const late = sources && SOURCES.some(({ key }) => sources[key].current && isLate(city, now, sources[key].current.capturedAtUtc))
  return <button type="button" onClick={onOpen} aria-label={`${city.nameCn}逐小时预报观察`} className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-border-muted bg-surface-muted px-3 py-1.5 text-left text-[12px] hover:bg-sky-50 dark:hover:bg-sky-400/10" title="查看两家逐小时预报的历次抓取与峰值变化">
    {sources ? <>
      <span className="font-mono tabular-nums text-pink-700 dark:text-pink-400">和风 {sourceText(sources.qweather)}</span>
      <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">Tomorrow.io {sourceText(sources.tomorrow)}</span>
      {unread ? <span title="与上次成功抓取相比，峰值时间变化或最高温变化至少 0.5°C；仅为预报变化提示" className="rounded-sm bg-amber-100 px-1 font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">有新变化</span> : null}
      {missing ? <span className="text-amber-700 dark:text-amber-400">小时档缺口</span> : null}
      {late ? <span className="text-amber-700 dark:text-amber-400">抓取滞后</span> : null}
      {loadFailed ? <span className="text-amber-700 dark:text-amber-400">摘要更新失败</span> : null}
    </> : <span className="text-subtle-foreground">{loadFailed || overview?.status === 'unavailable' ? '归档暂不可读' : '正在读取…'}</span>}
  </button>
}

function exactPeak(peak: NwpPeak | null) {
  if (!peak) return '—'
  const time = peak.firstLocal === peak.lastLocal ? peak.firstLocal : `${peak.firstLocal}–${peak.lastLocal}`
  return `${peak.temperatureC.toFixed(2)}°C · ${time}`
}

function PeakNeighbor({ opinion, offsetHours }: { opinion: NwpOpinion; offsetHours: number }) {
  if (!opinion.peak) return <span className="text-subtle-foreground">—</span>
  const [hour, minute] = opinion.peak.firstLocal.split(':').map(Number)
  const targetHour = hour + offsetHours
  if (targetHour < 0 || targetHour > 23) return <span className="text-subtle-foreground">—</span>
  const targetTime = `${String(targetHour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  const point = opinion.points.find((item) => item.time.slice(11, 16) === targetTime)
  if (!point) return <span className="text-subtle-foreground">—</span>
  const gap = Math.max(0, opinion.peak.temperatureC - point.temperature)
  return <span className="flex flex-col whitespace-nowrap">
    <span className="text-subtle-foreground">{targetTime}</span>
    <span className="text-foreground">{point.temperature.toFixed(2)}°C</span>
    <span className="text-[11px] text-muted-foreground">{gap < 0.005 ? '同峰值' : `低 ${gap.toFixed(2)}°C`}</span>
  </span>
}

function HourlyTable({ source }: { source: NwpSourceHistory }) {
  if (!source.hourly.length) return <p className="text-[12px] text-subtle-foreground">今天尚无可用的小时档。</p>
  return <div className="overflow-x-auto">
    <table className="w-full min-w-[1000px] border-collapse text-left text-[12px]">
      <thead className="text-subtle-foreground"><tr className="border-b border-border-muted">
        <th className="py-1 pr-3">小时档</th><th className="py-1 pr-3">抓取</th><th className="py-1 pr-3">预测最高</th>
        <th className="py-1 pr-3">峰前 3 小时</th><th className="py-1 pr-3">峰前 2 小时</th><th className="py-1 pr-3">峰前 1 小时</th><th className="py-1 pr-3">峰后 1 小时</th>
        <th className="py-1">覆盖至</th>
      </tr></thead>
      <tbody>{source.hourly.map((item) => <tr key={item.hourLocal} className="border-b border-border-muted/70">
        <td className="py-2 pr-3 font-mono">{item.hourLocal}</td>
        <td className="py-2 pr-3 font-mono">{item.capturedAtLocal.slice(11, 16)}</td>
        <td className="py-2 pr-3 whitespace-nowrap font-mono font-semibold">{exactPeak(item.peak)}</td>
        {[-3, -2, -1, 1].map((offset) => <td key={offset} className="py-2 pr-3 font-mono"><PeakNeighbor opinion={item} offsetHours={offset} /></td>)}
        <td className="py-2 font-mono">{item.lastCoveredLocal ?? '—'}</td>
      </tr>)}</tbody>
    </table>
    <p className="mt-2 text-[11px] text-subtle-foreground">以首个预测最高时刻为中心；差值只比较同一小时档的完整曲线，“—”表示该次抓取未覆盖。</p>
  </div>
}

function captureChange(current: NwpOpinion, previous: NwpOpinion | undefined) {
  if (!previous?.peak || !current.peak) return null
  const changedTime = previous.peak.firstLocal !== current.peak.firstLocal || previous.peak.lastLocal !== current.peak.lastLocal
  const changedTemperature = current.peak.temperatureC - previous.peak.temperatureC
  if (!changedTime && Math.abs(changedTemperature) < 0.5) return null
  return `${changedTime ? '峰值时间变化' : ''}${changedTime && changedTemperature ? ' · ' : ''}${changedTemperature ? `${changedTemperature > 0 ? '+' : ''}${changedTemperature.toFixed(1)}°C` : ''}`
}

function CaptureTable({ source }: { source: NwpSourceHistory }) {
  return <details className="mt-2 rounded-sm border border-border-muted px-2 py-1.5">
    <summary className="cursor-pointer text-[12px] font-medium">每次抓取（{source.captureCount} 次，含小时内短暂变化）</summary>
    <div className="mt-2 max-h-[260px] overflow-auto">
      <table className="w-full min-w-[550px] border-collapse text-left text-[12px]">
        <thead className="text-subtle-foreground"><tr className="border-b border-border-muted"><th className="py-1 pr-3">抓取</th><th className="py-1 pr-3">预测最高</th><th className="py-1 pr-3">覆盖至</th><th className="py-1">与上次比较</th></tr></thead>
        <tbody>{source.captures.map((item, index) => <tr key={item.capturedAtUtc} className="border-b border-border-muted/70">
          <td className="py-1 pr-3 font-mono">{item.capturedAtLocal.slice(11, 16)}</td>
          <td className="py-1 pr-3 font-mono">{formatNwpPeak(item.peak)}</td>
          <td className="py-1 pr-3 font-mono">{item.lastCoveredLocal ?? '—'}</td>
          <td className="py-1 text-amber-700 dark:text-amber-400">{captureChange(item, source.captures[index - 1]) ?? '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </details>
}

export function NwpOpinionDialog({ city, date, unread, onMarkSeen, onOpenCurve, onClose }: {
  city: WeatherCity
  date: string
  unread: boolean
  onMarkSeen: () => void
  onOpenCurve: () => void
  onClose: () => void
}) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [history, setHistory] = useState<NwpHistory | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onCloseRef.current() }
    window.addEventListener('keydown', onEscape)
    return () => { window.removeEventListener('keydown', onEscape); previousFocus?.focus() }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const load = async () => {
      try {
        const response = await fetch(`/api/weather-dashboard/nwp/opinions?cityId=${city.id}&date=${date}`, { cache: 'no-store', signal: controller.signal })
        const payload = await response.json() as NwpHistory & { error?: string }
        if (!response.ok) throw new Error(payload.error || '预报归档读取失败')
        if (!controller.signal.aborted) { setHistory(payload); setError(null) }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '预报归档读取失败')
      }
    }
    void load()
    const interval = window.setInterval(() => { if (!document.hidden) void load() }, 60_000)
    return () => { controller.abort(); window.clearInterval(interval) }
  }, [city.id, date])

  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-2 sm:p-5" onMouseDown={onClose}>
    <section role="dialog" aria-modal="true" aria-label={`${city.nameCn} NWP 预报观察`} className="flex max-h-[94vh] w-full max-w-[1180px] flex-col border border-border bg-surface shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
      <header className="flex items-start justify-between gap-3 border-b border-border px-3 py-3 sm:px-5">
        <div><h2 className="text-sm font-semibold text-foreground sm:text-base">逐小时预报观察</h2><p className="mt-1 font-mono text-[12px] text-subtle-foreground">{city.nameCn} · {city.airportCode} · {date} · {city.timezone}</p></div>
        <div className="flex items-center gap-2">
          {unread ? <button type="button" onClick={onMarkSeen} className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-[12px] hover:bg-surface-muted"><Eye size={12} />标记已看</button> : null}
          <button type="button" onClick={onOpenCurve} className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-[12px] hover:bg-surface-muted"><LineChart size={12} />打开曲线</button>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="关闭预报观察" className="rounded-sm border border-border p-1 hover:bg-surface-muted"><X size={15} /></button>
        </div>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3 sm:px-5">
        <p className="text-[12px] text-subtle-foreground">每个小时档都使用自己的完整曲线；表格按该档峰值时间比较前后温度，下方仍保留小时内每次成功抓取。预测最高只代表该次预报实际覆盖的剩余时段，并非实测或交易信号。</p>
        {error ? <p className="flex items-center gap-2 text-[12px] text-amber-700 dark:text-amber-400"><AlertTriangle size={13} />{error}</p> : null}
        {!history && !error ? <p className="text-[12px] text-subtle-foreground">正在读取预报历史…</p> : null}
        {history ? SOURCES.map(({ key, label }) => {
          const source = history.sources[key]
          return <section key={key} className="rounded-sm border border-border px-3 py-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1"><h3 className="font-semibold text-foreground">{label}</h3><span className="font-mono text-[12px] text-muted-foreground">最新抓取 {source.latestCapture?.capturedAtLocal.slice(11, 16) ?? '—'} · {formatNwpPeak(source.latestCapture?.peak ?? null)}</span></div>
            {source.missingHourlyCohorts.length ? <p className="mt-1 text-[12px] text-amber-700 dark:text-amber-400">无可用档位：{source.missingHourlyCohorts.join('、')}</p> : null}
            <div className="mt-2"><HourlyTable source={source} /></div>
            <CaptureTable source={source} />
          </section>
        }) : null}
      </div>
    </section>
  </div>
}
