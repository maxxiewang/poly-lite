'use client'

import { useEffect, useMemo, useState } from 'react'
import { RefreshCw, TrendingUp, X } from 'lucide-react'
import {
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import type { City } from '@/app/weatherlist/types'

type WuForecastHistoryRow = {
  id: number
  highF: number | null
  lowF: number | null
  calendarDayHighF: number | null
  calendarDayLowF: number | null
  collectedAtUtc: string
  forecastValidTimeLocal: string | null
  changedFields: string[]
}

type WuForecastHistoryResponse = {
  success: boolean
  targetLocalDate?: string | null
  history?: WuForecastHistoryRow[]
  error?: string
}

type ChartPoint = {
  id: number
  time: string
  timestamp: number
  value: number
  collectedAtUtc: string
  highLabel?: string
  lowLabel?: string
}

function convertTemperature(city: City, highF: number) {
  return city.country === '美国' ? highF : (highF - 32) * 5 / 9
}

function temperatureUnit(city: City) {
  return city.country === '美国' ? '°F' : '°C'
}

function formatTemperature(value: number, unit: string) {
  return `${value.toFixed(unit === '°F' ? 0 : 1)}${unit}`
}

function formatLocalTime(value: string, timezone: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '--:--'
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

function HistoryTooltip({
  active,
  payload,
  unit,
}: {
  active?: boolean
  payload?: Array<{ payload?: ChartPoint }>
  unit: string
}) {
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-lg">
      <div className="font-mono text-xs font-semibold text-slate-500">{point.time}</div>
      <div className="mt-1 text-sm font-bold text-slate-950">{formatTemperature(point.value, unit)}</div>
    </div>
  )
}

export function WuForecastHistoryDialog({
  city,
  targetLocalDate,
  onClose,
}: {
  city: City | null
  targetLocalDate: string | null
  onClose: () => void
}) {
  const [rows, setRows] = useState<WuForecastHistoryRow[]>([])
  const [resolvedDate, setResolvedDate] = useState(targetLocalDate)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!city) return
    const activeCity = city
    const controller = new AbortController()
    async function loadHistory() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams({ cityId: String(activeCity.id), history: '1' })
        if (targetLocalDate) params.set('date', targetLocalDate)
        const response = await fetch(`/api/focus-weather/wu-forecast?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        const payload = (await response.json()) as WuForecastHistoryResponse
        if (!response.ok || !payload.success) throw new Error(payload.error || 'WU 历史预测加载失败')
        setRows(payload.history ?? [])
        setResolvedDate(payload.targetLocalDate ?? targetLocalDate)
      } catch (loadError) {
        if (controller.signal.aborted) return
        setRows([])
        setError(loadError instanceof Error ? loadError.message : 'WU 历史预测加载失败')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void loadHistory()
    return () => controller.abort()
  }, [city, targetLocalDate])

  useEffect(() => {
    if (!city) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [city, onClose])

  const unit = city ? temperatureUnit(city) : '°C'
  const points = useMemo<ChartPoint[]>(() => {
    if (!city) return []
    return rows
      .filter((row): row is WuForecastHistoryRow & { highF: number } =>
        typeof row.highF === 'number' && Number.isFinite(row.highF),
      )
      .map((row) => ({
        id: row.id,
        time: formatLocalTime(row.collectedAtUtc, city.timezone),
        timestamp: Date.parse(row.collectedAtUtc),
        value: convertTemperature(city, row.highF),
        collectedAtUtc: row.collectedAtUtc,
      }))
      .filter((point) => Number.isFinite(point.timestamp))
  }, [city, rows])

  if (!city) return null

  const values = points.map((point) => point.value)
  const firstValue = values[0] ?? null
  const latestValue = values.at(-1) ?? null
  const minValue = values.length ? Math.min(...values) : null
  const maxValue = values.length ? Math.max(...values) : null
  const padding = unit === '°F' ? 2 : 1
  const yDomain = minValue == null || maxValue == null
    ? ['auto', 'auto']
    : [Math.floor(minValue - padding), Math.ceil(maxValue + padding)]
  const highIndex = maxValue == null ? -1 : values.indexOf(maxValue)
  const lowIndex = minValue == null ? -1 : values.indexOf(minValue)
  const chartPoints = points.map((point, index) => ({
    ...point,
    highLabel: index === highIndex ? formatTemperature(point.value, unit) : undefined,
    lowLabel: index === lowIndex && index !== highIndex ? formatTemperature(point.value, unit) : undefined,
  }))

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/45 px-3 py-5 backdrop-blur-sm sm:px-6"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${city.nameCn} WU 当日预测走势`}
        className="max-h-[92vh] w-full max-w-3xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                <TrendingUp size={17} />
              </span>
              <div className="min-w-0">
                <h2 className="truncate text-base font-bold text-slate-950">WU 当日最高温预测走势</h2>
                <div className="mt-0.5 truncate text-xs font-semibold text-slate-500">
                  {city.nameCn} · {city.airportCode || '--'} · {resolvedDate || '日期未知'} · 当地时间
                </div>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
            title="关闭"
            aria-label="关闭 WU 预测走势"
          >
            <X size={16} />
          </button>
        </div>

        <div className="max-h-[calc(92vh-64px)] overflow-y-auto p-4 sm:p-5">
          {loading ? (
            <div className="flex h-72 items-center justify-center gap-2 text-sm font-semibold text-slate-500">
              <RefreshCw size={17} className="animate-spin" />
              正在加载 WU 历史版本...
            </div>
          ) : error ? (
            <div className="flex h-72 items-center justify-center rounded-lg border border-rose-100 bg-rose-50 px-4 text-sm font-semibold text-rose-700">
              {error}
            </div>
          ) : points.length ? (
            <>
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
                  <div className="text-[11px] font-semibold text-slate-400">首次预测</div>
                  <div className="mt-0.5 font-mono text-base font-bold text-slate-900">
                    {firstValue == null ? '--' : formatTemperature(firstValue, unit)}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2">
                  <div className="text-[11px] font-semibold text-amber-600">当前预测</div>
                  <div className="mt-0.5 font-mono text-base font-bold text-slate-950">
                    {latestValue == null ? '--' : formatTemperature(latestValue, unit)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
                  <div className="text-[11px] font-semibold text-slate-400">版本数量</div>
                  <div className="mt-0.5 font-mono text-base font-bold text-slate-900">{points.length}</div>
                </div>
              </div>

              <div className="mt-4 h-[300px] w-full rounded-lg border border-slate-200 bg-white px-1 pb-2 pt-4 sm:px-3">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartPoints} margin={{ top: 18, right: 18, left: 4, bottom: 14 }}>
                    <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 4" vertical={false} />
                    <XAxis
                      dataKey="time"
                      tick={{ fill: '#64748b', fontSize: 11, fontFamily: 'monospace' }}
                      axisLine={{ stroke: '#cbd5e1' }}
                      tickLine={false}
                      minTickGap={22}
                    />
                    <YAxis
                      domain={yDomain}
                      allowDecimals={unit !== '°F'}
                      tick={{ fill: '#64748b', fontSize: 11, fontFamily: 'monospace' }}
                      axisLine={false}
                      tickLine={false}
                      width={46}
                      tickFormatter={(value: number) => `${value}${unit}`}
                    />
                    <Tooltip content={<HistoryTooltip unit={unit} />} />
                    <Line
                      type="linear"
                      dataKey="value"
                      stroke="#f59e0b"
                      strokeWidth={3}
                      dot={{ r: 4, fill: '#ffffff', stroke: '#f59e0b', strokeWidth: 2 }}
                      activeDot={{ r: 6, fill: '#f59e0b', stroke: '#ffffff', strokeWidth: 2 }}
                      isAnimationActive={false}
                    >
                      <LabelList
                        dataKey="highLabel"
                        position="top"
                        fill="#b45309"
                        fontSize={12}
                        fontWeight={700}
                      />
                      <LabelList
                        dataKey="lowLabel"
                        position="bottom"
                        fill="#475569"
                        fontSize={12}
                        fontWeight={700}
                      />
                    </Line>
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-500">
                <span>横轴：预测版本首次采集时间</span>
                <span>
                  当日波动区间 {minValue == null || maxValue == null ? '--' : `${formatTemperature(minValue, unit)}–${formatTemperature(maxValue, unit)}`}
                </span>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                Worker 每5分钟检查一次；预测内容未变化时不会重复入库，因此图中每个点代表一个新的 WU 预测版本。
              </p>
            </>
          ) : (
            <div className="flex h-72 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 text-center text-sm font-semibold text-slate-500">
              当天暂无已保存的 WU 预测版本
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
