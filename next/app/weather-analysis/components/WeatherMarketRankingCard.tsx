'use client'

import { useState, type ReactNode } from 'react'
import { Bell, BellOff, CloudSun, ExternalLink, Loader2, MapPin, RefreshCw, Sparkles, Star } from 'lucide-react'

import { WeatherCardShell } from '@/app/weatherlist/components/WeatherCardShell'
import type { City } from '@/app/weatherlist/types'
import { hasTrainedWeatherModel } from '@/services/weather-model/trained-stations'
import type { NwpPanelData } from './NwpAnalysisPanel'

type RankedMarket = {
  id: string
  label: string
  question: string
  slug: string
  yesAssetId: string | null
  noAssetId: string | null
  yesPrice: number | null
}

type TomorrowData = {
  date: string
  resolvedLocation: string
  coordinates: {
    lat: number | null
    lon: number | null
  }
  todayHighTempC: number | null
  todayLowTempC: number | null
  todayAvgTempC: number | null
  peakTimeLocal: string | null
  rawMinutelyFirst: {
    time: string
    values: Record<string, number | string | null>
  } | null
  rawHourlyFirst: {
    time: string
    values: Record<string, number | string | null>
  } | null
  currentHour: {
    time: string
    localTime: string
    temperature: number | null
    apparent: number | null
  } | null
  hourlyRows: Array<{
    time: string
    localTime: string
    temperature: number | null
    apparent: number | null
  }>
  peakHours: Array<{
    time: string
    localTime: string
    temperature: number | null
    apparent: number | null
  }>
}

type WeatherMarketRankingCardProps = {
  city: City
  href: string
  expanded: boolean
  onToggle: () => void
  onRefresh?: () => void
  onLoadTomorrow?: () => void
  onToggleTomorrowTracking?: () => void
  localDate?: string
  localTime?: string
  loading?: boolean
  error?: string | null
  tomorrowLoading?: boolean
  tomorrowError?: string | null
  tomorrowData?: TomorrowData | null
  tomorrowTracked?: boolean
  tomorrowTrackingLoading?: boolean
  tomorrowTrackedCity?: {
    last_requested_at_utc: string | null
    next_requested_at_utc: string | null
    last_error: string | null
  } | null
  tomorrowHistory?: Array<{
    id: number
    requestedAtLocal: string
    todayHighTempC: number | null
    peakTempC: number | null
    peakTimeLocal: string | null
    source: string
  }>
  metarLoading?: boolean
  metarError?: string | null
  metarRows?: Array<{
    observed_at_utc: string
    observed_at_local: string
    temp_c: number | null
    dewpoint_c: number | null
    spread_c: number | null
    raw_text: string
  }>
  nwpData?: NwpPanelData | null
  nwpLoading?: boolean
  nwpError?: string | null
  onRefreshNwp?: () => void
  modelInferenceConfigured?: boolean
  modelInferenceLoading?: boolean
  modelInferenceError?: string | null
  modelInferenceRows?: WeatherModelInferenceView[]
  onRefreshModelInference?: () => void
  trendLoading?: boolean
  trendError?: string | null
  trendData?: {
    analysis: {
      metar_weather_analysis: string
      ecmwf_forecast_analysis: string
    }
    analyzedAt: string
    modelName: string
    durationMs: number
  } | null
  onAnalyzeTrend?: () => void
  onAppendTradingNote?: (note: string) => Promise<void> | void
  onUpdateTradingNote?: (logId: number, note: string) => Promise<void> | void
  onDeleteTradingNote?: (logId: number) => Promise<void> | void
  topMarkets?: RankedMarket[]
  eventSlug?: string
}

function formatPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`
}

function formatTemp(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(1)}°C`
}

