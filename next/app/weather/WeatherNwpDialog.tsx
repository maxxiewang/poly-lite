'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw, X } from 'lucide-react'

import type { WeatherCity } from './cities'

type MetarPoint = { observedAtLocal: string; tempC: number | null }
type Model = { key: string; label: string; points: Array<{ time: string; temperature: number }> }
type NwpResponse = { success: boolean; date?: string; models?: Model[]; errors?: string[]; error?: string }
type Series = { key: string; label: string; color: string; dashed?: boolean; points: Array<{ minute: number; value: number }> }
type Card = { city: WeatherCity; date: string; metarRows: MetarPoint[] }

const WIDTH = 960
const HEIGHT = 260
const LEFT = 44
const RIGHT = 18
const TOP = 20
const BOTTOM = 32
const COLORS: Record<string, string> = { ecmwf_ifs: '#0f766e', dwd_icon: '#7c3aed', gfs_global: '#2563eb' }

function minuteOfDay(value: string) {
  const match = /(?:T| )(\d{2}):(\d{2})/.exec(value)
  if (!match) return null
  const minute = Number(match[1]) * 60 + Number(match[2])
  return minute >= 0 && minute < 1440 ? minute : null
}

function formatTemperature(value: number | null | undefined) {
  return value == null ? '—' : `${value.toFixed(1)}°C`
}

function makeSeries(date: string, models: Model[], metarRows: MetarPoint[]): Series[] {
  const observations = metarRows.flatMap((row) => {
    const minute = row.observedAtLocal.startsWith(date) ? minuteOfDay(row.observedAtLocal) : null
    return minute == null || row.tempC == null || !Number.isFinite(row.tempC) ? [] : [{ minute, value: row.tempC }]
  }).sort((a, b) => a.minute - b.minute)
  return [
    { key: 'metar', label: 'METAR 实况', color: '#ea580c', points: observations },
    ...models.map((model) => ({
      key: model.key,
      label: model.label,
      color: COLORS[model.key] ?? '#64748b',
      dashed: true,
      points: model.points.flatMap((point) => {
        const minute = point.time.startsWith(date) ? minuteOfDay(point.time) : null
        return minute == null || !Number.isFinite(point.temperature) ? [] : [{ minute, value: point.temperature }]
      }).sort((a, b) => a.minute - b.minute),
    })),
  ].filter((series) => series.points.length)
}

function peakFor(model: Model) {
  return model.points.reduce<{ time: string; temperature: number } | null>((best, point) =>
    best == null || point.temperature > best.temperature ? point : best, null)
}

