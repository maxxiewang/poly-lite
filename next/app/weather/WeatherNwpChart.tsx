'use client'

import { useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'

type MetarPoint = { observedAtLocal: string; tempC: number | null }
type Model = { key: string; label: string; points: Array<{ time: string; temperature: number }> }
type NwpResponse = { success: boolean; date?: string; models?: Model[]; errors?: string[]; error?: string }
type Series = { key: string; label: string; color: string; dashed?: boolean; points: Array<{ minute: number; value: number }> }

const WIDTH = 720
const HEIGHT = 180
const LEFT = 38
const RIGHT = 12
const TOP = 12
const BOTTOM = 26
const COLORS: Record<string, string> = { ecmwf_ifs: '#0f766e', dwd_icon: '#7c3aed', gfs_global: '#2563eb' }

function minuteOfDay(value: string) {
  const match = /(?:T| )(\d{2}):(\d{2})/.exec(value)
  if (!match) return null
  const minute = Number(match[1]) * 60 + Number(match[2])
  return minute >= 0 && minute < 1440 ? minute : null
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

export function WeatherNwpChart({ cityId, date, metarRows }: { cityId: number; date: string; metarRows: MetarPoint[] }) {
  const [response, setResponse] = useState<NwpResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setResponse(null)
    fetch(`/api/weather-dashboard/nwp?cityId=${cityId}${refreshKey ? '&refresh=1' : ''}`, { signal: controller.signal, cache: 'no-store' })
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
  }, [cityId, date, refreshKey])

  const series = useMemo(() => makeSeries(date, response?.models ?? [], metarRows), [date, response, metarRows])
  const values = series.flatMap((item) => item.points.map((point) => point.value))
  const min = values.length ? Math.floor(Math.min(...values) - 1) : 0
  const max = values.length ? Math.ceil(Math.max(...values) + 1) : 1
  const x = (minute: number) => LEFT + minute / 1440 * (WIDTH - LEFT - RIGHT)
  const y = (value: number) => TOP + (max - value) / Math.max(max - min, 1) * (HEIGHT - TOP - BOTTOM)

  return (
    <div className="border-b border-border-muted bg-surface-muted px-3 py-2.5">
      <div className="mb-2 flex items-center justify-between gap-2 text-[12px]">
        <span className="font-semibold text-foreground">机场温度走势 <span className="font-normal text-subtle-foreground">· 当地时间 · 模型逐小时预报</span></span>
        <button type="button" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground disabled:opacity-50" title="重新读取模型"><RefreshCw size={12} className={loading ? 'animate-spin' : ''} />刷新</button>
      </div>
      {error ? <p className="text-[12px] text-rose-600 dark:text-rose-400">{error}</p> : null}
      {loading && !response ? <p className="text-[12px] text-subtle-foreground">正在读取 ECMWF、DWD 和 GFS…</p> : null}
      {values.length ? (
        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="min-w-[560px] w-full" role="img" aria-label={`${date} 机场 METAR 实况与 NWP 逐小时温度预测曲线`}>
            {[0, 6, 12, 18, 24].map((hour) => <g key={hour}>
              <line x1={x(hour * 60)} x2={x(hour * 60)} y1={TOP} y2={HEIGHT - BOTTOM} stroke="currentColor" opacity="0.12" />
              <text x={x(hour * 60)} y={HEIGHT - 6} textAnchor="middle" fontSize="11" fill="currentColor" opacity="0.65">{String(hour).padStart(2, '0')}</text>
            </g>)}
            {[min, (min + max) / 2, max].map((value) => <g key={value}>
              <line x1={LEFT} x2={WIDTH - RIGHT} y1={y(value)} y2={y(value)} stroke="currentColor" opacity="0.12" />
              <text x={LEFT - 5} y={y(value) + 4} textAnchor="end" fontSize="10" fill="currentColor" opacity="0.65">{value.toFixed(value % 1 ? 1 : 0)}°</text>
            </g>)}
            {series.map((item) => <g key={item.key}>
              <polyline points={item.points.map((point) => `${x(point.minute)},${y(point.value)}`).join(' ')} fill="none" stroke={item.color} strokeWidth={item.key === 'metar' ? 2.8 : 2} strokeDasharray={item.dashed ? '5 4' : undefined} strokeLinejoin="round" strokeLinecap="round" />
              {item.key === 'metar' ? item.points.map((point, index) => <circle key={index} cx={x(point.minute)} cy={y(point.value)} r="2.5" fill={item.color}><title>{`${String(Math.floor(point.minute / 60)).padStart(2, '0')}:${String(point.minute % 60).padStart(2, '0')} ${point.value.toFixed(1)}°C`}</title></circle>) : null}
            </g>)}
          </svg>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">{series.map((item) => <span key={item.key} className="inline-flex items-center gap-1"><span className="h-0.5 w-3" style={{ backgroundColor: item.color }} />{item.label}</span>)}</div>
        </div>
      ) : !loading && !error ? <p className="text-[12px] text-subtle-foreground">当天没有可绘制的温度数据</p> : null}
      {response?.errors?.length ? <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">部分模型暂不可用：{response.errors.join('；')}</p> : null}
      <p className="mt-1 text-[11px] text-subtle-foreground">来源：Open-Meteo 模型预报与 AviationWeather METAR；曲线是预报和实况，不代表市场结算温度。</p>
    </div>
  )
}