function formatDeltaTemp(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}°C`
}

function buildCompactMarketTitle(market: RankedMarket) {
  const compact = market.question
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}$/i, '')
  return compact || market.label
}

function probabilityWidth(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0%'
  const clamped = Math.max(0, Math.min(1, value))
  return `${clamped * 100}%`
}

function formatMetric(value: number | null | undefined, digits = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return value.toFixed(digits)
}

type MetarChartPoint = {
  observed_at_utc: string
  temp_c: number | null
}

type TomorrowChartPoint = {
  time: string
  temperature: number | null
}

type NwpChartPoint = {
  time: string
  temperature_2m: number | null
}

export type WeatherModelInferenceView = {
  id: number
  stationIcao: string
  localDate: string
  localHour: number
  triggerType: string
  triggerAtUtc: string
  triggerAtLocal: string | null
  modelVersion: string
  featureSchemaVersion: string | null
  predictedTmaxC: number | null
  roundedTmax: number | null
  maxTemperatureSoFarC: number | null
  status: 'pending' | 'succeeded' | 'failed' | 'skipped'
  latencyMs: number | null
  error: string | null
  createdAt: string
}

type TemperatureSeriesInput = {
  key: string
  label: string
  color: string
  strokeDasharray?: string
  strokeWidth?: number
  points: Array<{
    timeKey: string | null
    label: string
    value: number | null
  }>
}

function formatLocalPartsInTimeZone(isoString: string, timeZone: string) {
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  const hour = get('hour') === '24' ? '00' : get('hour')
  return {
    key: `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`,
    label: `${hour}:${get('minute')}`,
  }
}

function normalizeLocalTimeKey(value: string) {
  const match = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/)
  if (!match) return null
  return {
    key: `${match[1]}T${match[2]}:${match[3]}`,
    label: `${match[2]}:${match[3]}`,
  }
}

function buildTemperatureSeries(
  metarPoints: MetarChartPoint[],
  modelInferencePoints: WeatherModelInferenceView[],
  tomorrowPoints: TomorrowChartPoint[],
  nwpModels: Array<{ modelKey: string; modelLabel: string; hourly: NwpChartPoint[] }>,
  timeZone: string,
) {
  const nwpStyleByKey: Record<string, Pick<TemperatureSeriesInput, 'color' | 'strokeDasharray' | 'strokeWidth'>> = {
    ecmwf_ifs: { color: '#0f766e', strokeWidth: 2.5 },
    dwd_icon: { color: '#7c3aed', strokeWidth: 2.5 },
    gfs_global: { color: '#2563eb', strokeWidth: 2.5 },
  }

  return [
    {
      key: 'metar',
      label: 'METAR',
      color: '#f97316',
      strokeWidth: 3,
      points: metarPoints.map((point) => {
        const local = formatLocalPartsInTimeZone(point.observed_at_utc, timeZone)
        return {
          timeKey: local?.key ?? null,
          label: local?.label ?? '--',
          value: point.temp_c,
        }
      }),
    },
    {
      key: 'tomorrow',
      label: 'Tomorrow.io',
      color: '#2563eb',
      strokeDasharray: '6 5',
      strokeWidth: 2.5,
      points: tomorrowPoints.map((point) => {
        const local = formatLocalPartsInTimeZone(point.time, timeZone)
        return {
          timeKey: local?.key ?? null,
          label: local?.label ?? '--',
          value: point.temperature,
        }
      }),
    },
    {
      key: 'tmax_model',
      label: '融合 Tmax',
      color: '#db2777',
      strokeDasharray: '5 4',
      strokeWidth: 3,
      points: [...modelInferencePoints]
        .reverse()
        .filter((point) => point.status === 'succeeded')
        .map((point) => {
          const local = formatLocalPartsInTimeZone(point.triggerAtUtc, timeZone)
          return {
            timeKey: local?.key ?? null,
            label: local?.label ?? '--',
            value: point.predictedTmaxC,
          }
        }),
    },
    ...nwpModels.map((model) => {
      const style = nwpStyleByKey[model.modelKey] ?? { color: '#64748b', strokeDasharray: '4 4', strokeWidth: 2 }
      return {
        key: model.modelKey,
        label: model.modelLabel,
        ...style,
        points: model.hourly.map((point) => {
          const local = normalizeLocalTimeKey(point.time)
          return {
            timeKey: local?.key ?? null,
            label: local?.label ?? '--',
            value: point.temperature_2m,
          }
        }),
      }
    }),
  ] satisfies TemperatureSeriesInput[]
}

function getTemperatureBlendChart(
  seriesInputs: TemperatureSeriesInput[],
  width: number,
  height: number,
) {
  const series = seriesInputs.map((input) => ({
    ...input,
    points: input.points.filter(
      (point): point is { timeKey: string; label: string; value: number } =>
        Boolean(point.timeKey) && typeof point.value === 'number' && Number.isFinite(point.value),
    ),
  }))
  const visibleSeries = series.filter((item) => item.points.length)
  const allValues = visibleSeries.flatMap((item) => item.points.map((point) => point.value))
  const orderedTimes = Array.from(new Set(visibleSeries.flatMap((item) => item.points.map((point) => point.timeKey)))).sort()

  const emptyState = {
    series: [] as Array<
      TemperatureSeriesInput & {
        path: string
        positions: Array<{ x: number; y: number; label: string; value: number; isPeak: boolean }>
      }
    >,
    xPositions: [] as Array<{ x: number; label: string }>,
  }

  if (!allValues.length || !orderedTimes.length) return emptyState

  const min = Math.min(...allValues)
  const max = Math.max(...allValues)
  const range = Math.max(max - min, 1)
  const innerWidth = width - 28
  const innerHeight = height - 40
  const pointCount = orderedTimes.length
  const xPositions = orderedTimes.map((timeKey, index) => {
    const x = 14 + (pointCount === 1 ? innerWidth / 2 : (index / (pointCount - 1)) * innerWidth)
    return {
      x,
      label: timeKey.slice(11, 16),
    }
  })
  const xByTime = new Map(orderedTimes.map((timeKey, index) => [timeKey, xPositions[index]?.x ?? 14]))

  return {
    series: visibleSeries.map((item) => {
      const peakValue = Math.max(...item.points.map((point) => point.value))
      const positions = item.points.map((point) => {
        const x = xByTime.get(point.timeKey) ?? 14
        const y = 20 + innerHeight - ((point.value - min) / range) * innerHeight
        return {
          x,
          y,
          value: point.value,
          label: point.label,
          isPeak: point.value === peakValue,
        }
      })
      const path = positions
        .map((position, index) => `${index === 0 ? 'M' : 'L'} ${position.x.toFixed(2)} ${position.y.toFixed(2)}`)
        .join(' ')

      return {
        ...item,
        path,
        positions,
      }
    }),
    xPositions,
  }
}

function getForecastLabelPosition(
  position: { y: number },
  index: number,
  seriesIndex: number,
  height: number,
) {
  const offset = seriesIndex % 2 === 0 ? -14 : 18
  const stagger = index % 2 === 0 ? 0 : seriesIndex * 3
  return Math.min(Math.max(position.y + offset + stagger, 18), height - 18)
}

function getSeriesDotRadius(seriesKey: string) {
  if (seriesKey === 'metar') return 4.5
  if (seriesKey === 'tmax_model') return 4
  return 3.25
}

function getSeriesLabelDigits(seriesKey: string) {
  return seriesKey === 'metar' ? 0 : 1
}

function shouldShowSeriesLabel(seriesKey: string, position: { isPeak: boolean }, index: number, total: number) {
  if (seriesKey === 'metar' || seriesKey === 'tmax_model') return true
  if (!total) return false
  return position.isPeak || index === 0 || index === total - 1
}

const METAR_CHART_HEIGHT = 260

function formatLocalModelTime(value: string | null | undefined) {
  if (!value) return '--'
  const match = value.match(/T(\d{2}):(\d{2})/)
  return match ? `${match[1]}:${match[2]}` : value
}

function formatInferenceTime(value: string | null | undefined) {
  if (!value) return '--'
  const match = value.match(/(\d{2}):(\d{2})(?::\d{2})?$/)
  return match ? `${match[1]}:${match[2]}` : value
}

function getNwpSummaryColor(modelKey: string) {
  if (modelKey === 'ecmwf_ifs') return '#0f766e'
  if (modelKey === 'dwd_icon') return '#7c3aed'
  if (modelKey === 'gfs_global') return '#2563eb'
  return '#64748b'
}

function getCompactNwpLabel(modelKey: string, fallback: string) {
  if (modelKey === 'ecmwf_ifs') return 'ECMWF'
  if (modelKey === 'dwd_icon') return 'DWD'
  if (modelKey === 'gfs_global') return 'GFS'
  return fallback
}

function getNwpDaytimePoints(hourly: NwpChartPoint[], localDate: string | undefined) {
  const sameDay = localDate ? hourly.filter((point) => point.time.startsWith(localDate)) : hourly
  const daytime = sameDay.filter((point) => {
    const hour = Number(point.time.slice(11, 13))
    return Number.isFinite(hour) && hour >= 6 && hour <= 23
  })
  return daytime.length ? daytime : sameDay
}

function getNwpDaytimePeak(hourly: NwpChartPoint[], localDate: string | undefined) {
  return getNwpDaytimePoints(hourly, localDate).reduce<{ temp: number | null; time: string | null }>(
    (best, point) => {
      if (typeof point.temperature_2m !== 'number' || !Number.isFinite(point.temperature_2m)) return best
      if (best.temp === null || point.temperature_2m > best.temp) {
        return {
          temp: point.temperature_2m,
          time: point.time,
        }
      }
      return best
    },
    { temp: null, time: null },
  )
}

function getHourFromTimeLabel(value: string | null | undefined) {
  if (!value) return null
  const match = value.match(/(?:T|\s|^)(\d{1,2}):\d{2}/)
  if (!match) return null
  const hour = Number(match[1])
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null
}

function getSecondsFromTimeLabel(value: string | null | undefined) {
  if (!value) return null
  const match = value.match(/(?:T|\s|^)(\d{1,2}):(\d{2})(?::(\d{2}))?/)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  const second = Number(match[3] ?? 0)
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    !Number.isInteger(second) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null
  }
  return hour * 3600 + minute * 60 + second
}

function formatPeakCountdown(peakTime: string | null | undefined, localTime: string | undefined) {
  const peakSeconds = getSecondsFromTimeLabel(peakTime)
  const currentSeconds = getSecondsFromTimeLabel(localTime)
  if (peakSeconds === null || currentSeconds === null) {
    return {
      label: '--',
      expired: false,
    }
  }

  const diffSeconds = peakSeconds - currentSeconds
  const absMinutes = diffSeconds >= 0 ? Math.ceil(diffSeconds / 60) : Math.floor(Math.abs(diffSeconds) / 60)
  const hours = Math.floor(absMinutes / 60)
  const minutes = absMinutes % 60
  const label = `${hours}h${minutes.toString().padStart(2, '0')}m`
  return {
    label: diffSeconds >= 0 ? label : `已过 ${label}`,
    expired: diffSeconds < 0,
  }
}

function getPeakCountdownClassName(expired: boolean) {
  return expired ? 'font-mono font-semibold text-rose-600' : 'font-mono font-semibold text-emerald-800'
}

function pickTemperatureByCurrentHour<T>(
  rows: T[],
  localTime: string | undefined,
  getTimeLabel: (row: T) => string | null | undefined,
  getTemperature: (row: T) => number | null | undefined,
) {
  const currentHour = getHourFromTimeLabel(localTime)
  if (currentHour === null) return null

  const candidates = rows
    .map((row) => {
      const hour = getHourFromTimeLabel(getTimeLabel(row))
      const temperature = getTemperature(row)
      if (hour === null || typeof temperature !== 'number' || !Number.isFinite(temperature)) return null
      return { hour, temperature }
    })
    .filter((row): row is { hour: number; temperature: number } => Boolean(row))

  if (!candidates.length) return null

  const exact = candidates.find((row) => row.hour === currentHour)
  if (exact) return exact.temperature

  const previous = candidates
    .filter((row) => row.hour < currentHour)
    .sort((left, right) => right.hour - left.hour)[0]
  if (previous) return previous.temperature

  return candidates.sort((left, right) => Math.abs(left.hour - currentHour) - Math.abs(right.hour - currentHour))[0]
    ?.temperature ?? null
}

function getNwpCurrentCurveTemperature(hourly: NwpChartPoint[], localDate: string | undefined, localTime: string | undefined) {
  const sameDay = localDate ? hourly.filter((point) => point.time.startsWith(localDate)) : hourly
  return pickTemperatureByCurrentHour(
    sameDay,
    localTime,
    (point) => point.time,
    (point) => point.temperature_2m,
  )
}

function getTomorrowCurrentCurveTemperature(data: TomorrowData | null | undefined, localTime: string | undefined) {
  const hourlyTemperature = pickTemperatureByCurrentHour(
    data?.hourlyRows ?? [],
    localTime,
    (point) => point.localTime,
    (point) => point.temperature,
  )
  if (typeof hourlyTemperature === 'number' && Number.isFinite(hourlyTemperature)) return hourlyTemperature
  return data?.currentHour?.temperature ?? null
}

function getMetarChartWidth(pointCount: number) {
  if (pointCount <= 1) return 420
  return Math.max(420, 24 + (pointCount - 1) * 64)
}

const CITY_GRADE_MAP: Record<string, 'A' | 'B' | 'C'> = {
  NZWN: 'B',
  RKSI: 'B',
  RJTT: 'B',
  RKPK: 'B',
  ZBAA: 'B',
  ZUUU: 'C',
  ZUCK: 'C',
  ZSPD: 'B',
  ZGSZ: 'B',
  RCSS: 'B',
  ZHHH: 'B',
  VHHH: 'B',
  WSSS: 'C',
  WMKK: 'C',
  RPLL: 'C',
  OPKC: 'C',
  VILK: 'C',
  UUWW: 'A',
  LTAC: 'A',
  LTFM: 'B',
  OEJN: 'A',
  LLBG: 'B',
  EFHK: 'A',
  FACT: 'B',
  EPWA: 'A',
  LFPB: 'A',
  LIMC: 'A',
  EDDM: 'A',
  LEMD: 'A',
  EHAM: 'B',
  EGLC: 'B',
  SAEZ: 'A',
  SBGR: 'C',
  CYYZ: 'B',
  KLGA: 'B',
  KMIA: 'C',
  MPMG: 'C',
  KATL: 'B',
  KORD: 'B',
  KAUS: 'B',
  KDAL: 'B',
  KHOU: 'B',
  MMMX: 'C',
  KBKF: 'B',
  KLAX: 'B',
  KSFO: 'B',
  KSEA: 'B',
}

function getGradeStyles(grade: 'A' | 'B' | 'C') {
  if (grade === 'A') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (grade === 'B') return 'border-amber-200 bg-amber-50 text-amber-700'
  return 'border-rose-200 bg-rose-50 text-rose-700'
}

function renderTitle(city: City): ReactNode {
  const grade = city.airportCode ? CITY_GRADE_MAP[city.airportCode] : undefined

  return (
    <span className="inline-flex items-center gap-2">
      <span>{`${city.nameEn} | ${city.nameCn}`}</span>
      {hasTrainedWeatherModel(city.airportCode) ? (
        <Star className="h-4 w-4 shrink-0 text-violet-600" fill="currentColor" aria-label="已部署最高温预测模型" />
      ) : null}
      {grade ? (
        <span
          className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full border px-1.5 text-[11px] font-semibold ${getGradeStyles(grade)}`}
        >
          {grade}
        </span>
      ) : null}
    </span>
  )
}

