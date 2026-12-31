'use client'

import { DialogModelPeaks } from './NwpModelPeakStatus'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight, Info, RefreshCw, X } from 'lucide-react'

import { supportsHourlyForecastSnapshots, type WeatherCity } from './cities'
import type { MadisCurveResponse, MadisCurveRow } from './madis-types'
import { hourlyForecastSnapshotSlots, type QWeatherSnapshot, type QWeatherSnapshotSlot } from './qweather-snapshot-slots'
import { marketTemperatureAxis, formatTemperature, temperatureInUnit, type TemperatureUnit } from './temperature-display'

type Model = { key: string; label: string; points: Array<{ time: string; temperature: number; capturedAtLocal?: string }> }
type MetarRow = { observedAtLocal: string; tempC: number | null }
type SourceStatus = 'empty' | 'available' | 'no_today' | 'failed' | 'unconfigured'
type NwpResponse = { success: boolean; date?: string; models?: Model[]; qweatherSnapshots?: QWeatherSnapshot[]; tomorrowSnapshots?: QWeatherSnapshot[]; errors?: string[]; error?: string; qweatherStatus?: SourceStatus; tomorrowStatus?: SourceStatus; tomorrow15mStatus?: SourceStatus }
type Card = { city: WeatherCity; date: string; metarRows: MetarRow[] }


type ModelStyle = { color: string; label: string; dashArray?: string }
const MODEL_STYLE: Record<string, ModelStyle> = {
  ecmwf_ifs: { color: '#0f766e', label: 'ECMWF' },
  dwd_icon: { color: '#7c3aed', label: 'DWD' },
  gfs_global: { color: '#2563eb', label: 'GFS' },
  hrrr_conus: { color: '#0891b2', label: 'HRRR' },
  qweather: { color: '#db2777', label: '和风' },
  tomorrow: { color: '#475569', label: 'Tomorrow.io 1 小时' },
  tomorrow_15m: { color: '#b45309', label: 'Tomorrow.io 15 分钟', dashArray: '5 4' },
}
const METAR_COLOR = '#f97316'
const MADIS_COLOR = '#16a34a'
const MADIS_MAX_GAP_MS = 5 * 60_000

const START_HOUR = 0
const END_HOUR = 24
const CHART_WIDTH = 960
const CHART_HEIGHT = 320
const CHART_LEFT = 54
const CHART_RIGHT = 42
const CHART_TOP = 28
const CHART_BOTTOM = 38
const SNAPSHOT_COLORS = ['#c2410c', '#0369a1', '#7e22ce', '#a16207', '#0f766e', '#be185d', '#4d7c0f', '#4338ca', '#b91c1c', '#0e7490', '#6d28d9', '#92400e', '#15803d', '#c026d3', '#1d4ed8', '#9f1239']

function snapshotColor(hour: number, source: 'qweather' | 'tomorrow') {
  return SNAPSHOT_COLORS[(hour - START_HOUR + (source === 'tomorrow' ? 5 : 0)) % SNAPSHOT_COLORS.length]
}

function subscribeToMobileViewport(onChange: () => void) {
  const media = window.matchMedia('(max-width: 639px)')
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

function useMobileViewport() {
  return useSyncExternalStore(subscribeToMobileViewport, () => window.matchMedia('(max-width: 639px)').matches, () => false)
}

type ChartPoint = { hour: number; value: number; time: string; capturedAtLocal?: string }
type ChartSeries = { key: string; label: string; color: string; dashArray?: string; points: ChartPoint[]; peak: ChartPoint | null }
type SelectedReading = { key: string; label: string; color: string; value: number; time: string; detail?: string; id?: string }

type MadisPoint = ChartPoint & { row: MadisCurveRow; observedAt: number }

function madisDetail(point: MadisPoint) {
  const original = point.row.wholeDegree ? `${point.value}°C（整数）` : formatTemperature(point.value, 'C')
  return point.row.wholeDegree
    ? `原始 ${original} · 量化区间 ${formatTemperature(point.value - 0.5, 'F')}–${formatTemperature(point.value + 0.5, 'F')}`
    : `原始 ${original}`
}

function adjacentMadisPoints(previous: MadisPoint, current: MadisPoint) {
  const elapsed = current.observedAt - previous.observedAt
  const localElapsed = (current.hour - previous.hour) * 3_600_000
  return elapsed > 0 && elapsed <= MADIS_MAX_GAP_MS && localElapsed > 0 && Math.abs(localElapsed - elapsed) < 1000
}

function chartPoints(model: Model, date: string): ChartPoint[] {
  return model.points.flatMap((point) => {
    if (!point.time.startsWith(`${date}T`) || !Number.isFinite(point.temperature)) return []
    const hour = Number(point.time.slice(11, 13)) + Number(point.time.slice(14, 16)) / 60
    return Number.isFinite(hour) && hour >= START_HOUR && hour < END_HOUR
      ? [{ hour, value: point.temperature, time: point.time.slice(11, 16), capturedAtLocal: point.capturedAtLocal }]
      : []
  }).sort((a, b) => a.hour - b.hour)
}

function metarChartPoints(metarRows: MetarRow[], date: string) {
  return metarRows.flatMap((row) => {
    if (!row.observedAtLocal.startsWith(`${date} `) || row.tempC == null || !Number.isFinite(row.tempC)) return []
    const time = row.observedAtLocal.slice(11, 16)
    const hour = Number(time.slice(0, 2)) + Number(time.slice(3, 5)) / 60
    return hour >= START_HOUR && hour < END_HOUR ? [{ hour, value: row.tempC, time }] : []
  }).sort((a, b) => a.hour - b.hour)
}

function shiftDate(date: string, days: number) {
  const day = new Date(date + 'T00:00:00Z')
  day.setUTCDate(day.getUTCDate() + days)
  return day.toISOString().slice(0, 10)
}

function modelPeak(models: Model[], key: string, date: string): ChartPoint | null {
  const model = models.find((item) => item.key === key)
  return model ? chartPoints(model, date).reduce<ChartPoint | null>((best, point) => best == null || point.value > best.value ? point : best, null) : null
}

function SnapshotPicker({ title, slots, selectedHours, onChange, source }: { title: string; slots: QWeatherSnapshotSlot[]; selectedHours: number[]; onChange: (hours: number[]) => void; source: 'qweather' | 'tomorrow' }) {
  return <details className="border-b border-border-muted px-3 py-2 text-[12px] sm:px-5">
    <summary className="cursor-pointer font-medium text-foreground">{title} · 已显示 {slots.filter((slot) => selectedHours.includes(slot.hour)).length}/{slots.length} 档</summary>
    {slots.length ? <div className="mt-2">
      <p className="mb-2 text-subtle-foreground">每档使用该小时开始前最后一次成功抓取，显示从该小时起的整条预报。</p>
      <div className="flex flex-wrap gap-2">
        {slots.map(({ hour, snapshot }) => <label key={hour} className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-border px-2 py-1 text-foreground">
          <input type="checkbox" checked={selectedHours.includes(hour)} onChange={() => onChange(selectedHours.includes(hour) ? selectedHours.filter((item) => item !== hour) : [...selectedHours, hour])} className="accent-current" />
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: snapshotColor(hour, source) }} />
          <span className="font-mono">{String(hour).padStart(2, '0')}:00 档</span>
          <span className="text-subtle-foreground">{snapshot.capturedAtLocal.slice(11, 16)} 抓取</span>
        </label>)}
      </div>
      <div className="mt-2 flex gap-3">
        <button type="button" onClick={() => onChange(slots.map((slot) => slot.hour))} className="text-sky-700 hover:underline dark:text-sky-400">全部显示</button>
        <button type="button" onClick={() => onChange([])} className="text-sky-700 hover:underline dark:text-sky-400">全部隐藏</button>
      </div>
    </div> : <p className="mt-2 text-subtle-foreground">所选日期暂无可用小时档。</p>}
  </details>
}

