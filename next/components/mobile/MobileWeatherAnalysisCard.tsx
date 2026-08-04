'use client'

import { Bell, BellOff, ChevronDown, ChevronRight, CloudSun, ExternalLink, RefreshCw, Sparkles, Star } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'
import { hasTrainedWeatherModel } from '@/services/weather-model/trained-stations'
import type { NwpPanelData } from '@/app/weather-analysis/components/NwpAnalysisPanel'
import type {
  MarketCard,
  MetarRow,
  TomorrowForecastData,
  TomorrowHistoryRun,
  TomorrowTrackedCity,
  WeatherTrendData,
} from '@/app/weather-analysis/useWeatherAnalysis'

type MobileWeatherAnalysisCardProps = {
  card: MarketCard
  city: City
  expanded: boolean
  localDate?: string
  localTime?: string
  loading?: boolean
  error?: string | null
  tomorrowLoading?: boolean
  tomorrowError?: string | null
  tomorrowData?: TomorrowForecastData | null
  tomorrowTracked?: boolean
  tomorrowTrackingLoading?: boolean
  tomorrowTrackedCity?: TomorrowTrackedCity | null
  tomorrowHistory?: TomorrowHistoryRun[]
  metarLoading?: boolean
  metarError?: string | null
  metarRows?: MetarRow[] | null
  nwpData?: NwpPanelData | null
  nwpLoading?: boolean
  nwpError?: string | null
  trendLoading?: boolean
  trendError?: string | null
  trendData?: WeatherTrendData | null
  onToggle: () => void
  onRefresh: () => void
  onLoadTomorrow: () => void
  onToggleTomorrowTracking: () => void
  onRefreshNwp: () => void
  onAnalyzeTrend: () => void
}

type NwpChartPoint = {
  time: string
  temperature_2m: number | null
}

type TemperatureSeries = {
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

const CHART_HEIGHT = 210

function gradeClassName(grade: 'A' | 'B' | 'C') {
  if (grade === 'A') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (grade === 'B') return 'border-amber-200 bg-amber-50 text-amber-700'
  return 'border-rose-200 bg-rose-50 text-rose-700'
}

function formatPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`
}

function formatTemp(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(1)}°C`
}

function formatMetric(value: number | null | undefined, digits = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return value.toFixed(digits)
}