function TradingNotesBox({
  logs,
  onAppendTradingNote,
  onUpdateTradingNote,
  onDeleteTradingNote,
}: {
  logs?: NonNullable<City['tradingLogs']>
  onAppendTradingNote?: (note: string) => Promise<void> | void
  onUpdateTradingNote?: (logId: number, note: string) => Promise<void> | void
  onDeleteTradingNote?: (logId: number) => Promise<void> | void
}) {
  const [editing, setEditing] = useState(false)
  const [editingLogId, setEditingLogId] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [editNote, setEditNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [mutatingLogId, setMutatingLogId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const visibleLogs = logs ?? []

  async function saveNote() {
    const trimmed = note.trim()
    if (!trimmed || saving) return

    try {
      setSaving(true)
      setError(null)
      await onAppendTradingNote?.(trimmed)
      setNote('')
      setEditing(false)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function saveEdit(logId: number) {
    const trimmed = editNote.trim()
    if (!trimmed || mutatingLogId) return

    try {
      setMutatingLogId(logId)
      setError(null)
      await onUpdateTradingNote?.(logId, trimmed)
      setEditingLogId(null)
      setEditNote('')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : '修改失败')
    } finally {
      setMutatingLogId(null)
    }
  }

  async function deleteLog(logId: number) {
    if (mutatingLogId) return
    if (!window.confirm('确认删除这条交易感想？')) return

    try {
      setMutatingLogId(logId)
      setError(null)
      await onDeleteTradingNote?.(logId)
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : '删除失败')
    } finally {
      setMutatingLogId(null)
    }
  }

  return (
    <div className="relative overflow-hidden rounded-2xl border border-amber-100 bg-[linear-gradient(180deg,#fffbeb,#ffffff)] px-5 py-4 shadow-[0_8px_18px_rgba(15,23,42,0.035)]">
      {onAppendTradingNote ? (
        <button
          type="button"
          onClick={() => setEditing((value) => !value)}
          className="absolute right-4 top-3 z-10 rounded-full border border-amber-200 bg-white/80 px-2.5 py-1 text-[11px] font-medium text-amber-700 opacity-70 transition hover:border-amber-300 hover:bg-amber-50 hover:opacity-100"
        >
          {editing ? '收起' : '+ 记录'}
        </button>
      ) : null}

      <div className="grid gap-3">
        <div className="min-w-0">
          {visibleLogs.length ? (
            <div className="grid max-h-40 gap-2 overflow-y-auto pr-16">
              {visibleLogs.map((log) => (
                <div key={log.id} className="group/log rounded-xl border border-amber-100 bg-white/80 px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="font-mono text-[12px] font-semibold text-amber-700">{log.createdAt}</div>
                    <div className="flex shrink-0 items-center gap-2 opacity-0 transition-opacity group-hover/log:opacity-100">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingLogId(log.id)
                          setEditNote(log.note)
                        }}
                        className="text-[11px] font-medium text-slate-500 hover:text-amber-700"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteLog(log.id)}
                        disabled={mutatingLogId === log.id}
                        className="text-[11px] font-medium text-slate-400 hover:text-rose-600 disabled:opacity-50"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                  {editingLogId === log.id ? (
                    <div className="mt-2 grid gap-2">
                      <textarea
                        value={editNote}
                        onChange={(event) => setEditNote(event.target.value)}
                        className="min-h-20 rounded-xl border border-amber-100 bg-white px-3 py-2 text-[13px] leading-5 text-slate-700 outline-none transition-colors focus:border-amber-300"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void saveEdit(log.id)}
                          disabled={!editNote.trim() || mutatingLogId === log.id}
                          className="rounded-full bg-amber-600 px-3 py-1 text-[11px] font-medium text-white disabled:opacity-50"
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingLogId(null)
                            setEditNote('')
                          }}
                          className="rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-medium text-slate-500"
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-1 whitespace-pre-wrap text-[14px] font-semibold leading-6 text-slate-900">
                      {log.note}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[13px] font-medium leading-6 text-slate-500">
              暂无交易感想。可以记录这座城市站交易过程中的判断、犹豫和复盘。
            </div>
          )}
        </div>
      </div>

      {editing ? (
        <div className="mt-3 grid gap-2">
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="写下本次交易过程中的感想..."
            className="min-h-20 rounded-xl border border-amber-100 bg-white px-3 py-2 text-[13px] leading-5 text-slate-700 outline-none transition-colors focus:border-amber-300"
          />
          {error ? <div className="text-[12px] text-rose-600">{error}</div> : null}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void saveNote()}
              disabled={!note.trim() || saving}
              className="rounded-full bg-amber-600 px-3 py-1.5 text-[12px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? '保存中' : '保存'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false)
                setError(null)
              }}
              className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-500"
            >
              取消
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export function WeatherMarketRankingCard({
  city,
  href,
  expanded,
  onToggle,
  onRefresh,
  onLoadTomorrow,
  onToggleTomorrowTracking,
  localDate,
  localTime,
  loading = false,
  error,
  tomorrowLoading = false,
  tomorrowError,
  tomorrowData,
  tomorrowTracked = false,
  tomorrowTrackingLoading = false,
  tomorrowTrackedCity,
  tomorrowHistory = [],
  metarLoading = false,
  metarError,
  metarRows,
  nwpData,
  nwpLoading = false,
  nwpError,
  onRefreshNwp,
  modelInferenceConfigured = false,
  modelInferenceLoading = false,
  modelInferenceError,
  modelInferenceRows = [],
  onRefreshModelInference,
  trendLoading = false,
  trendError,
  trendData,
  onAnalyzeTrend,
  onAppendTradingNote,
  onUpdateTradingNote,
  onDeleteTradingNote,
  topMarkets,
  eventSlug = '',
}: WeatherMarketRankingCardProps) {
  const visibleMetarRows = (metarRows ?? []).slice(0, 5)
  const metarChartRows = [...(metarRows ?? [])].reverse().map((row) => ({
    observed_at_utc: row.observed_at_utc,
    temp_c: row.temp_c,
  }))
  const tomorrowChartRows = (tomorrowData?.hourlyRows ?? []).map((row) => ({
    time: row.time,
    temperature: row.temperature,
  }))
  const nwpChartModels = (nwpData?.models ?? [])
    .filter((model) => model.modelKey === 'ecmwf_ifs' || model.modelKey === 'dwd_icon' || model.modelKey === 'gfs_global')
    .map((model) => ({
      modelKey: model.modelKey,
      modelLabel: model.modelLabel,
      hourly: getNwpDaytimePoints(model.hourly, nwpData?.localDate),
    }))
  const nwpPeakSummaries = (nwpData?.models ?? [])
    .filter((model) => model.modelKey === 'ecmwf_ifs' || model.modelKey === 'dwd_icon' || model.modelKey === 'gfs_global')
    .map((model) => {
      const peak = getNwpDaytimePeak(model.hourly, nwpData?.localDate)
      const currentCurveTemp = getNwpCurrentCurveTemperature(model.hourly, nwpData?.localDate, localTime)
      return {
        key: model.modelKey,
        label: getCompactNwpLabel(model.modelKey, model.modelLabel),
        color: getNwpSummaryColor(model.modelKey),
        temp: peak.temp,
        time: peak.time,
        countdown: formatPeakCountdown(peak.time, localTime),
        delta:
          typeof peak.temp === 'number' &&
          Number.isFinite(peak.temp) &&
          typeof currentCurveTemp === 'number' &&
          Number.isFinite(currentCurveTemp)
            ? peak.temp - currentCurveTemp
            : null,
      }
    })
  const latestModelInference = modelInferenceRows.find((row) => row.status === 'succeeded') ?? null
  const temperatureSeries = buildTemperatureSeries(
    metarChartRows,
    modelInferenceRows,
    tomorrowChartRows,
    nwpChartModels,
    city.timezone,
  )
  const blendedPointCount = new Set([
    ...temperatureSeries.flatMap((series) => series.points.map((point) => point.timeKey).filter(Boolean)),
  ]).size
  const metarChartWidth = getMetarChartWidth(blendedPointCount)
  const metarChart = getTemperatureBlendChart(temperatureSeries, metarChartWidth, METAR_CHART_HEIGHT)
  const tomorrowCurrentCurveTemp = getTomorrowCurrentCurveTemperature(tomorrowData, localTime)
  const tomorrowPeakDelta =
    typeof tomorrowData?.todayHighTempC === 'number' &&
    Number.isFinite(tomorrowData.todayHighTempC) &&
    typeof tomorrowCurrentCurveTemp === 'number' &&
    Number.isFinite(tomorrowCurrentCurveTemp)
      ? tomorrowData.todayHighTempC - tomorrowCurrentCurveTemp
      : null
  const tomorrowPeakCountdown = formatPeakCountdown(tomorrowData?.peakTimeLocal, localTime)

  return (
    <WeatherCardShell
      expanded={expanded}
      onToggle={onToggle}
      href={href}
      title={renderTitle(city)}
      subtitle={`${city.airportCode || '--'} | ${localDate || '--'}`}
      localTime={localTime}
      headerClassName="bg-[linear-gradient(120deg,rgba(13,148,136,0.08),rgba(14,165,233,0.04),rgba(15,23,42,0.02))]"
      accentClassName="hover:text-teal-600"
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onLoadTomorrow?.()
            }}
            className="rounded-full border border-slate-200 bg-white/90 p-2 text-slate-500 transition-all hover:border-sky-200 hover:text-sky-600"
            aria-label={`Load Tomorrow.io forecast for ${city.nameEn}`}
          >
            <CloudSun className={`h-4 w-4 ${tomorrowLoading ? 'animate-pulse' : ''}`} />
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onToggleTomorrowTracking?.()
            }}
            className={`rounded-full border p-2 transition-all ${
              tomorrowTracked
                ? 'border-sky-200 bg-sky-50 text-sky-700 hover:border-sky-300'
                : 'border-slate-200 bg-white/90 text-slate-500 hover:border-sky-200 hover:text-sky-600'
            }`}
            aria-label={`${tomorrowTracked ? 'Stop tracking' : 'Track'} Tomorrow.io forecast for ${city.nameEn}`}
            title={tomorrowTracked ? '停止追踪 Tomorrow.io' : '追踪 Tomorrow.io'}
          >
            {tomorrowTracked ? (
              <Bell className={`h-4 w-4 ${tomorrowTrackingLoading ? 'animate-pulse' : ''}`} />
            ) : (
              <BellOff className={`h-4 w-4 ${tomorrowTrackingLoading ? 'animate-pulse' : ''}`} />
            )}
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onRefresh?.()
            }}
            className="rounded-full border border-slate-200 bg-white/90 p-2 text-slate-500 transition-all hover:border-teal-200 hover:text-teal-600"
            aria-label={`Refresh ${city.nameEn} market data`}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      }
    >
      {loading ? (
        <div className="rounded-3xl border border-slate-200 bg-[linear-gradient(135deg,#f8fafc,#eef6ff)] px-5 py-8 text-sm text-slate-500">
          正在刷新这座城市的盘口数据...
        </div>
      ) : (
        <>
          {error ? (
            <div className="rounded-3xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-700">
              盘口数据暂不可用：{error}
            </div>
          ) : null}
          <TradingNotesBox
            logs={city.tradingLogs}
            onAppendTradingNote={onAppendTradingNote}
            onUpdateTradingNote={onUpdateTradingNote}
            onDeleteTradingNote={onDeleteTradingNote}
          />

          <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,0.8fr)_minmax(270px,0.95fr)_minmax(300px,1.05fr)_minmax(320px,1.1fr)]">
            <div className="grid gap-2.5">
              {(topMarkets ?? []).map((market) => (
                (() => {
                  return (
                    <div
                      key={market.id}
                      className="relative overflow-hidden rounded-2xl border border-slate-200 bg-[linear-gradient(145deg,#ffffff,#f8fbff)] px-3.5 py-2.5 shadow-[0_8px_18px_rgba(15,23,42,0.035)]"
                    >
                      <div className="absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,rgba(13,148,136,0),rgba(13,148,136,0.5),rgba(14,165,233,0))]" />

                      <div className="grid grid-cols-[minmax(80px,0.18fr)_minmax(0,1fr)_auto] items-center gap-3">
                        <div>
                          <div className="font-mono text-xl font-semibold leading-none tracking-tight text-slate-950">
                            {formatPercent(market.yesPrice)}
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-[linear-gradient(90deg,#14b8a6,#0ea5e9)] transition-all duration-500"
                              style={{ width: probabilityWidth(market.yesPrice) }}
                            />
                          </div>
                        </div>

                        <div className="min-w-0">
                          <div className="line-clamp-2 text-sm font-semibold leading-5 tracking-tight text-slate-950">
                            {buildCompactMarketTitle(market)}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <a
                            href={market.slug ? `https://polymarket.com/event/${market.slug}` : href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-xl border border-slate-200 bg-white/90 p-1.5 text-slate-500 transition-all hover:border-teal-200 hover:text-teal-600"
                          >
                            <ExternalLink className="h-4 w-4" />
                          </a>
                        </div>
                      </div>
                    </div>
                  )
                })()
              ))}

              {topMarkets?.length ? null : (
                <div className="rounded-[24px] border border-slate-200 bg-[linear-gradient(145deg,#ffffff,#f8fbff)] px-4 py-4 text-sm text-slate-500">
                  当前没有可展示的活跃盘口。
                </div>
              )}
            </div>

            <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-[linear-gradient(180deg,#f8fbff,#f4f7fb)] px-3.5 py-3.5 shadow-[0_8px_18px_rgba(15,23,42,0.035)]">
              <div className="absolute right-0 top-0 h-20 w-20 rounded-full bg-sky-100/40 blur-2xl" />
              <div className="relative">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-900">
                  <div className="inline-flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5 text-sky-600" />
                    Tomorrow.io
                  </div>
                  <span className={`text-[12px] font-medium ${tomorrowTracked ? 'text-sky-700' : 'text-slate-400'}`}>
                    {tomorrowTracked ? '追踪中' : '未追踪'}
                  </span>
                </div>

                {!tomorrowData && !tomorrowLoading && !tomorrowError ? (
                  <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white/70 px-3 py-4 text-[13px] text-slate-500">
                    点击上方 `T` 按钮后，请求这个机场今天可能的最高温度。
                  </div>
                ) : null}

                {tomorrowLoading ? (
                  <div className="mt-3 rounded-2xl border border-slate-200 bg-white/80 px-3 py-4 text-[13px] text-slate-500">
                    正在请求 Tomorrow.io 预测...
                  </div>
                ) : null}

                {tomorrowError ? (
                  <div className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-4 text-[13px] text-rose-700">
                    {tomorrowError}
                  </div>
                ) : null}

                {tomorrowData ? (
                  <div className="mt-2.5 grid gap-2">
                    {tomorrowTracked ? (
                      <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/70 bg-white/80 px-3 py-2 text-[12px] text-slate-500">
                        <div className="truncate">最后 {tomorrowTrackedCity?.last_requested_at_utc || '--'}</div>
                        <div className="truncate text-right">下次 {tomorrowTrackedCity?.next_requested_at_utc || '--'}</div>
                        {tomorrowTrackedCity?.last_error ? (
                          <div className="col-span-2 text-rose-600">{tomorrowTrackedCity.last_error}</div>
                        ) : null}
                      </div>
                    ) : null}

                    <div className="rounded-xl border border-white/70 bg-white/85 px-3 py-2">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-600">
                        <span className="font-mono text-lg font-semibold leading-none text-slate-950">
                          {formatTemp(tomorrowData.todayHighTempC)}
                        </span>
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 font-mono font-semibold text-amber-700">
                          距峰 {formatDeltaTemp(tomorrowPeakDelta)}
                        </span>
                        <span className="font-mono font-semibold text-sky-700">{tomorrowData.peakTimeLocal || '--'}</span>
                        <span className={getPeakCountdownClassName(tomorrowPeakCountdown.expired)}>
                          {tomorrowPeakCountdown.label}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-2">
                      <div className="text-[10px] uppercase tracking-[0.22em] text-slate-400">Peak Hours</div>
                      <div className="mt-1.5 grid gap-1">
                        {tomorrowData.peakHours.slice(0, 3).map((entry) => (
                          <div key={entry.time} className="flex items-center justify-between text-[12px] text-slate-600">
                            <span>{entry.localTime}</span>
                            <span className="font-mono text-slate-900">{formatTemp(entry.temperature)}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {tomorrowHistory.length ? (
                      <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-2">
                        <div className="text-[10px] uppercase tracking-[0.22em] text-slate-400">History</div>
                        <div className="mt-1.5 grid gap-1">
                          {tomorrowHistory.slice(0, 5).map((run) => (
                            <div key={run.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 text-[12px] text-slate-600">
                              <span className="truncate">{run.requestedAtLocal}</span>
                              <span className="font-mono text-slate-900">
                                {formatTemp(run.todayHighTempC)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-[linear-gradient(180deg,#ffffff,#f8fafc)] px-3.5 py-3.5 shadow-[0_8px_18px_rgba(15,23,42,0.035)]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">最近机场实况</div>
                </div>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                  5条
                </span>
              </div>

              {metarLoading ? (
                <div className="mt-3 rounded-xl border border-slate-200 bg-white/80 px-3 py-3 text-[13px] text-slate-500">
                  正在加载机场报文...
                </div>
              ) : null}

              {metarError ? (
                <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-[13px] text-rose-700">
                  {metarError}
                </div>
              ) : null}

              {!metarLoading && !metarError && !visibleMetarRows.length ? (
                <div className="mt-3 rounded-xl border border-dashed border-slate-200 bg-white/75 px-3 py-3 text-[13px] text-slate-500">
                  暂时没有可展示的机场报文。
                </div>
              ) : null}

              {!metarLoading && !metarError && visibleMetarRows.length ? (
                <div className="mt-3 grid gap-1.5">
                  {visibleMetarRows.map((row) => (
                    <div
                      key={`${row.observed_at_utc}-${row.raw_text}`}
                      className="rounded-xl border border-slate-100 bg-white/85 px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[10px] uppercase tracking-[0.16em] text-slate-400">
                          {row.observed_at_local}
                        </span>
                        <span className="shrink-0 rounded-full bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-900">
                          {formatMetric(row.temp_c, 0)}°C
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-1 font-mono text-[11px] leading-4 text-slate-700">
                        {row.raw_text}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-[linear-gradient(180deg,#ffffff,#f7fafc)] px-3.5 py-3.5 shadow-[0_8px_18px_rgba(15,23,42,0.035)]">
              <div className="absolute right-0 top-0 h-20 w-20 rounded-full bg-teal-100/45 blur-2xl" />
              <div className="relative">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">AI 天气解读</div>
                    <div className="mt-0.5 text-[12px] text-slate-500">METAR + ECMWF</div>
                  </div>
                  <button
                    type="button"
                    onClick={onAnalyzeTrend}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-[12px] font-medium text-teal-700 transition-colors hover:border-teal-300 hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={trendLoading || !onAnalyzeTrend}
                  >
                    <Sparkles className={`h-3.5 w-3.5 ${trendLoading ? 'animate-pulse' : ''}`} />
                    {trendLoading ? '分析中' : trendData ? '重新分析' : '开始分析'}
                  </button>
                </div>

                {trendError ? (
                  <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-[13px] text-rose-700">
                    {trendError}
                  </div>
                ) : null}

                {!trendData && !trendLoading && !trendError ? (
                  <div className="mt-3 rounded-xl border border-dashed border-slate-200 bg-white/75 px-3 py-3 text-[13px] leading-5 text-slate-500">
                    读取最近机场实况和 ECMWF 模型，解读当前天气与模型原本的当天走势。
                  </div>
                ) : null}

                {trendLoading ? (
                  <div className="mt-3 rounded-xl border border-slate-200 bg-white/80 px-3 py-3 text-[13px] text-slate-500">
                    正在解读机场实况与 ECMWF...
                  </div>
                ) : null}

                {trendData ? (
                  <div className="mt-3 grid gap-2">
                    <div className="group/metar relative rounded-xl border border-slate-100 bg-white/85 px-3 py-2">
                      <div className="text-[10px] uppercase tracking-[0.2em] text-slate-400">METAR</div>
                      <div className="mt-1 line-clamp-3 text-[12px] leading-5 text-slate-700">
                        {trendData.analysis.metar_weather_analysis}
                      </div>
                      <div className="pointer-events-none absolute inset-x-0 top-full z-20 mt-2 hidden rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12px] leading-5 text-slate-700 shadow-[0_16px_40px_rgba(15,23,42,0.14)] group-hover/metar:block">
                        {trendData.analysis.metar_weather_analysis}
                      </div>
                    </div>

                    <div className="group/ecmwf relative rounded-xl border border-slate-100 bg-white/85 px-3 py-2">
                      <div className="text-[10px] uppercase tracking-[0.2em] text-slate-400">ECMWF</div>
                      <div className="mt-1 line-clamp-3 text-[12px] leading-5 text-slate-700">
                        {trendData.analysis.ecmwf_forecast_analysis}
                      </div>
                      <div className="pointer-events-none absolute inset-x-0 top-full z-20 mt-2 hidden rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12px] leading-5 text-slate-700 shadow-[0_16px_40px_rgba(15,23,42,0.14)] group-hover/ecmwf:block">
                        {trendData.analysis.ecmwf_forecast_analysis}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-[24px] border border-slate-200 bg-[linear-gradient(180deg,#fafcff,#f5f8fc)] px-4 py-3 shadow-[0_8px_20px_rgba(15,23,42,0.04)]">
            <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="text-sm font-semibold text-slate-900">机场实况与模型温度曲线</div>
              </div>

              <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                {modelInferenceConfigured && latestModelInference ? (
                  <div className="inline-flex items-center gap-2 rounded-full border border-pink-200 bg-pink-50/90 px-2.5 py-1.5 text-[12px] text-pink-800">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-pink-600" />
                    <span className="font-semibold">融合 Tmax</span>
                    <span className="font-mono text-sm font-bold text-pink-950">
                      {formatTemp(latestModelInference.predictedTmaxC)}
                    </span>
                    <span className="rounded-full bg-white/80 px-2 py-0.5 font-mono font-semibold">
                      取整 {latestModelInference.roundedTmax ?? '--'}°C
                    </span>
                    <span className="font-mono text-[11px]">{latestModelInference.triggerType}</span>
                    <span className="font-mono text-[11px]">{formatInferenceTime(latestModelInference.triggerAtLocal)}</span>
                  </div>
                ) : null}

                {modelInferenceConfigured && modelInferenceLoading ? (
                  <span className="rounded-full border border-pink-200 bg-pink-50 px-2.5 py-1.5 text-[12px] text-pink-700">
                    预测刷新中
                  </span>
                ) : null}

                {modelInferenceConfigured && modelInferenceError ? (
                  <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[12px] text-rose-700">
                    预测读取失败
                  </span>
                ) : null}

                {nwpPeakSummaries.map((summary) => (
                  <div
                    key={`nwp-peak-summary-${summary.key}`}
                    className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/90 px-2.5 py-1.5 text-[12px] text-slate-600"
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: summary.color }}
                    />
                    <span className="font-semibold text-slate-700">{summary.label}</span>
                    <span className="font-mono font-semibold text-slate-950">{formatTemp(summary.temp)}</span>
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 font-mono font-semibold text-amber-700">
                      距峰 {formatDeltaTemp(summary.delta)}
                    </span>
                    <span className="font-mono font-semibold text-sky-700">{formatLocalModelTime(summary.time)}</span>
                    <span className={getPeakCountdownClassName(summary.countdown.expired)}>
                      {summary.countdown.label}
                    </span>
                  </div>
                ))}

                {nwpError ? (
                  <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[12px] text-rose-700">
                    模型失败
                  </span>
                ) : null}

                <button
                  type="button"
                  onClick={onRefreshNwp}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-teal-200 hover:text-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={nwpLoading || !onRefreshNwp}
                  title={nwpError || '刷新 ECMWF / DWD 模型'}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${nwpLoading ? 'animate-spin' : ''}`} />
                  {nwpLoading ? '模型刷新中' : '刷新模型'}
                </button>

                {modelInferenceConfigured ? (
                  <button
                    type="button"
                    onClick={onRefreshModelInference}
                    className="inline-flex items-center gap-1.5 rounded-full border border-pink-200 bg-white/90 px-3 py-1.5 text-xs font-medium text-pink-700 transition-colors hover:bg-pink-50 disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={modelInferenceLoading || !onRefreshModelInference}
                    title={modelInferenceError || '刷新最高温融合模型记录'}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${modelInferenceLoading ? 'animate-spin' : ''}`} />
                    刷新预测
                  </button>
                ) : null}

              </div>
            </div>

            {metarLoading ? (
              <div className="rounded-2xl border border-slate-200 bg-white/80 px-3 py-3 text-[13px] text-slate-500">
                正在加载机场报文...
              </div>
            ) : null}

            {metarError ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3 py-3 text-[13px] text-rose-700">
                {metarError}
              </div>
            ) : null}

            {!metarLoading && !metarError && !(metarRows?.length) ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white/70 px-3 py-3 text-[13px] text-slate-500">
                暂时没有可展示的机场报文。
              </div>
            ) : null}

            {!metarLoading && !metarError && metarRows?.length ? (
              <div className="mb-3 rounded-2xl border border-white/70 bg-white/90 px-3 py-3">
                {metarChart.xPositions.length ? (
                  <div className="overflow-x-auto pb-2">
                    <div style={{ width: `${metarChartWidth}px` }}>
                      <svg viewBox={`0 0 ${metarChartWidth} ${METAR_CHART_HEIGHT}`} className="h-64 w-full">
                        {metarChart.xPositions.map((position) => (
                          <line
                            key={`metar-grid-${position.label}-${position.x}`}
                            x1={position.x}
                            y1="24"
                            x2={position.x}
                            y2={METAR_CHART_HEIGHT - 24}
                            stroke="rgba(148, 163, 184, 0.16)"
                            strokeDasharray="4 6"
                          />
                        ))}

                        {metarChart.series.map((series) =>
                          series.path ? (
                            <path
                              key={`temperature-path-${series.key}`}
                              d={series.path}
                              fill="none"
                              stroke={series.color}
                              strokeWidth={series.strokeWidth ?? 2.5}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeDasharray={series.strokeDasharray}
                            />
                          ) : null,
                        )}

                        {metarChart.series.map((series, seriesIndex) =>
                          series.positions.map((position, index) => (
                            <g key={`temperature-point-${series.key}-${position.label}-${index}`}>
                              <circle
                                cx={position.x}
                                cy={position.y}
                                r={getSeriesDotRadius(series.key)}
                                fill={series.color}
                                fillOpacity={series.key === 'metar' ? 1 : 0.88}
                              />
                              {shouldShowSeriesLabel(series.key, position, index, series.positions.length) ? (
                                <text
                                  x={position.x}
                                  y={getForecastLabelPosition(position, index, seriesIndex, METAR_CHART_HEIGHT)}
                                  textAnchor="middle"
                                  fontSize="11"
                                  fill={series.color}
                                >
                                  {position.value.toFixed(getSeriesLabelDigits(series.key))}
                                </text>
                              ) : null}
                            </g>
                          )),
                        )}

                      </svg>

                      <div
                        className="mt-1 inline-grid gap-y-2 text-[11px] text-slate-500"
                        style={{
                          width: `${metarChartWidth}px`,
                          gridTemplateColumns: `repeat(${metarChart.xPositions.length}, minmax(56px, 1fr))`,
                        }}
                      >
                        {metarChart.xPositions.map((position, index) => (
                          <div key={`metar-axis-${position.label}-${position.x}`} className="text-center">
                            {index > 0 && metarChart.xPositions[index - 1]?.label === position.label ? '' : position.label}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px] text-slate-500">
                      {metarChart.series.map((series) => (
                        <span key={`temperature-legend-${series.key}`} className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: series.color }} />
                          {series.label}
                        </span>
                      ))}
                    </div>

                  </div>
                ) : null}
              </div>
            ) : null}

            {modelInferenceConfigured && !modelInferenceLoading && !modelInferenceError && !modelInferenceRows.length ? (
              <div className="mt-3 rounded-2xl border border-dashed border-pink-200 bg-pink-50/40 px-3 py-3 text-[13px] text-pink-700">
                今天还没有最高温模型推理记录；下一份 METAR、SPECI 或 TAF 到达后会自动生成。
              </div>
            ) : null}

            {modelInferenceConfigured && modelInferenceRows.length ? (
              <div className="mt-3 rounded-2xl border border-pink-100 bg-white/90 px-3 py-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-pink-700">
                    融合 Tmax 推理轨迹
                  </div>
                  <div className="text-[11px] text-slate-400">最近 {Math.min(modelInferenceRows.length, 8)} 次</div>
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-4">
                  {modelInferenceRows.slice(0, 8).map((row) => (
                    <div key={row.id} className="rounded-xl border border-slate-100 bg-slate-50/70 px-2.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-slate-500">
                          {formatInferenceTime(row.triggerAtLocal)}
                        </span>
                        <span className="rounded-full bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">
                          {row.triggerType}
                        </span>
                      </div>
                      <div className="mt-1 flex items-end justify-between gap-2">
                        <span className={`font-mono text-base font-bold ${row.status === 'succeeded' ? 'text-pink-700' : 'text-slate-400'}`}>
                          {row.status === 'succeeded' ? formatTemp(row.predictedTmaxC) : row.status}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          实况高 {formatTemp(row.maxTemperatureSoFarC)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

          </div>
        </>
      )}

    </WeatherCardShell>
  )
}