type CurveVisibility = {
  metarOnly: boolean
  hiddenKeys: string[]
}

const defaultVisibility: CurveVisibility = { metarOnly: false, hiddenKeys: ['gfs_global'] }

export function CombinedCurve({ visibility: controlledVisibility, onVisibilityChange, models, metarRows, madisRows = [], date, unit, marketLabels, selectedReading, onSelectReading }: { visibility?: CurveVisibility; onVisibilityChange?: (next: CurveVisibility, manual: boolean) => void; models: Model[]; metarRows: MetarRow[]; madisRows?: readonly MadisCurveRow[]; date: string; unit: TemperatureUnit; marketLabels: readonly string[]; selectedReading: SelectedReading | null; onSelectReading: (reading: SelectedReading) => void }) {
  const mobile = useMobileViewport()
  const chartWidth = mobile ? 350 : CHART_WIDTH
  const chartLeft = unit === 'F' ? 72 : CHART_LEFT
  const chartRight = CHART_RIGHT
  const [localVisibility, setLocalVisibility] = useState(defaultVisibility)
  const visibility = controlledVisibility ?? localVisibility
  const updateVisibility = onVisibilityChange ?? setLocalVisibility
  const { metarOnly, hiddenKeys } = visibility
  const isHidden = (key: string) => metarOnly ? key !== 'metar' : hiddenKeys.includes(key)
  const toggleSeries = (key: string) => {
    const current = metarOnly ? ['madis', ...models.map(model => model.key)] : hiddenKeys
    updateVisibility({
      metarOnly: false,
      hiddenKeys: current.includes(key) ? current.filter(item => item !== key) : [...current, key],
    }, true)
  }
  const series: ChartSeries[] = models.map((model) => {
    const snapshotSource = model.key.startsWith('qweather_snapshot_') ? 'qweather' : model.key.startsWith('tomorrow_snapshot_') ? 'tomorrow' : null
    const snapshotHour = snapshotSource ? Number(model.key.slice(`${snapshotSource}_snapshot_`.length)) : null
    const style: ModelStyle = snapshotHour !== null
      ? { color: snapshotColor(snapshotHour, snapshotSource!), label: model.label, dashArray: snapshotSource === 'qweather' ? '8 4' : '2 4' }
      : MODEL_STYLE[model.key] ?? { color: '#64748b', label: model.label }
    const points = chartPoints(model, date)
    const peak = points.reduce<ChartPoint | null>((best, point) => best == null || point.value > best.value ? point : best, null)
    return { key: model.key, label: style.label, color: style.color, dashArray: style.dashArray, points, peak }
  }).filter((model) => model.points.length)

  const metarPoints = metarChartPoints(metarRows, date)

  const madisPoints: MadisPoint[] = unit === 'F' ? madisRows.flatMap((row) => {
    if (!row.observedAtLocal.startsWith(`${date}T`) || !Number.isFinite(row.tempC)) return []
    const time = row.observedAtLocal.slice(11, 16)
    const hour = Number(time.slice(0, 2)) + Number(time.slice(3, 5)) / 60
    const observedAt = Date.parse(row.observedAtUtc)
    return Number.isFinite(observedAt) && hour >= START_HOUR && hour < END_HOUR ? [{ hour, value: row.tempC, time, observedAt, row }] : []
  }).sort((a, b) => a.observedAt - b.observedAt) : []

  if (!series.length && !metarPoints.length && !madisPoints.length) return <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-sm text-slate-500">该城市当天暂无温度数据。</p>

  const visibleSeries = series.filter((model) => !isHidden(model.key))
  const visibleMetarPoints = isHidden('metar') ? [] : metarPoints
  const visibleMadisPoints = isHidden('madis') ? [] : madisPoints
  const madisSegments = visibleMadisPoints.slice(1).flatMap((point, index) => {
    const previous = visibleMadisPoints[index]
    return adjacentMadisPoints(previous, point) ? [{ previous, point }] : []
  })
  const madisIntervals = madisSegments.filter(({ previous, point }) => previous.row.wholeDegree && point.row.wholeDegree)
  const madisBandPoints = new Set(madisIntervals.flatMap(({ previous, point }) => [previous.row.observedAtUtc, point.row.observedAtUtc]))
  const values = [...visibleSeries.flatMap((model) => model.points.map((point) => point.value)), ...visibleMetarPoints.map((point) => point.value),
    ...visibleMadisPoints.flatMap((point) => point.row.wholeDegree ? [point.value - 0.5, point.value + 0.5] : [point.value])]
  const displayValues = values.map((value) => temperatureInUnit(value, unit))
  const axisValues = displayValues.length ? displayValues : [0]
  const marketAxis = marketTemperatureAxis(axisValues, marketLabels, unit)
  const { minimum, maximum, referenceWidth } = marketAxis
  const range = Math.max(maximum - minimum, 1)
  const chartHeight = Math.max(mobile ? 330 : CHART_HEIGHT, Math.min(640, CHART_TOP + CHART_BOTTOM + range * 24 / referenceWidth))
  const tickStep = referenceWidth * Math.max(1, Math.ceil(range / (referenceWidth * 10)))
  const firstTick = Math.ceil(minimum / tickStep) * tickStep
  const temperatureTicks = Array.from({ length: Math.floor((maximum - firstTick) / tickStep) + 1 }, (_, index) => firstTick + index * tickStep)
  const x = (hour: number) => chartLeft + (hour - START_HOUR) / (END_HOUR - START_HOUR) * (chartWidth - chartLeft - chartRight)
  const yDisplay = (value: number) => CHART_TOP + (maximum - value) / range * (chartHeight - CHART_TOP - CHART_BOTTOM)
  const y = (value: number) => yDisplay(temperatureInUnit(value, unit))
  const metarPeak = visibleMetarPoints.reduce<ChartPoint | null>((best, point) => best == null || point.value > best.value ? point : best, null)
  const legend = [
    ...(metarPoints.length ? [{ key: 'metar', label: 'METAR', color: METAR_COLOR, peak: metarPoints.reduce<ChartPoint | null>((best, point) => best == null || point.value > best.value ? point : best, null) }] : []),
    ...(madisPoints.length ? [{ key: 'madis', label: 'MADIS', color: MADIS_COLOR, peak: null }] : []),
    ...series.filter((model) => !model.key.includes('_snapshot_')).map(({ key, label, color, peak }) => ({ key, label, color, peak })),
  ]
  const visibleSnapshotCount = visibleSeries.filter((model) => model.key.includes('_snapshot_')).length

  return <div className="p-2 sm:p-4">
    <div className="rounded-xl border border-border bg-surface-muted/50 px-2 py-3 sm:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] font-medium text-muted-foreground">
        {legend.map((item) => {
          const hidden = isHidden(item.key)
          const peak = item.peak
          return <span key={item.key} className="inline-flex items-center gap-0.5">
            <button type="button" onClick={() => toggleSeries(item.key)} aria-pressed={!hidden} title={`${hidden ? '显示' : '隐藏'} ${item.label} 曲线`} className={`inline-flex cursor-pointer items-center gap-1.5 transition hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${hidden ? 'text-subtle-foreground line-through opacity-60' : ''}`}>
              <span className="h-2.5 w-2.5 rounded-full border" style={{ backgroundColor: hidden ? 'transparent' : item.color, borderColor: item.color }} />{item.label}
            </button>
            {peak && item.key !== 'qweather' && item.key !== 'tomorrow' ? <button type="button" onClick={() => onSelectReading({ key: item.key, label: item.label, color: item.color, value: peak.value, time: peak.time, detail: peak.capturedAtLocal ? `${peak.capturedAtLocal.slice(11)} 抓取` : undefined })} aria-label={`查看 ${item.label} 最高温`} title={`查看 ${item.label} 最高温`} className="inline-flex rounded-sm p-0.5 text-subtle-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500"><Info size={12} /></button> : null}
          </span>
        })}
        {(metarPoints.length > 0 || metarOnly) && (
          <button type="button" aria-pressed={metarOnly}
            onClick={() => updateVisibility({ ...visibility, metarOnly: !metarOnly }, false)}
            className="ml-auto rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium hover:border-orange-500 hover:text-orange-600 focus-visible:outline-2 focus-visible:outline-orange-500 aria-pressed:border-orange-500 aria-pressed:text-orange-600 dark:aria-pressed:text-orange-400">
            {metarOnly ? '恢复曲线' : '只看 METAR'}
          </button>
        )}
      </div>
      {values.length ? <p className="mt-2 text-[11px] text-muted-foreground">{marketAxis.actual ? 'Polymarket 温度档' : `${referenceWidth}°${unit} 参考档（未取得完整盘口）`} · 整度四舍五入分档，读数保留小数{visibleMadisPoints.some((point) => point.row.wholeDegree) ? ' · MADIS 绿色带表示整数 °C 的 ±0.5°C 量化区间' : ''}</p> : null}
      {values.length ? <div className="mt-2 overflow-x-auto pb-1">
      <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} className="block w-full sm:min-w-[760px]" role="img" aria-label={`${date} 机场实况与模型温度曲线（°${unit}），当地全天`}>
        {marketAxis.bands.map((band, index) => <g key={band.label}>
          <rect x={chartLeft} y={yDisplay(band.upper)} width={chartWidth - chartLeft - chartRight} height={yDisplay(band.lower) - yDisplay(band.upper)} fill="#94a3b8" fillOpacity={index % 2 === 0 ? 0.12 : 0.035} />
          <line x1={chartLeft} x2={chartWidth - chartRight} y1={yDisplay(band.upper)} y2={yDisplay(band.upper)} stroke="#94a3b8" strokeOpacity="0.55" strokeDasharray="4 4" />
          <text x={chartLeft - 7} y={yDisplay((band.lower + band.upper) / 2) + 4} textAnchor="end" fontSize={mobile ? 10 : 11} fill="currentColor" className="text-muted-foreground">{band.label}</text>
        </g>)}
        {madisIntervals.map(({ previous, point }) => <polygon key={point.row.observedAtUtc} points={`${x(previous.hour)},${y(previous.value + 0.5)} ${x(point.hour)},${y(point.value + 0.5)} ${x(point.hour)},${y(point.value - 0.5)} ${x(previous.hour)},${y(previous.value - 0.5)}`} fill={MADIS_COLOR} fillOpacity="0.13" />)}
        {Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, index) => START_HOUR + index).filter((hour) => !mobile || (hour - START_HOUR) % 3 === 0).map((hour) => <g key={hour}>
          <line x1={x(hour)} x2={x(hour)} y1={CHART_TOP} y2={chartHeight - CHART_BOTTOM} stroke="#94a3b8" strokeOpacity="0.2" strokeDasharray="4 6" />
          <text x={x(hour)} y={chartHeight - 10} textAnchor="middle" fontSize={mobile ? 12 : 10} fill="#94a3b8">{String(hour).padStart(2, '0')}:00</text>
        </g>)}
        {temperatureTicks.map((value) => <g key={value}>
          <line x1={chartWidth - chartRight} x2={chartWidth - chartRight + 4} y1={yDisplay(value)} y2={yDisplay(value)} stroke="#94a3b8" strokeOpacity="0.65" />
          <text x={chartWidth - chartRight + 7} y={yDisplay(value) + 4} fontSize={10} fill="currentColor" className="text-muted-foreground">{value}°{unit}</text>
        </g>)}
        <line x1={chartLeft} x2={chartLeft} y1={CHART_TOP} y2={chartHeight - CHART_BOTTOM} stroke="#94a3b8" strokeOpacity="0.5" />
        <line x1={chartLeft} x2={chartWidth - chartRight} y1={chartHeight - CHART_BOTTOM} y2={chartHeight - CHART_BOTTOM} stroke="#94a3b8" strokeOpacity="0.5" />
        {visibleSeries.map((model) => <g key={model.key}>
          {model.key.includes('_snapshot_')
            ? model.points.slice(1).map((point, index) => {
              const previous = model.points[index]
              return point.hour - previous.hour <= 1.01 ? <line key={point.time} x1={x(previous.hour)} y1={y(previous.value)} x2={x(point.hour)} y2={y(point.value)} stroke={model.color} strokeWidth="1.5" strokeDasharray={model.dashArray} strokeLinecap="round" /> : null
            })
            : <polyline points={model.points.map((point) => `${x(point.hour)},${y(point.value)}`).join(' ')} fill="none" stroke={model.color} strokeWidth={model.key === 'tomorrow_15m' ? 1.25 : 1.5} strokeDasharray={model.dashArray} strokeLinecap="round" strokeLinejoin="round" />}
          {model.points.map((point) => {
            const labelled = point === model.peak && point.hour !== START_HOUR && point.hour !== END_HOUR && (model.key === 'qweather' || model.key === 'tomorrow' || (model.key.includes('_snapshot_') && visibleSnapshotCount === 1))
            const labelOffset = model.key === 'qweather' ? 20 : -10
            const selected = selectedReading?.key === model.key && selectedReading.time === point.time
            return <g key={point.time} onClick={() => onSelectReading({ key: model.key, label: model.label, color: model.color, value: point.value, time: point.time, detail: point.capturedAtLocal ? `${point.capturedAtLocal.slice(11)} 抓取` : undefined })} className="cursor-pointer">
              <circle cx={x(point.hour)} cy={y(point.value)} r={selected ? 5 : point === model.peak ? 3 : model.key === 'tomorrow_15m' ? 1.5 : 2} fill={model.color} stroke={selected ? 'white' : 'none'} strokeWidth={selected ? 2 : 0}><title>{`${model.label} ${point.time} ${formatTemperature(point.value, unit)}${point.capturedAtLocal ? ` · ${point.capturedAtLocal.slice(11)} 抓取` : ''}`}</title></circle>
              <circle cx={x(point.hour)} cy={y(point.value)} r={mobile ? 9 : 7} fill="transparent" />
              {labelled ? <text x={x(point.hour)} y={y(point.value) + labelOffset} textAnchor="middle" fontSize={mobile ? 12 : 10} fontWeight="600" fill={model.color} paintOrder="stroke" stroke="white" strokeWidth="3">{formatTemperature(point.value, unit)}</text> : null}
            </g>
          })}
        </g>)}
        {visibleMadisPoints.length ? <g aria-label="MADIS 高频实况">
          {madisSegments.map(({ previous, point }) => <line key={point.row.observedAtUtc} x1={x(previous.hour)} y1={y(previous.value)} x2={x(point.hour)} y2={y(point.value)} stroke={MADIS_COLOR} strokeWidth="1.8" strokeLinecap="round" />)}
          {visibleMadisPoints.map((point) => <g key={point.row.observedAtUtc} className="cursor-pointer" onClick={() => onSelectReading({ key: 'madis', label: 'MADIS', color: MADIS_COLOR, value: point.value, time: point.time, id: point.row.observedAtUtc, detail: madisDetail(point) })}>
            {point.row.wholeDegree && !madisBandPoints.has(point.row.observedAtUtc) ? <line x1={x(point.hour)} x2={x(point.hour)} y1={y(point.value - 0.5)} y2={y(point.value + 0.5)} stroke={MADIS_COLOR} strokeOpacity="0.38" /> : null}
            <circle cx={x(point.hour)} cy={y(point.value)} r={selectedReading?.key === 'madis' && selectedReading.id === point.row.observedAtUtc ? 5 : 1.8} fill={MADIS_COLOR}><title>{`MADIS ${point.time} ${formatTemperature(point.value, unit)} · ${madisDetail(point)} · ${point.row.station} · QC ${point.row.quality} · 接收 ${point.row.receivedAtLocal.replace('T', ' ')} · 首次采集 ${point.row.firstSeenAtLocal.replace('T', ' ')}`}</title></circle>
            <circle cx={x(point.hour)} cy={y(point.value)} r={mobile ? 7 : 5} fill="transparent" />
          </g>)}
        </g> : null}
        {visibleMetarPoints.length ? <g>
          {visibleMetarPoints.length > 1 ? <polyline points={visibleMetarPoints.map((point) => `${x(point.hour)},${y(point.value)}`).join(' ')} fill="none" stroke={METAR_COLOR} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /> : null}
          {visibleMetarPoints.map((point, index) => <g key={`${point.time}-${index}`} onClick={() => onSelectReading({ key: 'metar', label: 'METAR', color: METAR_COLOR, value: point.value, time: point.time })} className="cursor-pointer">
            <circle cx={x(point.hour)} cy={y(point.value)} r={selectedReading?.key === 'metar' && selectedReading.time === point.time ? 5 : point === metarPeak ? 4.5 : 3.5} fill={METAR_COLOR}><title>{`METAR ${point.time} ${formatTemperature(point.value, unit)}`}</title></circle>
            <circle cx={x(point.hour)} cy={y(point.value)} r={mobile ? 9 : 7} fill="transparent" />
          </g>)}
        </g> : null}
      </svg>
      </div> : <p className="mt-3 border border-dashed border-border px-4 py-10 text-center text-[13px] text-subtle-foreground">已隐藏全部曲线。</p>}
    </div>
  </div>
}