function formatDeltaTemp(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}°C`
}

function probabilityWidth(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0%'
  return `${Math.max(0, Math.min(1, value)) * 100}%`
}

function buildCompactMarketTitle(question: string, fallback: string) {
  const compact = question
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}$/i, '')
  return compact || fallback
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
  if (peakSeconds === null || currentSeconds === null) return { label: '--', expired: false }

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

function countdownClassName(expired: boolean) {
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
  return (
    candidates.find((row) => row.hour === currentHour)?.temperature ??
    candidates
      .filter((row) => row.hour < currentHour)
      .sort((left, right) => right.hour - left.hour)[0]?.temperature ??
    candidates.sort((left, right) => Math.abs(left.hour - currentHour) - Math.abs(right.hour - currentHour))[0]
      ?.temperature ??
    null
  )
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
      if (best.temp === null || point.temperature_2m > best.temp) return { temp: point.temperature_2m, time: point.time }
      return best
    },
    { temp: null, time: null },
  )
}

function formatLocalModelTime(value: string | null | undefined) {
  if (!value) return '--'
  const match = value.match(/T(\d{2}):(\d{2})/)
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
  metarRows: MetarRow[],
  tomorrowData: TomorrowForecastData | null | undefined,
  nwpData: NwpPanelData | null | undefined,
  timeZone: string,
) {
  const nwpStyleByKey: Record<string, Pick<TemperatureSeries, 'color' | 'strokeDasharray' | 'strokeWidth'>> = {
    ecmwf_ifs: { color: '#0f766e', strokeWidth: 2.5 },
    dwd_icon: { color: '#7c3aed', strokeWidth: 2.5 },
    gfs_global: { color: '#2563eb', strokeWidth: 2.5 },
  }

  const nwpModels = (nwpData?.models ?? [])
    .filter((model) => model.modelKey === 'ecmwf_ifs' || model.modelKey === 'dwd_icon' || model.modelKey === 'gfs_global')
    .map((model) => ({
      modelKey: model.modelKey,
      modelLabel: model.modelLabel,
      hourly: getNwpDaytimePoints(model.hourly, nwpData?.localDate),
    }))

  return [
    {
      key: 'metar',
      label: 'METAR',
      color: '#f97316',
      strokeWidth: 3,
      points: [...metarRows].reverse().map((point) => {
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
      points: (tomorrowData?.hourlyRows ?? []).map((point) => {
        const local = formatLocalPartsInTimeZone(point.time, timeZone)
        return {
          timeKey: local?.key ?? null,
          label: local?.label ?? '--',
          value: point.temperature,
        }
      }),
    },
    ...nwpModels.map((model) => {
      const style = nwpStyleByKey[model.modelKey] ?? { color: '#64748b', strokeDasharray: '4 4', strokeWidth: 2 }
      return {
        key: model.modelKey,
        label: getCompactNwpLabel(model.modelKey, model.modelLabel),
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
  ] satisfies TemperatureSeries[]
}

function getChartWidth(pointCount: number) {
  if (pointCount <= 1) return 360
  return Math.max(360, 24 + (pointCount - 1) * 48)
}

function getTemperatureChart(seriesInputs: TemperatureSeries[], width: number, height: number) {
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

  if (!allValues.length || !orderedTimes.length) {
    return {
      series: [] as Array<TemperatureSeries & { path: string; positions: Array<{ x: number; y: number; value: number; isPeak: boolean }> }>,
      xPositions: [] as Array<{ x: number; label: string }>,
    }
  }

  const min = Math.min(...allValues)
  const max = Math.max(...allValues)
  const range = Math.max(max - min, 1)
  const innerWidth = width - 28
  const innerHeight = height - 40
  const xPositions = orderedTimes.map((timeKey, index) => ({
    x: 14 + (orderedTimes.length === 1 ? innerWidth / 2 : (index / (orderedTimes.length - 1)) * innerWidth),
    label: timeKey.slice(11, 16),
  }))
  const xByTime = new Map(orderedTimes.map((timeKey, index) => [timeKey, xPositions[index]?.x ?? 14]))

  return {
    series: visibleSeries.map((item) => {
      const peakValue = Math.max(...item.points.map((point) => point.value))
      const positions = item.points.map((point) => {
        const x = xByTime.get(point.timeKey) ?? 14
        const y = 20 + innerHeight - ((point.value - min) / range) * innerHeight
        return { x, y, value: point.value, isPeak: point.value === peakValue }
      })
      const path = positions
        .map((position, index) => `${index === 0 ? 'M' : 'L'} ${position.x.toFixed(2)} ${position.y.toFixed(2)}`)
        .join(' ')

      return { ...item, path, positions }
    }),
    xPositions,
  }
}

function ActionButton({
  children,
  title,
  onClick,
  active = false,
  disabled = false,
}: {
  children: React.ReactNode
  title: string
  onClick: () => void
  active?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors disabled:opacity-50 ${
        active
          ? 'border-sky-200 bg-sky-50 text-sky-700'
          : 'border-slate-200 bg-white text-slate-500 active:border-teal-200 active:text-teal-700'
      }`}
    >
      {children}
    </button>
  )
}

function MobileSection({
  title,
  right,
  children,
}: {
  title: string
  right?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-3 shadow-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  )
}

