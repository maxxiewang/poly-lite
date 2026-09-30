'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Info, RefreshCw, X } from 'lucide-react'

import type { WeatherCity } from './cities'
import type { NwsObservation } from './nws-observations'

type Model = { key: string; label: string; points: Array<{ time: string; temperature: number; capturedAtLocal?: string }> }
type QWeatherSnapshot = { capturedAtUtc: string; capturedAtLocal: string; points: Array<{ time: string; temperature: number }> }
type MetarRow = { observedAtLocal: string; tempC: number | null }
type NwsCard = { status: 'available' | 'empty' | 'failed' | 'unconfigured' | 'stale'; rows: NwsObservation[]; high: NwsObservation | null; sourceHref: string }
type SourceStatus = 'available' | 'no_today' | 'failed' | 'unconfigured'
type NwpResponse = { success: boolean; date?: string; models?: Model[]; qweatherSnapshots?: QWeatherSnapshot[]; errors?: string[]; error?: string; qweatherStatus?: SourceStatus; tomorrowStatus?: SourceStatus; tomorrow15mStatus?: SourceStatus }
type Card = { city: WeatherCity; date: string; metarRows: MetarRow[]; nws: NwsCard | null }

function formatTemperature(value: number | null | undefined) {
  return value == null ? '—' : `${value.toFixed(1)}°C`
}

type ModelStyle = { color: string; label: string; dashArray?: string }
const MODEL_STYLE: Record<string, ModelStyle> = {
  ecmwf_ifs: { color: '#0f766e', label: 'ECMWF' },
  dwd_icon: { color: '#7c3aed', label: 'DWD' },
  gfs_global: { color: '#2563eb', label: 'GFS' },
  hrrr_conus: { color: '#0891b2', label: 'HRRR' },
  qweather: { color: '#db2777', label: '和风' },
  qweather_archive: { color: '#db2777', label: '和风留痕', dashArray: '4 4' },
  qweather_snapshot: { color: '#c2410c', label: '和风历史快照', dashArray: '8 4' },
  tomorrow: { color: '#475569', label: 'Tomorrow.io 1 小时' },
  tomorrow_15m: { color: '#b45309', label: 'Tomorrow.io 15 分钟', dashArray: '5 4' },
}
const METAR_COLOR = '#f97316'
const NWS_COLOR = 'rgb(var(--foreground))'

const START_HOUR = 6
const END_HOUR = 21
const CHART_WIDTH = 960
const CHART_HEIGHT = 320
const CHART_LEFT = 54
const CHART_RIGHT = 24
const CHART_TOP = 28
const CHART_BOTTOM = 38