export function WeatherNwpDialog({ card, onClose }: { card: Card; onClose: () => void }) {
  const { city, date, metarRows } = card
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
  const series = useMemo(() => makeSeries(date, models, metarRows), [date, models, metarRows])
  const values = series.flatMap((item) => item.points.map((point) => point.value))
  const min = values.length ? Math.floor(Math.min(...values) - 1) : 0
  const max = values.length ? Math.ceil(Math.max(...values) + 1) : 1
  const x = (minute: number) => LEFT + minute / 1440 * (WIDTH - LEFT - RIGHT)
  const y = (value: number) => TOP + (max - value) / Math.max(max - min, 1) * (HEIGHT - TOP - BOTTOM)
  const modelByKey = new Map(models.map((model) => [model.key, model]))
  const hours = Array.from({ length: 24 }, (_, hour) => hour)

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-2 sm:p-5" onMouseDown={onClose}>
      <section role="dialog" aria-modal="true" aria-label={`${city.nameCn} NWP 温度曲线`} className="flex max-h-[94vh] w-full max-w-[1120px] flex-col overflow-hidden border border-border bg-surface shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-3 py-3 sm:px-5">
          <div>
            <h2 className="text-base font-semibold text-foreground">{city.nameCn} · {city.airportCode} · 机场温度走势</h2>
            <p className="mt-1 font-mono text-[12px] text-subtle-foreground">{date} · 当地时间 {city.timezone} · 逐小时模型预报与 METAR 实况</p>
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

          {!loading && models.length ? <>
            <div className="grid gap-2 border-b border-border-muted bg-surface-muted px-3 py-3 sm:grid-cols-3 sm:px-5">
              {models.map((model) => {
                const peak = peakFor(model)
                return <div key={model.key} className="border border-border bg-surface px-3 py-2">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: COLORS[model.key] ?? '#64748b' }} />{model.label}</div>
                  <div className="mt-1 font-mono text-[13px] tabular-nums text-foreground">当日峰值 {formatTemperature(peak?.temperature)} <span className="text-subtle-foreground">{peak?.time.slice(11, 16) ?? '—'}</span></div>
                </div>
              })}
            </div>

            <div className="px-3 py-3 sm:px-5">
              <div className="mb-1 text-[12px] font-semibold text-muted-foreground">温度曲线 <span className="font-normal">· 横轴每格 1 小时</span></div>
              <div className="overflow-x-auto">
                <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="w-full min-w-[820px]" role="img" aria-label={`${date} ${city.nameCn} METAR 实况与逐小时 NWP 温度曲线`}>
                  {Array.from({ length: 25 }, (_, hour) => <g key={hour}>
                    <line x1={x(hour * 60)} x2={x(hour * 60)} y1={TOP} y2={HEIGHT - BOTTOM} stroke="currentColor" opacity={hour % 3 === 0 ? '0.16' : '0.08'} />
                    <text x={x(hour * 60)} y={HEIGHT - 8} textAnchor="middle" fontSize="10" fill="currentColor" opacity="0.65">{String(hour).padStart(2, '0')}</text>
                  </g>)}
                  {[min, (min + max) / 2, max].map((value) => <g key={value}>
                    <line x1={LEFT} x2={WIDTH - RIGHT} y1={y(value)} y2={y(value)} stroke="currentColor" opacity="0.12" />
                    <text x={LEFT - 5} y={y(value) + 4} textAnchor="end" fontSize="10" fill="currentColor" opacity="0.65">{value.toFixed(value % 1 ? 1 : 0)}°</text>
                  </g>)}
                  {series.map((item) => <g key={item.key}>
                    <polyline points={item.points.map((point) => `${x(point.minute)},${y(point.value)}`).join(' ')} fill="none" stroke={item.color} strokeWidth={item.key === 'metar' ? 2.8 : 2.2} strokeDasharray={item.dashed ? '5 4' : undefined} strokeLinejoin="round" strokeLinecap="round" />
                    {item.points.map((point, index) => <circle key={index} cx={x(point.minute)} cy={y(point.value)} r={item.key === 'metar' ? 3 : 2.5} fill={item.color}>
                      <title>{`${item.label} ${String(Math.floor(point.minute / 60)).padStart(2, '0')}:${String(point.minute % 60).padStart(2, '0')} ${formatTemperature(point.value)}`}</title>
                    </circle>)}
                  </g>)}
                </svg>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground">{series.map((item) => <span key={item.key} className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4" style={{ backgroundColor: item.color }} />{item.label}</span>)}</div>
            </div>

            <div className="border-t border-border-muted">
              <div className="px-3 py-2 text-[12px] font-semibold text-muted-foreground sm:px-5">逐小时温度明细</div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-[12px]">
                  <thead className="sticky top-0 bg-surface-muted font-mono text-subtle-foreground">
                    <tr><th className="border-y border-border-muted px-3 py-2 sm:pl-5">当地时间</th><th className="border-y border-border-muted px-3 py-2">METAR 实况</th>{['ecmwf_ifs', 'dwd_icon', 'gfs_global'].map((key) => <th key={key} className="border-y border-border-muted px-3 py-2">{modelByKey.get(key)?.label ?? ({ ecmwf_ifs: 'ECMWF IFS', dwd_icon: 'DWD ICON', gfs_global: 'NOAA GFS' } as Record<string, string>)[key]}</th>)}</tr>
                  </thead>
                  <tbody className="font-mono tabular-nums text-foreground">
                    {hours.map((hour) => {
                      const observations = series.find((item) => item.key === 'metar')?.points.filter((point) => Math.floor(point.minute / 60) === hour) ?? []
                      return <tr key={hour} className="border-b border-border-muted odd:bg-surface even:bg-surface-muted/40">
                        <th scope="row" className="whitespace-nowrap px-3 py-2 text-left font-semibold sm:pl-5">{String(hour).padStart(2, '0')}:00</th>
                        <td className="whitespace-nowrap px-3 py-2 text-orange-700 dark:text-orange-400">{observations.length ? observations.map((point) => `${String(Math.floor(point.minute / 60)).padStart(2, '0')}:${String(point.minute % 60).padStart(2, '0')} ${formatTemperature(point.value)}`).join(' · ') : '—'}</td>
                        {['ecmwf_ifs', 'dwd_icon', 'gfs_global'].map((key) => {
                          const point = modelByKey.get(key)?.points.find((item) => item.time.startsWith(`${date}T${String(hour).padStart(2, '0')}:`))
                          return <td key={key} className="whitespace-nowrap px-3 py-2" style={{ color: COLORS[key] }}>{formatTemperature(point?.temperature)}</td>
                        })}
                      </tr>
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </> : null}

          {response?.errors?.length ? <p className="px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400 sm:px-5">部分模型暂不可用：{response.errors.join('；')}</p> : null}
          <p className="border-t border-border-muted px-3 py-2 text-[11px] leading-5 text-subtle-foreground sm:px-5">来源：Open-Meteo 当前模型预报、AviationWeather METAR 实况。模型温度为机场坐标处的预报值；METAR 按实际报文时刻列出。它们不等于市场最终结算温度，也不是历史预报快照。</p>
        </div>
      </section>
    </div>
  )
}