export function MobileWeatherAnalysisCard({
  card,
  city,
  expanded,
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
  trendLoading = false,
  trendError,
  trendData,
  onToggle,
  onRefresh,
  onLoadTomorrow,
  onToggleTomorrowTracking,
  onRefreshNwp,
  onAnalyzeTrend,
}: MobileWeatherAnalysisCardProps) {
  const grade = city.airportCode ? CITY_GRADE_MAP[city.airportCode] : undefined
  const topMarkets = card.data?.topMarkets ?? []
  const visibleMetarRows = (metarRows ?? []).slice(0, 4)
  const tomorrowCurrentCurveTemp = pickTemperatureByCurrentHour(
    tomorrowData?.hourlyRows ?? [],
    localTime,
    (point) => point.localTime,
    (point) => point.temperature,
  ) ?? tomorrowData?.currentHour?.temperature ?? null
  const tomorrowPeakDelta =
    typeof tomorrowData?.todayHighTempC === 'number' &&
    Number.isFinite(tomorrowData.todayHighTempC) &&
    typeof tomorrowCurrentCurveTemp === 'number' &&
    Number.isFinite(tomorrowCurrentCurveTemp)
      ? tomorrowData.todayHighTempC - tomorrowCurrentCurveTemp
      : null
  const tomorrowPeakCountdown = formatPeakCountdown(tomorrowData?.peakTimeLocal, localTime)
  const nwpPeakSummaries = (nwpData?.models ?? [])
    .filter((model) => model.modelKey === 'ecmwf_ifs' || model.modelKey === 'dwd_icon' || model.modelKey === 'gfs_global')
    .map((model) => {
      const peak = getNwpDaytimePeak(model.hourly, nwpData?.localDate)
      const currentCurveTemp = pickTemperatureByCurrentHour(
        nwpData?.localDate ? model.hourly.filter((point) => point.time.startsWith(nwpData.localDate)) : model.hourly,
        localTime,
        (point) => point.time,
        (point) => point.temperature_2m,
      )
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
  const series = buildTemperatureSeries(metarRows ?? [], tomorrowData, nwpData, city.timezone)
  const pointCount = new Set(series.flatMap((item) => item.points.map((point) => point.timeKey).filter(Boolean))).size
  const chartWidth = getChartWidth(pointCount)
  const chart = getTemperatureChart(series, chartWidth, CHART_HEIGHT)

  return (
    <article className="w-full min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <button
        type="button"
        onClick={onToggle}
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-2 bg-[linear-gradient(120deg,rgba(20,184,166,0.08),rgba(14,165,233,0.06),rgba(248,250,252,1))] px-3 py-3 text-left"
      >
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <div className="min-w-0 truncate text-base font-semibold text-slate-950">
              {city.nameEn} | {city.nameCn}
            </div>
            {hasTrainedWeatherModel(city.airportCode) ? (
              <Star className="h-4 w-4 shrink-0 text-violet-600" fill="currentColor" aria-label="已部署最高温预测模型" />
            ) : null}
            {grade ? (
              <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${gradeClassName(grade)}`}>
                {grade}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <span>{city.airportCode || '--'}</span>
            <span>{localDate || '--'}</span>
            <a
              href={card.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => event.stopPropagation()}
              className="inline-flex items-center gap-1 text-teal-700"
            >
              Polymarket
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-base font-semibold text-slate-800">{localTime || '--'}</span>
          {expanded ? <ChevronDown className="h-5 w-5 text-slate-400" /> : <ChevronRight className="h-5 w-5 text-slate-400" />}
        </div>
      </button>

      {expanded ? (
        <div className="grid min-w-0 gap-3 bg-slate-50 px-3 py-3">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            <div className="flex min-w-0 items-center gap-2 overflow-x-auto pb-1">
              <ActionButton title="加载 Tomorrow.io" onClick={onLoadTomorrow}>
                <CloudSun className={`h-4 w-4 ${tomorrowLoading ? 'animate-pulse' : ''}`} />
              </ActionButton>
              <ActionButton
                title={tomorrowTracked ? '停止追踪 Tomorrow.io' : '追踪 Tomorrow.io'}
                onClick={onToggleTomorrowTracking}
                active={tomorrowTracked}
                disabled={tomorrowTrackingLoading}
              >
                {tomorrowTracked ? (
                  <Bell className={`h-4 w-4 ${tomorrowTrackingLoading ? 'animate-pulse' : ''}`} />
                ) : (
                  <BellOff className={`h-4 w-4 ${tomorrowTrackingLoading ? 'animate-pulse' : ''}`} />
                )}
              </ActionButton>
              <ActionButton title="刷新盘口" onClick={onRefresh}>
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </ActionButton>
              <ActionButton title="刷新模型" onClick={onRefreshNwp} disabled={nwpLoading}>
                <RefreshCw className={`h-4 w-4 ${nwpLoading ? 'animate-spin' : ''}`} />
              </ActionButton>
            </div>
            <button
              type="button"
              onClick={onAnalyzeTrend}
              disabled={trendLoading}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-3 text-xs font-medium text-teal-700 disabled:opacity-60"
            >
              <Sparkles className={`h-3.5 w-3.5 ${trendLoading ? 'animate-pulse' : ''}`} />
              {trendLoading ? '分析中' : trendData ? '重析' : 'AI'}
            </button>
          </div>

          {loading ? (
            <div className="rounded-xl border border-slate-200 bg-white px-3 py-4 text-sm text-slate-500">
              正在刷新这座城市的盘口数据...
            </div>
          ) : null}

          {error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-4 text-sm text-rose-700">{error}</div>
          ) : null}

          {!loading && !error ? (
            <>
              <MobileSection title="盘口">
                {topMarkets.length ? (
                  <div className="grid min-w-0 gap-2">
                    {topMarkets.map((market) => (
                      <div key={market.id} className="min-w-0 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
                        <div className="grid min-w-0 grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-2">
                          <div>
                            <div className="font-mono text-lg font-semibold leading-none text-slate-950">
                              {formatPercent(market.yesPrice)}
                            </div>
                            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200">
                              <div className="h-full rounded-full bg-[linear-gradient(90deg,#14b8a6,#0ea5e9)]" style={{ width: probabilityWidth(market.yesPrice) }} />
                            </div>
                          </div>
                          <div className="line-clamp-2 min-w-0 text-sm font-medium leading-5 text-slate-900">
                            {buildCompactMarketTitle(market.question, market.label)}
                          </div>
                          <a
                            href={market.slug ? `https://polymarket.com/event/${market.slug}` : card.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500"
                          >
                            <ExternalLink className="h-4 w-4" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-sm text-slate-500">
                    当前没有可展示的活跃盘口。
                  </div>
                )}
              </MobileSection>

              <MobileSection
                title="Tomorrow.io"
                right={
                  <span className={`text-xs font-medium ${tomorrowTracked ? 'text-sky-700' : 'text-slate-400'}`}>
                    {tomorrowTracked ? '追踪中' : '未追踪'}
                  </span>
                }
              >
                {!tomorrowData && !tomorrowLoading && !tomorrowError ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-sm text-slate-500">
                    点击云朵按钮请求今日最高温预测。
                  </div>
                ) : null}
                {tomorrowLoading ? <div className="text-sm text-slate-500">正在请求 Tomorrow.io 预测...</div> : null}
                {tomorrowError ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-sm text-rose-700">{tomorrowError}</div> : null}
                {tomorrowData ? (
                  <div className="grid min-w-0 gap-2">
                    <div className="grid min-w-0 grid-cols-2 gap-2">
                      <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2">
                        <div className="text-[11px] text-slate-500">今日高温</div>
                        <div className="mt-1 font-mono text-xl font-semibold text-slate-950">{formatTemp(tomorrowData.todayHighTempC)}</div>
                      </div>
                      <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2">
                        <div className="text-[11px] text-slate-500">峰值时间</div>
                        <div className="mt-1 font-mono text-xl font-semibold text-sky-700">{tomorrowData.peakTimeLocal || '--'}</div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-full bg-amber-50 px-2 py-1 font-mono font-semibold text-amber-700">
                        距峰 {formatDeltaTemp(tomorrowPeakDelta)}
                      </span>
                      <span className={countdownClassName(tomorrowPeakCountdown.expired)}>{tomorrowPeakCountdown.label}</span>
                    </div>
                    {tomorrowTracked ? (
                      <div className="grid min-w-0 gap-1 rounded-xl border border-sky-100 bg-sky-50 px-3 py-2 text-xs text-slate-600">
                        <div className="truncate">最后 {tomorrowTrackedCity?.last_requested_at_utc || '--'}</div>
                        <div className="truncate">下次 {tomorrowTrackedCity?.next_requested_at_utc || '--'}</div>
                        {tomorrowTrackedCity?.last_error ? <div className="text-rose-600">{tomorrowTrackedCity.last_error}</div> : null}
                      </div>
                    ) : null}
                    {tomorrowData.peakHours.length ? (
                      <div className="grid min-w-0 gap-1 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                        {tomorrowData.peakHours.slice(0, 3).map((entry) => (
                          <div key={entry.time} className="flex items-center justify-between">
                            <span>{entry.localTime}</span>
                            <span className="font-mono text-slate-900">{formatTemp(entry.temperature)}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {tomorrowHistory.length ? (
                      <div className="grid min-w-0 gap-1 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                        {tomorrowHistory.slice(0, 4).map((run) => (
                          <div key={run.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                            <span className="truncate">{run.requestedAtLocal}</span>
                            <span className="font-mono text-slate-900">{formatTemp(run.todayHighTempC)}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </MobileSection>

              <MobileSection title="机场实况" right={<span className="text-xs text-slate-400">{visibleMetarRows.length || 0}条</span>}>
                {metarLoading ? <div className="text-sm text-slate-500">正在加载机场报文...</div> : null}
                {metarError ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-sm text-rose-700">{metarError}</div> : null}
                {!metarLoading && !metarError && !visibleMetarRows.length ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-sm text-slate-500">
                    暂时没有可展示的机场报文。
                  </div>
                ) : null}
                {!metarLoading && !metarError && visibleMetarRows.length ? (
                  <div className="grid min-w-0 gap-2">
                    {visibleMetarRows.map((row) => (
                      <div key={`${row.observed_at_utc}-${row.raw_text}`} className="min-w-0 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[11px] uppercase text-slate-400">{row.observed_at_local}</span>
                          <span className="shrink-0 rounded-full bg-white px-2 py-0.5 font-mono text-xs font-semibold text-slate-900">
                            {formatMetric(row.temp_c, 0)}°C
                          </span>
                        </div>
                        <div className="mt-1 line-clamp-2 font-mono text-[11px] leading-4 text-slate-700">{row.raw_text}</div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </MobileSection>

              <MobileSection title="AI 天气解读">
                {trendError ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-sm text-rose-700">{trendError}</div> : null}
                {!trendData && !trendLoading && !trendError ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-sm text-slate-500">
                    点击 AI 按钮，用 METAR 与 ECMWF 生成走势解读。
                  </div>
                ) : null}
                {trendLoading ? <div className="text-sm text-slate-500">正在解读机场实况与 ECMWF...</div> : null}
                {trendData ? (
                  <div className="grid min-w-0 gap-2">
                    <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2">
                      <div className="text-[11px] uppercase tracking-wide text-slate-400">METAR</div>
                      <div className="mt-1 text-sm leading-5 text-slate-700">{trendData.analysis.metar_weather_analysis}</div>
                    </div>
                    <div className="min-w-0 rounded-xl bg-slate-50 px-3 py-2">
                      <div className="text-[11px] uppercase tracking-wide text-slate-400">ECMWF</div>
                      <div className="mt-1 text-sm leading-5 text-slate-700">{trendData.analysis.ecmwf_forecast_analysis}</div>
                    </div>
                  </div>
                ) : null}
              </MobileSection>

              <MobileSection
                title="温度曲线"
                right={nwpError ? <span className="text-xs text-rose-600">模型失败</span> : null}
              >
                {nwpPeakSummaries.length ? (
                  <div className="mb-2 flex max-w-full gap-2 overflow-x-auto pb-1">
                    {nwpPeakSummaries.map((summary) => (
                      <div key={summary.key} className="min-w-[178px] rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                        <div className="flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: summary.color }} />
                          <span className="font-semibold text-slate-700">{summary.label}</span>
                          <span className="font-mono font-semibold text-slate-950">{formatTemp(summary.temp)}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <span className="font-mono text-amber-700">距峰 {formatDeltaTemp(summary.delta)}</span>
                          <span className="font-mono text-sky-700">{formatLocalModelTime(summary.time)}</span>
                          <span className={countdownClassName(summary.countdown.expired)}>{summary.countdown.label}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
                {nwpLoading ? <div className="mb-2 text-sm text-slate-500">正在刷新模型数据...</div> : null}
                {nwpError ? <div className="mb-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-3 text-sm text-rose-700">{nwpError}</div> : null}
                {chart.xPositions.length ? (
                  <div className="max-w-full overflow-x-auto pb-1">
                    <div style={{ width: `${chartWidth}px` }}>
                      <svg viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`} className="h-[210px] w-full">
                        {chart.xPositions.map((position) => (
                          <line
                            key={`grid-${position.label}-${position.x}`}
                            x1={position.x}
                            y1="22"
                            x2={position.x}
                            y2={CHART_HEIGHT - 26}
                            stroke="rgba(148, 163, 184, 0.18)"
                            strokeDasharray="4 6"
                          />
                        ))}
                        {chart.series.map((item) =>
                          item.path ? (
                            <path
                              key={item.key}
                              d={item.path}
                              fill="none"
                              stroke={item.color}
                              strokeWidth={item.strokeWidth ?? 2.4}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeDasharray={item.strokeDasharray}
                            />
                          ) : null,
                        )}
                        {chart.series.map((item) =>
                          item.positions.map((position, index) => (
                            <g key={`${item.key}-${index}`}>
                              <circle cx={position.x} cy={position.y} r={item.key === 'metar' ? 4 : 3} fill={item.color} />
                              {(item.key === 'metar' || position.isPeak || index === 0 || index === item.positions.length - 1) ? (
                                <text x={position.x} y={Math.max(14, position.y - 9)} textAnchor="middle" fontSize="10" fill={item.color}>
                                  {position.value.toFixed(item.key === 'metar' ? 0 : 1)}
                                </text>
                              ) : null}
                            </g>
                          )),
                        )}
                      </svg>
                      <div
                        className="grid text-center text-[10px] text-slate-500"
                        style={{ gridTemplateColumns: `repeat(${chart.xPositions.length}, minmax(44px, 1fr))` }}
                      >
                        {chart.xPositions.map((position, index) => (
                          <div key={`axis-${position.label}-${position.x}`}>
                            {index > 0 && chart.xPositions[index - 1]?.label === position.label ? '' : position.label}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                      {chart.series.map((item) => (
                        <span key={`legend-${item.key}`} className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                          {item.label}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-sm text-slate-500">
                    展开后会自动加载 METAR 与模型数据；Tomorrow.io 可手动加载。
                  </div>
                )}
              </MobileSection>
            </>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}