function subscribeToMobileViewport(onChange: () => void) {
  const media = window.matchMedia('(max-width: 639px)')
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

function useMobileViewport() {
  return useSyncExternalStore(subscribeToMobileViewport, () => window.matchMedia('(max-width: 639px)').matches, () => false)
}

type ChartPoint = { hour: number; value: number; time: string; settlementValue?: number; capturedAtLocal?: string }
type ChartSeries = { key: string; label: string; color: string; dashArray?: string; points: ChartPoint[]; peak: ChartPoint | null }
type SelectedReading = { key: string; label: string; color: string; value: number; time: string; detail?: string }

function chartPoints(model: Model, date: string): ChartPoint[] {
  return model.points.flatMap((point) => {
    if (!point.time.startsWith(`${date}T`) || !Number.isFinite(point.temperature)) return []
    const hour = Number(point.time.slice(11, 13)) + Number(point.time.slice(14, 16)) / 60
    return Number.isFinite(hour) && hour >= START_HOUR && hour <= END_HOUR
      ? [{ hour, value: point.temperature, time: point.time.slice(11, 16), capturedAtLocal: point.capturedAtLocal }]
      : []
  }).sort((a, b) => a.hour - b.hour)
}

function modelPeak(models: Model[], key: string, date: string): ChartPoint | null {
  const model = models.find((item) => item.key === key)
  return model ? chartPoints(model, date).reduce<ChartPoint | null>((best, point) => best == null || point.value > best.value ? point : best, null) : null
}

function CombinedCurve({ models, metarRows, nwsRows, date, selectedReading, onSelectReading }: { models: Model[]; metarRows: MetarRow[]; nwsRows: NwsObservation[]; date: string; selectedReading: SelectedReading | null; onSelectReading: (reading: SelectedReading) => void }) {
  const mobile = useMobileViewport()
  const chartWidth = mobile ? 350 : CHART_WIDTH
  const chartHeight = mobile ? 330 : CHART_HEIGHT
  const chartLeft = mobile ? 48 : CHART_LEFT
  const chartRight = mobile ? 12 : CHART_RIGHT
  const [hiddenSeriesKeys, setHiddenSeriesKeys] = useState<string[]>(() => nwsRows.length ? ['metar'] : [])
  const toggleSeries = (key: string) => {
    setHiddenSeriesKeys((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key])
  }
  const series: ChartSeries[] = models.map((model) => {
    const style: ModelStyle = MODEL_STYLE[model.key] ?? { color: '#64748b', label: model.label }
    const points = chartPoints(model, date)
    const peak = points.reduce<ChartPoint | null>((best, point) => best == null || point.value > best.value ? point : best, null)
    return { key: model.key, label: model.key === 'qweather_snapshot' ? model.label : style.label, color: style.color, dashArray: style.dashArray, points, peak }
  }).filter((model) => model.points.length)

  const metarPoints = metarRows.flatMap((row) => {
    if (!row.observedAtLocal.startsWith(`${date} `) || row.tempC == null || !Number.isFinite(row.tempC)) return []
    const time = row.observedAtLocal.slice(11, 16)
    const hour = Number(time.slice(0, 2)) + Number(time.slice(3, 5)) / 60
    return hour >= START_HOUR && hour <= END_HOUR ? [{ hour, value: row.tempC, time }] : []
  }).sort((a, b) => a.hour - b.hour)

  const nwsPoints = nwsRows.flatMap((row) => {
    if (!row.observedAtLocal.startsWith(`${date} `)) return []
    const time = row.observedAtLocal.slice(11, 16)
    const hour = Number(time.slice(0, 2)) + Number(time.slice(3, 5)) / 60
    return hour >= START_HOUR && hour <= END_HOUR ? [{ hour, value: row.rawTempC, settlementValue: row.settlementTempC, time }] : []
  }).sort((a, b) => a.hour - b.hour)

  if (!series.length && !metarPoints.length && !nwsPoints.length) return <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-sm text-slate-500">当前没有 06:00–21:00 的温度数据。</p>

  const visibleSeries = series.filter((model) => !hiddenSeriesKeys.includes(model.key))
  const visibleMetarPoints = hiddenSeriesKeys.includes('metar') ? [] : metarPoints
  const visibleNwsPoints = hiddenSeriesKeys.includes('nws') ? [] : nwsPoints
  const values = [...visibleSeries.flatMap((model) => model.points.map((point) => point.value)), ...visibleMetarPoints.map((point) => point.value), ...visibleNwsPoints.map((point) => point.value)]
  const minimum = Math.floor(Math.min(...(values.length ? values : [0])) - 1)
  const maximum = Math.ceil(Math.max(...(values.length ? values : [0])) + 1)
  const range = Math.max(maximum - minimum, 1)
  const temperatureTicks = Array.from({ length: 5 }, (_, index) => minimum + index * range / 4)
  const x = (hour: number) => chartLeft + (hour - START_HOUR) / (END_HOUR - START_HOUR) * (chartWidth - chartLeft - chartRight)
  const y = (value: number) => CHART_TOP + (maximum - value) / range * (chartHeight - CHART_TOP - CHART_BOTTOM)
  const metarPeak = visibleMetarPoints.reduce<ChartPoint | null>((best, point) => best == null || point.value > best.value ? point : best, null)
  const nwsPeak = visibleNwsPoints.reduce<ChartPoint | null>((best, point) => best == null || (point.settlementValue ?? point.value) > (best.settlementValue ?? best.value) ? point : best, null)

  const legend = [
    ...(nwsPoints.length ? [{ key: 'nws', label: 'NWS 实况', color: NWS_COLOR, peak: nwsPoints.reduce<ChartPoint | null>((best, point) => best == null || (point.settlementValue ?? point.value) > (best.settlementValue ?? best.value) ? point : best, null) }] : []),
    ...(metarPoints.length ? [{ key: 'metar', label: 'METAR', color: METAR_COLOR, peak: metarPoints.reduce<ChartPoint | null>((best, point) => best == null || point.value > best.value ? point : best, null) }] : []),
    ...series.map(({ key, label, color, peak }) => ({ key, label, color, peak })),
  ]

  return <div className="p-2 sm:p-4">
    <div className="rounded-xl border border-border bg-surface-muted/50 px-2 py-3 sm:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] font-medium text-muted-foreground">
        {legend.map((item) => {
          const hidden = hiddenSeriesKeys.includes(item.key)
          const peak = item.peak
          return <span key={item.key} className="inline-flex items-center gap-0.5">
            <button type="button" onClick={() => toggleSeries(item.key)} aria-pressed={!hidden} title={`${hidden ? '显示' : '隐藏'} ${item.label} 曲线`} className={`inline-flex cursor-pointer items-center gap-1.5 transition hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${hidden ? 'text-subtle-foreground line-through opacity-60' : ''}`}>
              <span className="h-2.5 w-2.5 rounded-full border" style={{ backgroundColor: hidden ? 'transparent' : item.color, borderColor: item.color }} />{item.label}
            </button>
            {peak && item.key !== 'qweather' && item.key !== 'tomorrow' ? <button type="button" onClick={() => onSelectReading({ key: item.key, label: item.label, color: item.color, value: item.key === 'nws' ? peak.settlementValue ?? peak.value : peak.value, time: peak.time, detail: item.key === 'nws' ? `原始 ${formatTemperature(peak.value)}` : peak.capturedAtLocal ? `${peak.capturedAtLocal.slice(11)} 抓取` : undefined })} aria-label={`查看 ${item.label} 最高温`} title={`查看 ${item.label} 最高温`} className="inline-flex rounded-sm p-0.5 text-subtle-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"><Info size={12} /></button> : null}
          </span>
        })}
      </div>
      {values.length ? <div className="mt-2 overflow-x-auto pb-1">
      <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} className="block w-full sm:min-w-[760px]" role="img" aria-label={`${date} 机场实况与模型温度曲线，含 NWS 实况和 Tomorrow.io 15 分钟预报，06:00–21:00`}>
        {Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, index) => START_HOUR + index).filter((hour) => !mobile || (hour - START_HOUR) % 3 === 0).map((hour) => <g key={hour}>
          <line x1={x(hour)} x2={x(hour)} y1={CHART_TOP} y2={chartHeight - CHART_BOTTOM} stroke="#94a3b8" strokeOpacity="0.2" strokeDasharray="4 6" />
          <text x={x(hour)} y={chartHeight - 10} textAnchor="middle" fontSize={mobile ? 12 : 10} fill="#94a3b8">{String(hour).padStart(2, '0')}:00</text>
        </g>)}
        {temperatureTicks.map((value) => <g key={value}>
          <line x1={chartLeft} x2={chartWidth - chartRight} y1={y(value)} y2={y(value)} stroke="#94a3b8" strokeOpacity="0.24" strokeDasharray="4 6" />
          <text x={chartLeft - 8} y={y(value) + 4} textAnchor="end" fontSize={mobile ? 12 : 10} fill="#94a3b8">{value.toFixed(1)}°C</text>
        </g>)}
        <line x1={chartLeft} x2={chartLeft} y1={CHART_TOP} y2={chartHeight - CHART_BOTTOM} stroke="#94a3b8" strokeOpacity="0.5" />
        <line x1={chartLeft} x2={chartWidth - chartRight} y1={chartHeight - CHART_BOTTOM} y2={chartHeight - CHART_BOTTOM} stroke="#94a3b8" strokeOpacity="0.5" />
        {visibleSeries.map((model) => <g key={model.key}>
          {model.key === 'qweather_archive'
            ? model.points.slice(1).map((point, index) => {
              const previous = model.points[index]
              return point.hour - previous.hour <= 1.01 ? <line key={point.time} x1={x(previous.hour)} y1={y(previous.value)} x2={x(point.hour)} y2={y(point.value)} stroke={model.color} strokeWidth="3" strokeDasharray={model.dashArray} strokeLinecap="round" /> : null
            })
            : <polyline points={model.points.map((point) => `${x(point.hour)},${y(point.value)}`).join(' ')} fill="none" stroke={model.color} strokeWidth={model.key === 'tomorrow_15m' ? 2.5 : 3} strokeDasharray={model.dashArray} strokeLinecap="round" strokeLinejoin="round" />}
          {model.points.map((point) => {
            const labelled = point === model.peak && point.hour !== START_HOUR && point.hour !== END_HOUR && (model.key === 'qweather' || model.key === 'qweather_archive' || model.key === 'qweather_snapshot' || model.key === 'tomorrow')
            const labelOffset = model.key === 'qweather' || model.key === 'qweather_archive' ? 20 : -10
            const selected = selectedReading?.key === model.key && selectedReading.time === point.time
            return <g key={point.time} onClick={() => onSelectReading({ key: model.key, label: model.label, color: model.color, value: point.value, time: point.time, detail: point.capturedAtLocal ? `${point.capturedAtLocal.slice(11)} 抓取` : undefined })} className="cursor-pointer">
              <circle cx={x(point.hour)} cy={y(point.value)} r={selected ? 5 : point === model.peak ? 4 : model.key === 'tomorrow_15m' ? 2 : 3} fill={model.color} stroke={selected ? 'white' : 'none'} strokeWidth={selected ? 2 : 0}><title>{`${model.label} ${point.time} ${formatTemperature(point.value)}${point.capturedAtLocal ? ` · ${point.capturedAtLocal.slice(11)} 抓取` : ''}`}</title></circle>
              <circle cx={x(point.hour)} cy={y(point.value)} r={mobile ? 9 : 7} fill="transparent" />
              {labelled ? <text x={x(point.hour)} y={y(point.value) + labelOffset} textAnchor="middle" fontSize={mobile ? 12 : 10} fontWeight="600" fill={model.color} paintOrder="stroke" stroke="white" strokeWidth="3">{formatTemperature(point.value)}</text> : null}
            </g>
          })}
        </g>)}
        {visibleMetarPoints.length ? <g>
          {visibleMetarPoints.length > 1 ? <polyline points={visibleMetarPoints.map((point) => `${x(point.hour)},${y(point.value)}`).join(' ')} fill="none" stroke={METAR_COLOR} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /> : null}
          {visibleMetarPoints.map((point, index) => <g key={`${point.time}-${index}`} onClick={() => onSelectReading({ key: 'metar', label: 'METAR', color: METAR_COLOR, value: point.value, time: point.time })} className="cursor-pointer">
            <circle cx={x(point.hour)} cy={y(point.value)} r={selectedReading?.key === 'metar' && selectedReading.time === point.time ? 5 : point === metarPeak ? 4.5 : 3.5} fill={METAR_COLOR}><title>{`METAR ${point.time} ${formatTemperature(point.value)}`}</title></circle>
            <circle cx={x(point.hour)} cy={y(point.value)} r={mobile ? 9 : 7} fill="transparent" />
          </g>)}
        </g> : null}
        {visibleNwsPoints.length ? <g>
          {visibleNwsPoints.length > 1 ? <polyline points={visibleNwsPoints.map((point) => `${x(point.hour)},${y(point.value)}`).join(' ')} fill="none" stroke={NWS_COLOR} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" /> : null}
          {visibleNwsPoints.map((point, index) => <g key={`${point.time}-${index}`} onClick={() => onSelectReading({ key: 'nws', label: 'NWS 实况', color: NWS_COLOR, value: point.settlementValue ?? point.value, time: point.time, detail: `原始 ${formatTemperature(point.value)}` })} className="cursor-pointer">
            <circle cx={x(point.hour)} cy={y(point.value)} r={selectedReading?.key === 'nws' && selectedReading.time === point.time ? 5 : point === nwsPeak ? 4 : 3} fill={NWS_COLOR}><title>{`NWS ${point.time} ${point.settlementValue}°C · 原始 ${formatTemperature(point.value)}`}</title></circle>
            <circle cx={x(point.hour)} cy={y(point.value)} r={mobile ? 10 : 8} fill="transparent" />
            {point === nwsPeak && point.hour !== START_HOUR && point.hour !== END_HOUR ? <text x={x(point.hour)} y={y(point.value) - 11} textAnchor="middle" fontSize={mobile ? 12 : 10} fontWeight="600" fill={NWS_COLOR} paintOrder="stroke" stroke="white" strokeWidth="3">{point.settlementValue}°C</text> : null}
          </g>)}
        </g> : null}
      </svg>
      </div> : <p className="mt-3 border border-dashed border-border px-4 py-10 text-center text-[13px] text-subtle-foreground">已隐藏全部曲线。</p>}
    </div>
  </div>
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
  const [selectedReading, setSelectedReading] = useState<SelectedReading | null>(null)
  const [selectedSnapshotUtc, setSelectedSnapshotUtc] = useState('')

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
    setSelectedReading(null)
    setSelectedSnapshotUtc('')
    fetch(`/api/weather-dashboard/nwp?cityId=${city.id}${refreshKey ? '&refresh=1' : ''}`, { signal: controller.signal, cache: 'no-store' })
      .then(async (result) => {
        const payload = await result.json() as NwpResponse
        if (!result.ok || !payload.success) throw new Error(payload.error || '模型请求失败')
        if (payload.date !== date) throw new Error('模型日期与市场当地日期不一致，请刷新卡片')
        if (!payload.models?.length && payload.qweatherSnapshots?.length) setSelectedSnapshotUtc(payload.qweatherSnapshots[0].capturedAtUtc)
        setResponse(payload)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '模型请求失败')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [city.id, date, refreshKey])

  const snapshots = response?.qweatherSnapshots ?? []
  const selectedSnapshot = snapshots.find((snapshot) => snapshot.capturedAtUtc === selectedSnapshotUtc)
  const models = selectedSnapshot ? [...(response?.models ?? []), {
    key: 'qweather_snapshot', label: `和风快照 ${selectedSnapshot.capturedAtLocal.slice(11, 16)}`,
    points: selectedSnapshot.points.map((point) => ({ ...point, capturedAtLocal: selectedSnapshot.capturedAtLocal })),
  }] : response?.models ?? []
  const qweatherPeak = modelPeak(models, 'qweather', date)
  const qweatherArchivedPeak = modelPeak(models, 'qweather_archive', date)
  const qweatherSnapshotPeak = modelPeak(models, 'qweather_snapshot', date)
  const tomorrowPeak = modelPeak(models, 'tomorrow', date)

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-2 sm:p-5" onMouseDown={onClose}>
      <section role="dialog" aria-modal="true" aria-label={`${city.nameCn} NWP 温度曲线`} className="flex max-h-[94vh] w-full max-w-[1120px] flex-col overflow-hidden border border-border bg-surface shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <h2 className="text-sm font-semibold text-foreground sm:text-base">机场实况与模型温度曲线</h2>
              {selectedReading ? <span aria-live="polite" className="font-mono text-[12px] font-semibold tabular-nums" style={{ color: selectedReading.color }}>{selectedReading.label}: {selectedReading.key === 'nws' ? `${selectedReading.value}°C` : formatTemperature(selectedReading.value)} · {selectedReading.time}{selectedReading.detail ? ` · ${selectedReading.detail}` : ''}</span> : null}
            </div>
            <p className="mt-1 font-mono text-[12px] text-subtle-foreground">{city.nameCn} · {city.airportCode} · {date} · {city.timezone}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading} className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-[12px] text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:opacity-50"><RefreshCw size={12} className={loading ? 'animate-spin' : ''} />刷新</button>
            <button ref={closeButtonRef} type="button" onClick={onClose} aria-label="关闭曲线" className="rounded-sm border border-border p-1 text-muted-foreground hover:bg-surface-muted hover:text-foreground"><X size={15} /></button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {!loading && !error && (city.experience.score ?? -1) >= 3 ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-muted px-3 py-2 text-[12px] sm:px-5">
            <label htmlFor="qweather-snapshot" className="font-medium text-foreground">和风历史抓取</label>
            <select id="qweather-snapshot" value={selectedSnapshotUtc} onChange={(event) => { setSelectedSnapshotUtc(event.target.value); setSelectedReading(null) }} disabled={!snapshots.length} className="max-w-full rounded-sm border border-border bg-surface px-2 py-1 font-mono text-foreground disabled:opacity-50">
              <option value="">不叠加快照</option>
              {snapshots.map((snapshot) => <option key={snapshot.capturedAtUtc} value={snapshot.capturedAtUtc}>{snapshot.capturedAtLocal.slice(11, 16)} 抓取 · {snapshot.points.length} 个时点</option>)}
            </select>
            <span className="text-subtle-foreground">{snapshots.length ? '选中后显示该次抓取时看到的后续预报' : '今天尚无抓取记录'}</span>
          </div> : null}
          {error ? <p className="m-4 border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-400">{error}</p> : null}
          {loading ? <p className="px-4 py-6 text-center font-mono text-[13px] text-subtle-foreground">正在读取逐小时温度预报…</p> : null}
          {!loading && !error && !models.length ? <p className="px-4 py-6 text-center text-[13px] text-subtle-foreground">当天没有可用的模型预报或历史快照</p> : null}

          {!loading && (models.length || card.metarRows.length || card.nws?.rows.length) ? <CombinedCurve models={models} metarRows={card.metarRows} nwsRows={card.nws?.rows ?? []} date={date} selectedReading={selectedReading} onSelectReading={setSelectedReading} /> : null}

          {response?.errors?.length ? <p className="px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400 sm:px-5">部分模型暂不可用：{response.errors.join('；')}</p> : null}
          {response?.qweatherStatus === 'unconfigured' ? <p className="px-3 py-1 text-[12px] text-subtle-foreground sm:px-5">和风天气暂未启用。</p> : null}
          {response?.qweatherStatus === 'no_today' ? <p className="px-3 py-1 text-[12px] text-subtle-foreground sm:px-5">和风天气只返回当前之后的预报；已过去的时段暂无采集留痕。</p> : null}
          {response?.tomorrowStatus === 'unconfigured' ? <p className="px-3 py-1 text-[12px] text-subtle-foreground sm:px-5">Tomorrow.io 暂未启用。</p> : null}
          {response?.tomorrowStatus === 'no_today' ? <p className="px-3 py-1 text-[12px] text-subtle-foreground sm:px-5">Tomorrow.io 只返回当前之后的预报，今天的图表时段暂无数据。</p> : null}
          {response?.tomorrow15mStatus === 'no_today' ? <p className="px-3 py-1 text-[12px] text-subtle-foreground sm:px-5">Tomorrow.io 15 分钟预报仅覆盖未来约 6 小时，今天的图表时段暂无数据。</p> : null}
          {response ? <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border-muted px-3 py-2 font-mono text-[12px] tabular-nums sm:px-5">
            <span className="text-pink-700 dark:text-pink-400">和风留痕：{qweatherArchivedPeak ? `最高 ${formatTemperature(qweatherArchivedPeak.value)} · ${qweatherArchivedPeak.time}` : '暂无已过时段数据'}</span>
            <span className="text-pink-700 dark:text-pink-400">和风剩余预报：{qweatherPeak ? `最高 ${formatTemperature(qweatherPeak.value)} · ${qweatherPeak.time}` : '暂无剩余时段数据'}</span>
            {selectedSnapshot ? <span className="text-orange-700 dark:text-orange-400">{selectedSnapshot.capturedAtLocal.slice(11, 16)} 快照：{qweatherSnapshotPeak ? `最高 ${formatTemperature(qweatherSnapshotPeak.value)} · ${qweatherSnapshotPeak.time}` : '暂无当日数据'}</span> : null}
            <span className="text-slate-700 dark:text-slate-300">Tomorrow.io 1 小时：{tomorrowPeak ? `最高 ${formatTemperature(tomorrowPeak.value)} · ${tomorrowPeak.time}` : '暂无当日数据'}</span>
          </div> : null}
        </div>
      </section>
    </div>
  )
}