export function WeatherNwpDialog({ card, onClose, onHistoricalChange, metarStatus, metarNote, marketLabels = [] }: { card: Card; onHistoricalChange?: (historical: boolean) => void; onClose: () => void; metarStatus?: 'loading'|'failed'; metarNote?: string; marketLabels?: readonly string[] }) {
  const { city } = card
  const [today, setToday] = useState(card.date)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const date = selectedDate ?? today
  const historical = date < today
  const [archive, setArchive] = useState<{ date: string; rows: MetarRow[]; failed?: boolean } | null>(null)
  const useCard = !historical && date === card.date
  const metarRows = useCard ? card.metarRows : archive?.date === date ? archive.rows : []
  const observed = metarChartPoints(metarRows, date)
  const high = observed.reduce<ChartPoint | null>((best, point) => !best || point.value > best.value ? point : best, null)
  const unit: TemperatureUnit = city.country === '美国' ? 'F' : 'C'
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [resultForDay, setResultForDay] = useState<NwpResponse | null>(null)
  const response = resultForDay?.date === date ? resultForDay : null
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)
  const [visibility, setVisibility] = useState(defaultVisibility)
  const [selectedReading, setSelectedReading] = useState<SelectedReading | null>(null)
  const [selectedSnapshotHours, setSelectedSnapshotHours] = useState<number[]>([])
  const [selectedTomorrowHours, setSelectedTomorrowHours] = useState<number[]>([])
  const [madisResponse, setMadisResponse] = useState<MadisCurveResponse | null>(null)
  const [madisLoadFailed, setMadisLoadFailed] = useState(false)

  function changeDate(next: string) {
    if (!next || next > today || next === date || next < '0001-01-01') return
    onHistoricalChange?.(next < today)
    setVisibility(defaultVisibility)
    setSelectedDate(next === today ? null : next)
    setRefreshKey(0)
    setSelectedReading(null)
    setResultForDay(null)
    setError(null)
    setLoading(true)
    setArchive(null)
    setMadisResponse(null)
    setMadisLoadFailed(false)
  }

  useEffect(() => {
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: city.timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    const update = () => setToday(formatter.format(new Date()))
    update()
    const timer = window.setInterval(update, 60_000)
    return () => window.clearInterval(timer)
  }, [city.timezone])

  useEffect(() => {
    if (useCard) return
    const controller = new AbortController()
    setArchive(null)
    fetch(`/api/weather-dashboard/metar?cityId=${city.id}&date=${date}${historical ? '' : '&refresh=1'}`, { signal: controller.signal, cache: 'no-store' })
      .then(async (result) => {
        if (!result.ok) throw new Error('METAR 读取失败')
        const data = await result.json()
        if (!Array.isArray(data.rows)) throw new Error('METAR 格式异常')
        if (!controller.signal.aborted) setArchive({ date, rows: data.rows, failed: data.refreshFailed })
      })
      .catch(() => {
        if (!controller.signal.aborted) setArchive({ date, rows: [], failed: true })
      })
    return () => controller.abort()
  }, [city.id, date, historical, useCard, refreshKey])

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
    setResultForDay(null)
    setSelectedReading(null)
    setSelectedSnapshotHours([])
    setSelectedTomorrowHours([])
    fetch(`/api/weather-dashboard/nwp?cityId=${city.id}&date=${date}${!historical && refreshKey ? '&refresh=1' : ''}`, { signal: controller.signal, cache: 'no-store' })
      .then(async (result) => {
        const payload = await result.json() as NwpResponse
        if (controller.signal.aborted) return
        if (!result.ok || !payload.success) throw new Error(payload.error || '模型请求失败')
        if (payload.date !== date) throw new Error('模型日期与市场当地日期不一致，请刷新卡片')
        if (historical) {
          // The earliest available capture usually covers the longest part of the day.
          const first = (items: QWeatherSnapshot[] = []) => hourlyForecastSnapshotSlots(items, date, city.timezone).slice(0, 1).map(slot => slot.hour)
          setSelectedSnapshotHours(first(payload.qweatherSnapshots))
          setSelectedTomorrowHours(first(payload.tomorrowSnapshots))
        } else if (!payload.models?.length && payload.qweatherSnapshots?.length) {
          const slots = hourlyForecastSnapshotSlots(payload.qweatherSnapshots, date, city.timezone)
          if (slots.length) setSelectedSnapshotHours([slots[slots.length - 1].hour])
        } else if (!payload.models?.length && payload.tomorrowSnapshots?.length) {
          const slots = hourlyForecastSnapshotSlots(payload.tomorrowSnapshots, date, city.timezone)
          if (slots.length) setSelectedTomorrowHours([slots[slots.length - 1].hour])
        }
        setResultForDay(payload)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '模型请求失败')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [city.id, city.timezone, date, historical, refreshKey])

  useEffect(() => {
    if (unit !== 'F') return
    const controller = new AbortController()
    let busy = false
    async function update() {
      if (busy || (!historical && document.hidden)) return
      busy = true
      try {
        const result = await fetch(`/api/weather-dashboard/madis?cityId=${city.id}&date=${date}`, { signal: controller.signal, cache: 'no-store' })
        if (!result.ok) throw new Error('MADIS 归档读取失败')
        const payload = await result.json() as MadisCurveResponse
        if (payload.cityId !== city.id || payload.station !== city.airportCode || payload.date !== date ||
            !Array.isArray(payload.rows) || payload.rows.some((row) => row.station !== city.airportCode)) throw new Error('MADIS 归档与机场或日期不匹配')
        if (!controller.signal.aborted) {
          setMadisResponse(payload)
          setMadisLoadFailed(false)
        }
      } catch {
        if (!controller.signal.aborted) setMadisLoadFailed(true)
      } finally { busy = false }
    }
    setMadisLoadFailed(false)
    void update()
    if (historical) return () => controller.abort()
    const timer = window.setInterval(update, 60_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [unit, city.id, city.airportCode, date, historical, refreshKey])

  const madis = unit === 'F' && madisResponse?.cityId === city.id && madisResponse.date === date ? madisResponse : null
  const madisRows = madis?.rows ?? []
  const latestMadis = madisRows.at(-1)
  const madisStatus = historical
    ? madisLoadFailed ? '归档读取失败' : !madis ? '正在读取归档…' : madisRows.length ? `${madisRows.length} 条观测` : '当日无归档观测'
    : latestMadis
    ? `最近观测 ${latestMadis.observedAtLocal.slice(11, 16)} · ${formatTemperature(latestMadis.tempC, unit)} · ${madisRows.length} 条${madis?.stale ? ' · 观测已超过 15 分钟' : ''}`
    : madis ? (madis.checkedAtUtc ? '当天暂无本站合格观测' : '等待后台采集') : madisLoadFailed ? '归档读取失败' : '正在读取归档…'

  function changeVisibility(next: CurveVisibility, manual: boolean) {
    setSelectedReading(null)
    // A manual legend toggle starts a new selection. Restore keeps the original hours.
    if (visibility.metarOnly && manual) {
      setSelectedSnapshotHours([])
      setSelectedTomorrowHours([])
    }
    setVisibility(next)
  }

  function selectHours(source: 'qweather' | 'tomorrow', hours: number[]) {
    if (visibility.metarOnly) {
      changeVisibility({ metarOnly: false, hiddenKeys: ['madis', ...(response?.models ?? []).map(model => model.key)] }, true)
    }
    setSelectedReading(null)
    if (source === 'qweather') setSelectedSnapshotHours(hours)
    else setSelectedTomorrowHours(hours)
  }

  const activeHours = visibility.metarOnly ? [] : selectedSnapshotHours
  const activeTomorrowHours = visibility.metarOnly ? [] : selectedTomorrowHours
  const snapshots = response?.qweatherSnapshots ?? []
  const snapshotSlots = hourlyForecastSnapshotSlots(snapshots, date, city.timezone)
  const visibleSnapshotSlots = snapshotSlots.filter((slot) => activeHours.includes(slot.hour))
  const tomorrowSnapshotSlots = hourlyForecastSnapshotSlots(response?.tomorrowSnapshots ?? [], date, city.timezone)
  const visibleTomorrowSlots = tomorrowSnapshotSlots.filter((slot) => activeTomorrowHours.includes(slot.hour))
  const models = [...(response?.models ?? []), ...visibleSnapshotSlots.map(({ hour, snapshot }) => ({
    key: `qweather_snapshot_${hour}`, label: `和风 ${String(hour).padStart(2, '0')}:00 档`,
    points: snapshot.points
      .map((point) => ({ ...point, capturedAtLocal: snapshot.capturedAtLocal })),
  })), ...visibleTomorrowSlots.map(({ hour, snapshot }) => ({
    key: `tomorrow_snapshot_${hour}`, label: `Tomorrow.io ${String(hour).padStart(2, '0')}:00 档`,
    points: snapshot.points
      .map((point) => ({ ...point, capturedAtLocal: snapshot.capturedAtLocal })),
  }))]
  const qweatherPeak = modelPeak(models, 'qweather', date)
  const tomorrowPeak = modelPeak(models, 'tomorrow', date)

  const missingSources = [
    response?.qweatherStatus !== 'failed' && !snapshotSlots.length && '和风',
    response?.tomorrowStatus !== 'failed' && !tomorrowSnapshotSlots.length && 'Tomorrow.io 1 小时',
  ].filter(Boolean).join('、')
  const navClass = 'inline-flex min-h-8 items-center justify-center rounded-sm border border-border px-2 text-xs hover:bg-surface-muted disabled:opacity-40'
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-2 sm:p-5" onMouseDown={onClose}>
      <section role="dialog" aria-modal="true" aria-label={`${city.nameCn} NWP 温度曲线`} className="flex max-h-[94vh] w-full max-w-[1360px] flex-col overflow-hidden border border-border bg-surface shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-3 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <h2 className="text-sm font-semibold text-foreground sm:text-base">机场实况与模型温度曲线</h2>
              {selectedReading ? <span aria-live="polite" className="font-mono text-[12px] font-semibold tabular-nums" style={{ color: selectedReading.color }}>{selectedReading.label}: {formatTemperature(selectedReading.value, unit)} · {selectedReading.time}{selectedReading.detail ? ` · ${selectedReading.detail}` : ''}</span> : null}
            </div>
            <p className="mt-1 font-mono text-[12px] text-subtle-foreground">{city.nameCn} · {city.airportCode} · {city.timezone}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading} className="inline-flex items-center gap-1 rounded-sm border border-border px-2 py-1 text-[12px] text-muted-foreground hover:bg-surface-muted hover:text-foreground disabled:opacity-50"><RefreshCw size={12} className={loading ? 'animate-spin' : ''} />刷新</button>
            <button ref={closeButtonRef} type="button" onClick={onClose} aria-label="关闭曲线" className="rounded-sm border border-border p-1 text-muted-foreground hover:bg-surface-muted hover:text-foreground"><X size={15} /></button>
          </div>
        </header>
        <div role="group" aria-label="城市当地日期" className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border-muted px-3 py-2 sm:px-5">
          <button type="button" className={navClass} aria-label="前一天" disabled={date === '0001-01-01'} onClick={() => changeDate(shiftDate(date, -1))}><ChevronLeft size={15} /><span className="hidden sm:inline">前一天</span></button>
          <input type="date" aria-label="选择当地日期" className="h-8 rounded-sm border border-border bg-surface px-1 font-mono text-xs" min="0001-01-01" max={today} value={date} onChange={event => changeDate(event.currentTarget.value)} />
          <button type="button" className={navClass} aria-label="后一天" disabled={!historical} onClick={() => changeDate(shiftDate(date, 1))}><span className="hidden sm:inline">后一天</span><ChevronRight size={15} /></button>
          <button type="button" className={navClass} disabled={!historical} onClick={() => changeDate(today)}>今天</button>
          {historical && <span className="text-xs text-muted-foreground">历史回放 · 仅显示当地当日归档</span>}
        </div>

        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
          {historical ? <div className="space-y-1 border-b border-border-muted bg-surface-muted px-3 py-2 text-xs sm:px-5">
            <p role="status">{archive?.date !== date ? '正在读取 METAR…' : archive.failed ? 'METAR 归档读取失败' : high
              ? `METAR 已归档最高温 ${formatTemperature(high.value, unit)} · ${high.time}（${observed.length} 条，${observed[0].time}–${observed[observed.length - 1].time}）`
              : 'METAR 当日无有效温度归档'}</p>
            <p className="text-muted-foreground">偏差 = 每档覆盖时段的预报最高温 − 当日已归档 METAR 最高温。缺测可能影响比较。</p>
            {response && <p className="text-muted-foreground">{missingSources && `${missingSources} 当日无可用小时档。`} Open-Meteo 各模型及 Tomorrow.io 15 分钟预报未归档。</p>}
          </div> : <DialogModelPeaks cityId={city.id} cityName={city.nameCn} date={date} unit={unit} />}
          {!loading && !error && (historical || supportsHourlyForecastSnapshots(city)) ? <>
            <SnapshotPicker title="和风各小时完整走势" source="qweather" slots={snapshotSlots} selectedHours={activeHours} onChange={hours => selectHours('qweather', hours)} />
            <SnapshotPicker title="Tomorrow.io 1 小时完整走势" source="tomorrow" slots={tomorrowSnapshotSlots} selectedHours={activeTomorrowHours} onChange={hours => selectHours('tomorrow', hours)} />
          </> : null}
          {error ? <p className="m-4 border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-400">{error}</p> : null}
          {loading ? <p className="px-4 py-6 text-center font-mono text-[13px] text-subtle-foreground">正在读取逐小时温度预报…</p> : null}
          {!historical && !loading && !error && !models.length ? <p className="px-4 py-6 text-center text-[13px] text-subtle-foreground">当天没有可用的模型预报或历史快照</p> : null}

          {useCard && metarNote && <p className="px-4 py-1 text-xs text-muted-foreground">{metarNote}</p>}
          {useCard && metarStatus&&<p role="status" className="px-4 py-2 text-xs text-muted-foreground">{metarStatus==='loading'?'机场实况正在加载，模型曲线独立加载。':'机场实况暂时加载失败，模型曲线仍可查看。'}</p>}
          {unit === 'F' ? <p role="status" className="px-4 py-1 text-xs text-muted-foreground"><span className="font-medium" style={{ color: MADIS_COLOR }}>MADIS {city.airportCode}</span> · {madisStatus}{!historical && madis?.checkedAtUtc ? ` · 采集器检查 ${new Date(madis.checkedAtUtc).toLocaleTimeString('zh-CN', { timeZone: city.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}` : ''}{!historical && madisLoadFailed && madis ? ' · 归档刷新失败' : ''}{!historical && madis?.collectorError ? <span title={madis.collectorError}> · {madis.collectorError === 'MADIS HTTP 404' ? '等待小时文件发布' : '采集暂时失败'}</span> : null}</p> : null}
          {(models.length || metarRows.length || madisRows.length) ? <CombinedCurve key={date} visibility={visibility} onVisibilityChange={changeVisibility} models={models} metarRows={metarRows} madisRows={madisRows} date={date} unit={unit} marketLabels={useCard ? marketLabels : []} selectedReading={selectedReading} onSelectReading={setSelectedReading} /> : null}

          {response?.errors?.length ? <p className="px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400 sm:px-5">部分模型暂不可用：{response.errors.join('；')}</p> : null}
          {response?.qweatherStatus === 'unconfigured' ? <p className="px-3 py-1 text-[12px] text-subtle-foreground sm:px-5">和风天气暂未启用。</p> : null}
          {response?.qweatherStatus === 'no_today' ? <p className="px-3 py-1 text-[12px] text-subtle-foreground sm:px-5">和风天气只返回当前之后的预报；今天暂无可选的历史走势。</p> : null}
          {response?.tomorrowStatus === 'unconfigured' ? <p className="px-3 py-1 text-[12px] text-subtle-foreground sm:px-5">Tomorrow.io 暂未启用。</p> : null}
          {response?.tomorrowStatus === 'no_today' ? <p className="px-3 py-1 text-[12px] text-subtle-foreground sm:px-5">Tomorrow.io 只返回当前之后的预报，今天的图表时段暂无数据。</p> : null}
          {response?.tomorrow15mStatus === 'no_today' ? <p className="px-3 py-1 text-[12px] text-subtle-foreground sm:px-5">Tomorrow.io 15 分钟预报仅覆盖未来约 6 小时，今天的图表时段暂无数据。</p> : null}
          {historical ? <ArchivePeaks models={models} date={date} unit={unit} high={high?.value} /> : response ? <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border-muted px-3 py-2 font-mono text-[12px] tabular-nums sm:px-5">
            <span className="text-pink-700 dark:text-pink-400">和风当日预报：{qweatherPeak ? `最高 ${formatTemperature(qweatherPeak.value, unit)} · ${qweatherPeak.time}` : '暂无覆盖时段数据'}</span>
            {visibleSnapshotSlots.map(({ hour, snapshot }) => {
              const peak = modelPeak(models, `qweather_snapshot_${hour}`, date)
              return <span key={`qweather-${hour}`} style={{ color: snapshotColor(hour, 'qweather') }}>和风 {String(hour).padStart(2, '0')}:00 档（{snapshot.capturedAtLocal.slice(11, 16)} 抓取）：{peak ? `最高 ${formatTemperature(peak.value, unit)} · ${peak.time}` : '暂无当日数据'}</span>
            })}
            <span className="text-slate-700 dark:text-slate-300">Tomorrow.io 1 小时：{tomorrowPeak ? `最高 ${formatTemperature(tomorrowPeak.value, unit)} · ${tomorrowPeak.time}` : '暂无当日数据'}</span>
            {visibleTomorrowSlots.map(({ hour, snapshot }) => {
              const peak = modelPeak(models, `tomorrow_snapshot_${hour}`, date)
              return <span key={`tomorrow-${hour}`} style={{ color: snapshotColor(hour, 'tomorrow') }}>Tomorrow.io {String(hour).padStart(2, '0')}:00 档（{snapshot.capturedAtLocal.slice(11, 16)} 抓取）：{peak ? `最高 ${formatTemperature(peak.value, unit)} · ${peak.time}` : '暂无当日数据'}</span>
            })}
          </div> : null}
        </div>
      </section>
    </div>
  )
}

export function ArchivePeaks({ models, date, unit, high }: { models: Model[]; date: string; unit: TemperatureUnit; high?: number }) {
  if (!models.length) return null
  return <div className="grid gap-1 border-t border-border-muted px-3 py-2 font-mono text-xs tabular-nums sm:grid-cols-2 sm:px-5">
    {models.map(model => {
      const peak = modelPeak(models, model.key, date)
      if (!peak) return null
      const delta = high == null ? null : Number(((peak.value - high) * (unit === 'F' ? 1.8 : 1)).toFixed(1))
      const hour = Number(model.key.split('_').at(-1))
      const source = model.key.startsWith('qweather') ? 'qweather' : 'tomorrow'
      return <p key={model.key}>
        <span style={{ color: snapshotColor(hour, source) }}>{model.label}</span> · {peak.capturedAtLocal?.slice(0, 10) !== date && '前日'}{peak.capturedAtLocal?.slice(11, 16)} 抓取 · 最高 {formatTemperature(peak.value, unit)} · {peak.time} · 偏差 {delta == null ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)}°${unit}`}
      </p>
    })}
  </div>
}
