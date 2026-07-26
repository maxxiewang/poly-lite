'use client'

import { type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Brain, CloudSun, ExternalLink, FileText, RefreshCw, X } from 'lucide-react'

import type { City } from '@/app/weatherlist/types'
import type { NwpPanelData } from '@/app/weather-analysis/components/NwpAnalysisPanel'
import { WeatherDecisionExperimentFeature } from '@/app/focus-weather/components/WeatherDecisionExperimentFeature'
import { REPORT_WINDOW_BY_ICAO } from '@/services/market-data/report-window-config'
import type { WeatherMarketLine } from '@/services/weather-analysis/weather-market-decision-types'

type MetarRow = {
  observed_at_utc: string
  observed_at_local: string
  temp_c: number | null
  dewpoint_c: number | null
  spread_c: number | null
  raw_text: string
}

type MetarResponse = {
  success: boolean
  rows?: MetarRow[]
  error?: string
  detail?: string
}

type TafRow = {
  issue_at_utc: string
  issue_at_local: string
  valid_from_local: string | null
  valid_to_local: string | null
  raw_text: string
}

type TafResponse = {
  success: boolean
  rows?: TafRow[]
  error?: string
  detail?: string
}

type NwpResponse = {
  success: boolean
  data?: NwpPanelData
  error?: string
  detail?: string
}

type TomorrowHourlyRow = {
  time: string
  localTime: string
  temperature: number | null
  apparent: number | null
}

type TomorrowForecastData = {
  cityId: number
  date: string
  todayHighTempC: number | null
  peakTimeLocal: string | null
  hourlyRows: TomorrowHourlyRow[]
  peakHours: TomorrowHourlyRow[]
}

type TomorrowHourlyVersion = {
  outlookId: number
  tomorrowRunId: number
  metarObservedAtUtc: string
  metarObservedAtLocal: string
  metarTempC: number | null
  requestedAtLocal: string
  apiKeySlot: string | null
  todayHighTempC: number | null
  peakTimeLocal: string | null
  points: TomorrowHourlyRow[]
}

type TomorrowHourlyVersionsResponse = {
  success: boolean
  hourlyVersions?: TomorrowHourlyVersion[]
  error?: string
  detail?: string
}

type MetarSummaryResult = {
  summary: string
  details?: string[]
  temperature_trend?: string
  wind_visibility?: string
  weather_clouds?: string
  operational_notes?: string
  analyzedAt: string
  modelName: string
  rowCount: number
  windowStart: string | null
  windowEnd: string | null
}

type MetarSummaryResponse = {
  success: boolean
  data?: MetarSummaryResult
  error?: string
  detail?: string
}

type ChartSeries = {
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

const CHART_HEIGHT = 330
const CHART_START_HOUR = 5
const CHART_END_HOUR = 19

function formatTemp(value: number | null | undefined, digits = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(digits)}°C`
}

function formatDeltaTemp(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}°C`
}

function formatModelTime(value: string | null | undefined) {
  if (!value) return '--'
  const match = value.match(/T(\d{2}):(\d{2})/)
  return match ? `${match[1]}:${match[2]}` : value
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
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00'
  const hour = get('hour') === '24' ? '00' : get('hour')
  return {
    key: `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`,
    label: `${hour}:${get('minute')}`,
  }
}

function normalizeLocalTimeKey(value: string) {
  const match = value.replace(' ', 'T').match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/)
  if (!match) return null
  return {
    key: `${match[1]}T${match[2]}:${match[3]}`,
    label: `${match[2]}:${match[3]}`,
  }
}

function getChartWidth(pointCount: number) {
  return 920
}

function isChartHour(hour: number) {
  return Number.isFinite(hour) && hour >= CHART_START_HOUR && hour <= CHART_END_HOUR
}

function getDaytimePoints(hourly: Array<{ time: string; temperature_2m: number | null }>, localDate: string | undefined) {
  const sameDay = localDate ? hourly.filter((point) => point.time.startsWith(localDate)) : hourly
  const daytime = sameDay.filter((point) => {
    const hour = Number(point.time.slice(11, 13))
    return isChartHour(hour)
  })
  return daytime
}

function getPeak(hourly: Array<{ time: string; temperature_2m: number | null }>, localDate: string | undefined) {
  return getDaytimePoints(hourly, localDate).reduce<{ temp: number | null; time: string | null }>(
    (best, point) => {
      if (typeof point.temperature_2m !== 'number' || !Number.isFinite(point.temperature_2m)) return best
      if (best.temp === null || point.temperature_2m > best.temp) {
        return { temp: point.temperature_2m, time: point.time }
      }
      return best
    },
    { temp: null, time: null },
  )
}

function getSecondsFromTimeLabel(value: string | null | undefined) {
  if (!value) return null
  const match = value.match(/(?:T|\s|^)(\d{1,2}):(\d{2})(?::(\d{2}))?/)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  const second = Number(match[3] ?? 0)
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || !Number.isInteger(second)) return null
  return hour * 3600 + minute * 60 + second
}

function formatPeakCountdown(peakTime: string | null | undefined, currentLocalTime: string | null) {
  const peakSeconds = getSecondsFromTimeLabel(peakTime)
  const currentSeconds = getSecondsFromTimeLabel(currentLocalTime)
  if (peakSeconds === null || currentSeconds === null) {
    return { label: '--', expired: false }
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

function getCurrentLocalTime(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date())
}

function formatReportWindowMinutes(airportCode: string | null | undefined) {
  const normalizedCode = airportCode?.toUpperCase()
  const rule = normalizedCode ? REPORT_WINDOW_BY_ICAO[normalizedCode] : undefined
  if (!rule) return '--'
  return rule.reportMinutes.map((minute) => `HH:${String(minute).padStart(2, '0')}`).join('/')
}

function getFormattedDateForPolymarket(date = new Date()) {
  const months = [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ]
  return `${months[date.getMonth()]}-${date.getDate()}-${date.getFullYear()}`
}

function buildPolymarketEventHref(city: City) {
  const citySlug = city.nameEn.toLowerCase().replace(/\s+/g, '-')
  const dateSlug = getFormattedDateForPolymarket()
  return `https://polymarket.com/event/highest-temperature-in-${citySlug}-on-${dateSlug}`
}

function getMetarAnalysisRows(rows: MetarRow[]) {
  return [...rows]
    .filter((row) => {
      const match = row.observed_at_local.replace(' ', 'T').match(/T(\d{2}):/)
      const hour = match ? Number(match[1]) : null
      return hour !== null && isChartHour(hour)
    })
    .sort((left, right) => left.observed_at_utc.localeCompare(right.observed_at_utc))
}

function formatMetarWindow(value: string | null) {
  if (!value) return '--'
  const match = value.replace(' ', 'T').match(/T(\d{2}):(\d{2})/)
  return match ? `${match[1]}:${match[2]}` : value
}

function getMetarSummaryDetails(summary: MetarSummaryResult) {
  if (summary.details?.length) return summary.details
  return [summary.temperature_trend, summary.wind_visibility, summary.weather_clouds, summary.operational_notes].filter(
    (item): item is string => typeof item === 'string' && item.trim().length > 0,
  )
}

function MovableDialog({
  title,
  subtitle,
  children,
  onClose,
  initialX = 180,
  initialY = 120,
  widthClass = 'w-[760px]',
}: {
  title: string
  subtitle?: string
  children: ReactNode
  onClose: () => void
  initialX?: number
  initialY?: number
  widthClass?: string
}) {
  const [position, setPosition] = useState({ x: initialX, y: initialY })
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null)

  function startDrag(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: position.x,
      originY: position.y,
    }
    const onMove = (moveEvent: MouseEvent) => {
      const drag = dragRef.current
      if (!drag) return
      setPosition({
        x: Math.max(8, drag.originX + moveEvent.clientX - drag.startX),
        y: Math.max(8, drag.originY + moveEvent.clientY - drag.startY),
      })
    }
    const onUp = () => {
      dragRef.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div
      className={`fixed z-[110] max-h-[78vh] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl ${widthClass}`}
      style={{ left: position.x, top: position.y }}
    >
      <div onMouseDown={startDrag} className="flex cursor-move items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-bold text-slate-950">{title}</div>
          {subtitle ? <div className="mt-0.5 truncate text-xs font-semibold text-slate-500">{subtitle}</div> : null}
        </div>
        <button
          type="button"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={onClose}
          className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          title="关闭"
        >
          <X size={15} />
        </button>
      </div>
      <div className="max-h-[calc(78vh-56px)] overflow-auto p-4">{children}</div>
    </div>
  )
}

function pickCurrentCurveTemp(
  hourly: Array<{ time: string; temperature_2m: number | null }>,
  localDate: string | undefined,
  currentLocalTime: string | null,
) {
  const currentHour = currentLocalTime ? Number(currentLocalTime.slice(0, 2)) : null
  if (currentHour === null || !Number.isFinite(currentHour)) return null
  const sameDay = localDate ? hourly.filter((point) => point.time.startsWith(localDate)) : hourly
  const candidates = sameDay
    .map((point) => ({
      hour: Number(point.time.slice(11, 13)),
      temp: point.temperature_2m,
    }))
    .filter((point): point is { hour: number; temp: number } => Number.isFinite(point.hour) && typeof point.temp === 'number')
  return candidates.find((point) => point.hour === currentHour)?.temp ?? candidates.find((point) => point.hour < currentHour)?.temp ?? null
}

function buildSeries(
  metarRows: MetarRow[],
  nwpData: NwpPanelData | null,
  city: City,
  tomorrowData: TomorrowForecastData | null,
): ChartSeries[] {
  const nwpStyles: Record<string, Pick<ChartSeries, 'color' | 'strokeWidth' | 'strokeDasharray'>> = {
    ecmwf_ifs: { color: '#0f766e', strokeWidth: 2.75 },
    dwd_icon: { color: '#7c3aed', strokeWidth: 2.75 },
    gfs_global: { color: '#2563eb', strokeWidth: 2.75 },
  }
  const localDate = nwpData?.localDate
  return [
    {
      key: 'metar',
      label: 'METAR',
      color: '#f97316',
      strokeWidth: 3,
      points: [...metarRows]
        .reverse()
        .map((row) => {
          const local = formatLocalPartsInTimeZone(row.observed_at_utc, city.timezone)
          return {
            timeKey: local?.key ?? null,
            label: local?.label ?? '--',
            value: row.temp_c,
          }
        })
        .filter((point) => {
          if (!point.timeKey) return false
          const hour = Number(point.timeKey.slice(11, 13))
          return isChartHour(hour)
        }),
    },
    ...(tomorrowData ? [{
      key: 'tomorrow',
      label: 'Tomorrow Hourly',
      color: '#ca8a04',
      strokeWidth: 2.5,
      points: tomorrowData.hourlyRows
        .map((point) => {
          const local = formatLocalPartsInTimeZone(point.time, city.timezone)
          return {
            timeKey: local?.key ?? null,
            label: local?.label ?? point.localTime,
            value: point.temperature,
          }
        })
        .filter((point) => {
          if (!point.timeKey) return false
          return isChartHour(Number(point.timeKey.slice(11, 13)))
        }),
    }] : []),
    ...(nwpData?.models ?? [])
      .filter((model) => model.modelKey === 'ecmwf_ifs' || model.modelKey === 'dwd_icon' || model.modelKey === 'gfs_global')
      .map((model) => {
        const style = nwpStyles[model.modelKey] ?? { color: '#64748b', strokeWidth: 2 }
        return {
          key: model.modelKey,
          label: model.modelKey === 'ecmwf_ifs' ? 'ECMWF' : model.modelKey === 'dwd_icon' ? 'DWD' : 'GFS',
          ...style,
          points: getDaytimePoints(model.hourly, localDate).map((point) => {
            const local = normalizeLocalTimeKey(point.time)
            return {
              timeKey: local?.key ?? null,
              label: local?.label ?? '--',
              value: point.temperature_2m,
            }
          }),
        }
      }),
  ]
}

function getMinutesFromTimeKey(timeKey: string) {
  const match = timeKey.match(/T(\d{2}):(\d{2})/)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null
  return hour * 60 + minute
}

function buildChart(seriesInputs: ChartSeries[], width: number, height: number) {
  const series = seriesInputs.map((input) => ({
    ...input,
    points: input.points.filter(
      (point): point is { timeKey: string; label: string; value: number } =>
        Boolean(point.timeKey) && typeof point.value === 'number' && Number.isFinite(point.value),
    ),
  }))
  const visibleSeries = series.filter((item) => item.points.length)
  const allValues = visibleSeries.flatMap((item) => item.points.map((point) => point.value))
  const orderedTimes = Array.from({ length: CHART_END_HOUR - CHART_START_HOUR + 1 }, (_, index) => {
    const hour = CHART_START_HOUR + index
    return `${String(hour).padStart(2, '0')}:00`
  })
  if (!allValues.length || !orderedTimes.length) {
    return {
      series: [],
      xPositions: [] as Array<{ x: number; label: string }>,
      yTicks: [] as Array<{ value: number; y: number }>,
      plotTop: 28,
      plotBottom: height - 36,
      plotLeft: 48,
      plotRight: width - 18,
    }
  }

  const min = Math.min(...allValues)
  const max = Math.max(...allValues)
  const minValue = Math.floor((min - 0.4) * 2) / 2
  const maxValue = Math.ceil((max + 0.4) * 2) / 2
  const range = Math.max(maxValue - minValue, 1)
  const padding = { left: 48, right: 18, top: 28, bottom: 36 }
  const innerWidth = width - padding.left - padding.right
  const innerHeight = height - padding.top - padding.bottom
  const yTicks = Array.from({ length: 5 }, (_, index) => minValue + (range / 4) * index)
  const startMinutes = CHART_START_HOUR * 60
  const endMinutes = CHART_END_HOUR * 60
  const minuteRange = endMinutes - startMinutes
  const xForTimeKey = (timeKey: string) => {
    const minutes = getMinutesFromTimeKey(timeKey)
    if (minutes === null) return null
    const clamped = Math.min(Math.max(minutes, startMinutes), endMinutes)
    return padding.left + ((clamped - startMinutes) / minuteRange) * innerWidth
  }
  const xPositions = orderedTimes.map((label) => ({
    x: padding.left + (((Number(label.slice(0, 2)) * 60) - startMinutes) / minuteRange) * innerWidth,
    label,
  }))
  const yFor = (value: number) => padding.top + innerHeight - ((value - minValue) / range) * innerHeight

  return {
    series: visibleSeries.map((item) => {
      const peakValue = Math.max(...item.points.map((point) => point.value))
      const positions = item.points
        .map((point) => {
          const x = xForTimeKey(point.timeKey)
          if (x === null) return null
          const y = yFor(point.value)
          return { x, y, value: point.value, label: point.label, timeKey: point.timeKey, isPeak: point.value === peakValue }
        })
        .filter((position): position is { x: number; y: number; value: number; label: string; timeKey: string; isPeak: boolean } => Boolean(position))
      return {
        ...item,
        path: positions
          .map((position, index) => `${index === 0 ? 'M' : 'L'} ${position.x.toFixed(2)} ${position.y.toFixed(2)}`)
          .join(' '),
        positions,
      }
    }),
    xPositions,
    yTicks: yTicks.map((value) => ({
      value,
      y: yFor(value),
    })),
    plotTop: padding.top,
    plotBottom: padding.top + innerHeight,
    plotLeft: padding.left,
    plotRight: padding.left + innerWidth,
  }
}

function shouldShowChartValueLabel(
  item: ReturnType<typeof buildChart>['series'][number],
  position: ReturnType<typeof buildChart>['series'][number]['positions'][number],
  index: number,
) {
  const digits = item.key === 'metar' ? 0 : 1
  const previous = item.positions[index - 1]
  if (previous && previous.value.toFixed(digits) === position.value.toFixed(digits)) return false
  return item.key === 'metar' || position.isPeak || index === 0 || index === item.positions.length - 1
}

export function WeatherEvidenceDialog({
  city,
  marketLines = [],
  onClose,
  decisionExperimentLayout = 'desktop',
}: {
  city: City | null
  marketLines?: WeatherMarketLine[]
  onClose: () => void
  decisionExperimentLayout?: 'desktop' | 'mobile'
}) {
  const [metarRows, setMetarRows] = useState<MetarRow[]>([])
  const [tafRows, setTafRows] = useState<TafRow[]>([])
  const [tafError, setTafError] = useState<string | null>(null)
  const [nwpData, setNwpData] = useState<NwpPanelData | null>(null)
  const [tomorrowHourlyVersions, setTomorrowHourlyVersions] = useState<TomorrowHourlyVersion[]>([])
  const [selectedTomorrowHourlyOutlookId, setSelectedTomorrowHourlyOutlookId] = useState<number | null>(null)
  const [tomorrowHourlyLoading, setTomorrowHourlyLoading] = useState(false)
  const [tomorrowHourlyError, setTomorrowHourlyError] = useState<string | null>(null)
  const [metarRowsOpen, setMetarRowsOpen] = useState(false)
  const [metarSummary, setMetarSummary] = useState<MetarSummaryResult | null>(null)
  const [metarSummaryLoading, setMetarSummaryLoading] = useState(false)
  const [metarSummaryError, setMetarSummaryError] = useState<string | null>(null)
  const [metarSummaryOpen, setMetarSummaryOpen] = useState(false)
  const [hiddenSeriesKeys, setHiddenSeriesKeys] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function loadEvidence(force = false) {
    if (!city || (loading && !force)) return
    try {
      setLoading(true)
      setError(null)
      setTafError(null)
      const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: city.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date())
      const [metarResponse, nwpResponse, tafResponse] = await Promise.all([
        fetch(`/api/weather-analysis/metar?cityId=${city.id}`, { cache: 'no-store' }),
        fetch(`/api/weather-analysis/nwp?cityId=${city.id}&date=${date}`, { cache: 'no-store' }),
        fetch(`/api/weather-analysis/taf?cityId=${city.id}`, { cache: 'no-store' }),
      ])
      const metarPayload = (await metarResponse.json()) as MetarResponse
      const nwpPayload = (await nwpResponse.json()) as NwpResponse
      const tafPayload = (await tafResponse.json()) as TafResponse
      if (!metarResponse.ok || !metarPayload.success || !metarPayload.rows) {
        throw new Error(metarPayload.detail || metarPayload.error || '无法获取 METAR')
      }
      if (!nwpResponse.ok || !nwpPayload.success || !nwpPayload.data) {
        throw new Error(nwpPayload.detail || nwpPayload.error || '无法获取 ECMWF / DWD')
      }
      setMetarRows(metarPayload.rows)
      if (tafResponse.ok && tafPayload.success) {
        setTafRows(tafPayload.rows ?? [])
      } else {
        setTafRows([])
        setTafError(tafPayload.detail || tafPayload.error || '无法获取机场 TAF 报文')
      }
      setNwpData(nwpPayload.data)
      setMetarSummary(null)
      setMetarSummaryError(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载失败')
    } finally {
      setLoading(false)
    }
  }

  async function loadTomorrowHourlyVersions() {
    if (!city || tomorrowHourlyLoading) return
    try {
      setTomorrowHourlyLoading(true)
      setTomorrowHourlyError(null)
      const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: city.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date())
      const params = new URLSearchParams({ cityId: String(city.id), date, limit: '100' })
      const response = await fetch(`/api/focus-weather/tomorrow-outlook?${params.toString()}`, { cache: 'no-store' })
      const payload = (await response.json()) as TomorrowHourlyVersionsResponse
      if (!response.ok || !payload.success) {
        throw new Error(payload.detail || payload.error || '无法获取 Tomorrow.io Hourly 历史')
      }
      const versions = payload.hourlyVersions ?? []
      setTomorrowHourlyVersions(versions)
      setSelectedTomorrowHourlyOutlookId((current) => (
        current != null && versions.some((version) => version.outlookId === current)
          ? current
          : versions[0]?.outlookId ?? null
      ))
    } catch (historyError) {
      setTomorrowHourlyError(historyError instanceof Error ? historyError.message : '无法获取 Tomorrow.io Hourly 历史')
    } finally {
      setTomorrowHourlyLoading(false)
    }
  }

  useEffect(() => {
    if (!city) return
    setMetarRows([])
    setNwpData(null)
    setTomorrowHourlyVersions([])
    setSelectedTomorrowHourlyOutlookId(null)
    setTomorrowHourlyError(null)
    setMetarRowsOpen(false)
    setMetarSummary(null)
    setMetarSummaryError(null)
    setMetarSummaryOpen(false)
    setHiddenSeriesKeys([])
    void loadEvidence(true)
    void loadTomorrowHourlyVersions()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city?.id])

  const currentLocalTime = city ? getCurrentLocalTime(city.timezone) : null
  const selectedTomorrowHourlyVersion = useMemo(
    () => tomorrowHourlyVersions.find((version) => version.outlookId === selectedTomorrowHourlyOutlookId) ?? tomorrowHourlyVersions[0] ?? null,
    [selectedTomorrowHourlyOutlookId, tomorrowHourlyVersions],
  )
  const tomorrowData = useMemo<TomorrowForecastData | null>(() => {
    if (!selectedTomorrowHourlyVersion) return null
    const peakHours = [...selectedTomorrowHourlyVersion.points]
      .filter((point) => typeof point.temperature === 'number' && Number.isFinite(point.temperature))
      .sort((left, right) => (right.temperature ?? -Infinity) - (left.temperature ?? -Infinity))
      .slice(0, 3)
    return {
      cityId: city?.id ?? 0,
      date: nwpData?.localDate ?? '',
      todayHighTempC: selectedTomorrowHourlyVersion.todayHighTempC,
      peakTimeLocal: selectedTomorrowHourlyVersion.peakTimeLocal,
      hourlyRows: selectedTomorrowHourlyVersion.points,
      peakHours,
    }
  }, [city?.id, nwpData?.localDate, selectedTomorrowHourlyVersion])
  const summaries = useMemo(() => {
    if (!nwpData || !city) return []
    return nwpData.models
      .filter((model) => model.modelKey === 'ecmwf_ifs' || model.modelKey === 'dwd_icon' || model.modelKey === 'gfs_global')
      .map((model) => {
        const peak = getPeak(model.hourly, nwpData.localDate)
        const currentTemp = pickCurrentCurveTemp(model.hourly, nwpData.localDate, currentLocalTime)
        return {
          key: model.modelKey,
          label: model.modelKey === 'ecmwf_ifs' ? 'ECMWF' : model.modelKey === 'dwd_icon' ? 'DWD' : 'GFS',
          color: model.modelKey === 'ecmwf_ifs' ? '#0f766e' : model.modelKey === 'dwd_icon' ? '#7c3aed' : '#2563eb',
          temp: peak.temp,
          time: peak.time,
          delta:
            typeof peak.temp === 'number' && typeof currentTemp === 'number'
              ? peak.temp - currentTemp
              : model.intradayPeak.current_to_peak_delta_c,
          countdown: formatPeakCountdown(peak.time, currentLocalTime),
        }
      })
  }, [city, currentLocalTime, nwpData])

  const series = city ? buildSeries(metarRows, nwpData, city, tomorrowData) : []
  const availableSeries = series.filter((item) => item.points.some((point) => typeof point.value === 'number' && Number.isFinite(point.value)))
  const visibleSeries = availableSeries.filter((item) => !hiddenSeriesKeys.includes(item.key))
  const pointCount = new Set(visibleSeries.flatMap((item) => item.points.map((point) => point.timeKey).filter(Boolean))).size
  const chartWidth = getChartWidth(pointCount)
  const chart = buildChart(visibleSeries, chartWidth, CHART_HEIGHT)
  const metarAnalysisRows = useMemo(() => getMetarAnalysisRows(metarRows), [metarRows])
  const toggleSeries = (key: string) => {
    setHiddenSeriesKeys((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]))
  }

  async function runMetarSummary() {
    if (!city || metarSummaryLoading || !metarAnalysisRows.length) return
    setMetarSummaryOpen(true)
    try {
      setMetarSummaryLoading(true)
      setMetarSummaryError(null)
      const response = await fetch('/api/weather-analysis/metar-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityName: city.nameCn || city.nameEn,
          airportCode: city.airportCode,
          localDate: nwpData?.localDate,
          timezone: city.timezone,
          rows: metarAnalysisRows,
        }),
      })
      const payload = (await response.json()) as MetarSummaryResponse
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(payload.detail || payload.error || 'AI 解读失败')
      }
      setMetarSummary(payload.data)
    } catch (summaryError) {
      setMetarSummaryError(summaryError instanceof Error ? summaryError.message : 'AI 解读失败')
    } finally {
      setMetarSummaryLoading(false)
    }
  }

  if (!city) return null
  const polymarketHref = buildPolymarketEventHref(city)

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/40 px-4 py-6 backdrop-blur-sm">
      <div className="max-h-[92vh] w-full max-w-6xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
              <div className="truncate text-base font-bold text-slate-950">机场实况与模型温度曲线</div>
              <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-500">
                <span>{city.nameEn}</span>
                <span>·</span>
                <a
                  href={polymarketHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-slate-600 hover:text-rose-600 hover:underline"
                  title="打开 Polymarket"
                >
                  {city.airportCode || '--'}
                  <ExternalLink size={12} />
                </a>
                <span>·</span>
                <span>{nwpData?.localDate || '--'}</span>
                <span>·</span>
                <span title="机场当地时间">{currentLocalTime?.slice(0, 5) || '--:--'}</span>
                <span className="text-slate-400" title="城市报时">{formatReportWindowMinutes(city.airportCode)}</span>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void runMetarSummary()}
              disabled={metarSummaryLoading || !metarAnalysisRows.length}
              className="inline-flex h-8 items-center gap-1.5 rounded border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
              title="用 DeepSeek 解读 05:00 至最新 METAR"
            >
              <Brain size={15} className={metarSummaryLoading ? 'animate-pulse text-rose-600' : ''} />
              {metarSummaryLoading ? '解读中' : 'AI 解读'}
            </button>
            <WeatherDecisionExperimentFeature city={city} metarRows={metarRows} tafRows={tafRows} nwpData={nwpData} marketLines={marketLines} polymarketHref={polymarketHref} layout={decisionExperimentLayout} />
            <button
              type="button"
              onClick={() => setMetarRowsOpen(true)}
              className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              title="查看当天 METAR 原报文"
            >
              <FileText size={16} />
            </button>
            <button
              type="button"
              onClick={() => void loadEvidence(true)}
              className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              title="刷新"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              title="关闭"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {metarRowsOpen ? (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/35 px-4 py-6 backdrop-blur-sm">
            <div className="max-h-[88vh] w-full max-w-5xl overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-500">
                    <FileText size={15} />
                    当天 METAR 原报文
                  </div>
                  <div className="mt-1 text-lg font-semibold text-slate-950">
                    {city.nameEn} · {city.airportCode || '--'} · {nwpData?.localDate || '--'}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">METAR {metarRows.length} 条 · 当前有效 TAF {tafRows.length} 条</div>
                </div>
                <button
                  type="button"
                  onClick={() => setMetarRowsOpen(false)}
                  className="rounded-md border border-slate-200 p-2 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                  title="关闭"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="max-h-[calc(88vh-92px)] overflow-auto p-4">
                <section className="mb-5 overflow-hidden rounded-lg border border-slate-200">
                  <div className="border-b border-slate-200 bg-slate-50 px-3 py-2.5">
                    <div className="text-sm font-semibold text-slate-800">当天有效 TAF 原报文</div>
                    <div className="mt-0.5 text-xs text-slate-500">TAF 为机场终端预报；展示当前有效版本及其签发、有效时段。</div>
                  </div>
                  {tafRows.length ? (
                    <table className="w-full border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-500">
                          <th className="px-3 py-2">签发时间</th>
                          <th className="px-3 py-2">有效时段</th>
                          <th className="px-3 py-2">原报文</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tafRows.map((row) => (
                          <tr key={`${row.issue_at_utc}-${row.raw_text}`} className="border-b border-slate-100 text-slate-700 last:border-0">
                            <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-slate-600">{row.issue_at_local}</td>
                            <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-slate-600">
                              {row.valid_from_local && row.valid_to_local ? `${row.valid_from_local} - ${row.valid_to_local}` : '--'}
                            </td>
                            <td className="px-3 py-2 font-mono text-xs leading-5 text-slate-700">{row.raw_text}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className={`px-3 py-6 text-center text-sm ${tafError ? 'text-rose-600' : 'text-slate-500'}`}>
                      {tafError || '当前没有可用的机场 TAF 报文。'}
                    </div>
                  )}
                </section>
                {metarRows.length ? (
                  <table className="w-full border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-500">
                        <th className="px-3 py-2">观测时间</th>
                        <th className="px-3 py-2 text-right">温度</th>
                        <th className="px-3 py-2 text-right">露点</th>
                        <th className="px-3 py-2 text-right">温差</th>
                        <th className="px-3 py-2">原报文</th>
                      </tr>
                    </thead>
                    <tbody>
                      {metarRows.map((row) => (
                        <tr key={`${row.observed_at_utc}-${row.raw_text}`} className="border-b border-slate-100 text-slate-700 last:border-0">
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-slate-600">
                            {row.observed_at_local || row.observed_at_utc || '-'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-rose-600">
                            {formatTemp(row.temp_c, 0)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right">{formatTemp(row.dewpoint_c, 0)}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-right">{formatTemp(row.spread_c, 0)}</td>
                          <td className="px-3 py-2 font-mono text-xs leading-5 text-slate-700">{row.raw_text || '--'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="py-12 text-center text-sm text-slate-500">当天暂无 METAR 原报文。</div>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {metarSummaryOpen ? (
          <MovableDialog
            title="METAR AI 研判"
            subtitle={`${formatMetarWindow(metarAnalysisRows[0]?.observed_at_local ?? null)}-${formatMetarWindow(metarAnalysisRows[metarAnalysisRows.length - 1]?.observed_at_local ?? null)} · ${metarAnalysisRows.length} 条`}
            onClose={() => setMetarSummaryOpen(false)}
            initialX={180}
            initialY={120}
          >
            {metarSummaryError ? (
              <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{metarSummaryError}</div>
            ) : metarSummary ? (
              <div className="space-y-2 text-sm text-slate-700">
                <div className="rounded bg-slate-50 px-3 py-2 font-semibold leading-6 text-slate-950">{metarSummary.summary}</div>
                <div className="space-y-1.5">
                  {getMetarSummaryDetails(metarSummary).map((detail, index) => (
                    <div key={`${detail}-${index}`} className="flex gap-2 rounded border border-slate-100 px-3 py-2">
                      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400" />
                      <span className="leading-5">{detail}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-sm text-slate-500">
                点击顶部“AI 解读”，用当天 05:00 至最新 METAR 报文生成天气状况研判。
              </div>
            )}
          </MovableDialog>
        ) : null}

        <div className="max-h-[calc(92vh-57px)] overflow-auto px-4 py-3">
          {error ? (
            <div className="mb-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>
          ) : null}

          {loading && !nwpData ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
              正在加载机场实况、ECMWF 与 DWD...
            </div>
          ) : null}

          {!loading && !error && !availableSeries.length ? (
            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
              暂无可绘制的实况或模型温度曲线。
            </div>
          ) : null}

          {availableSeries.length ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="mb-2 flex flex-wrap gap-3 text-xs text-slate-600">
                {availableSeries.map((item) => {
                  const hidden = hiddenSeriesKeys.includes(item.key)
                  return (
                  <span
                    key={item.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleSeries(item.key)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        toggleSeries(item.key)
                      }
                    }}
                    className={`inline-flex cursor-pointer select-none items-center gap-1.5 transition ${
                      hidden ? 'text-slate-300 line-through opacity-70' : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title={hidden ? `显示 ${item.label}` : `隐藏 ${item.label}`}
                  >
                    <span
                      className={`h-2.5 w-2.5 rounded-full border transition ${hidden ? 'bg-transparent' : ''}`}
                      style={{
                        backgroundColor: hidden ? 'transparent' : item.color,
                        borderColor: hidden ? item.color : item.color,
                        opacity: hidden ? 0.45 : 1,
                      }}
                    />
                    {item.label}
                  </span>
                  )
                })}
              </div>
              {chart.series.length ? (
                <div className="overflow-x-auto pb-2">
                  <div style={{ width: `${chartWidth}px` }}>
                    <svg viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`} className="h-[330px] w-full">
                      {chart.yTicks.map((tick) => (
                        <g key={`y-${tick.value}`}>
                          <line
                            x1={chart.plotLeft}
                            y1={tick.y}
                            x2={chart.plotRight}
                            y2={tick.y}
                            stroke="rgba(148,163,184,0.20)"
                            strokeDasharray="4 6"
                          />
                          <text
                            x={chart.plotLeft - 8}
                            y={tick.y + 4}
                            textAnchor="end"
                            className="fill-slate-400 text-[10px]"
                          >
                            {tick.value.toFixed(1)}°C
                          </text>
                        </g>
                      ))}
                      {chart.xPositions.map((position) => (
                        <line
                          key={`${position.label}-${position.x}`}
                          x1={position.x}
                          y1={chart.plotTop}
                          x2={position.x}
                          y2={chart.plotBottom}
                          stroke="rgba(148,163,184,0.18)"
                          strokeDasharray="4 6"
                        />
                      ))}
                      <line x1={chart.plotLeft} y1={chart.plotTop} x2={chart.plotLeft} y2={chart.plotBottom} stroke="rgba(100,116,139,0.34)" />
                      <line x1={chart.plotLeft} y1={chart.plotBottom} x2={chart.plotRight} y2={chart.plotBottom} stroke="rgba(100,116,139,0.28)" />
                      {chart.series.map((item) => (
                        <path
                          key={item.key}
                          d={item.path}
                          fill="none"
                          stroke={item.color}
                          strokeWidth={item.strokeWidth ?? 2.5}
                          strokeDasharray={item.strokeDasharray}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      ))}
                      {chart.series.map((item, seriesIndex) =>
                        item.positions.map((position, index) => (
                          <g key={`${item.key}-${position.label}-${index}`}>
                            <circle cx={position.x} cy={position.y} r={item.key === 'metar' ? 4.5 : 3.25} fill={item.color} />
                            {shouldShowChartValueLabel(item, position, index) ? (
                              <text
                                x={position.x}
                                y={Math.min(Math.max(position.y + (seriesIndex % 2 === 0 ? -12 : 18), 18), CHART_HEIGHT - 18)}
                                textAnchor="middle"
                                className="fill-slate-700 text-[10px] font-semibold"
                              >
                                {formatTemp(position.value, item.key === 'metar' ? 0 : 1)}
                              </text>
                            ) : null}
                          </g>
                        )),
                      )}
                      {chart.xPositions.map((position) => (
                        <text
                          key={`label-${position.label}-${position.x}`}
                          x={position.x}
                          y={CHART_HEIGHT - 8}
                          textAnchor="middle"
                          className="fill-slate-400 text-[10px]"
                        >
                          {position.label}
                        </text>
                      ))}
                    </svg>
                  </div>
                </div>
              ) : (
                <div className="rounded border border-dashed border-slate-200 bg-white/70 px-4 py-10 text-center text-sm text-slate-500">
                  已隐藏全部曲线。
                </div>
              )}
            </div>
          ) : null}

          <div className="mt-3 rounded-xl border border-sky-100 bg-sky-50/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <CloudSun size={15} className="text-sky-600" />
                  Tomorrow.io Hourly
                </div>
                <div className="mt-0.5 text-xs text-slate-500">每份新 METAR 到来时自动请求 `v4/weather/forecast`；选择历史快照查看当时的 hourly 温度。</div>
              </div>
              <div className="flex items-center gap-1.5">
                {tomorrowHourlyVersions.length ? (
                  <select
                    value={selectedTomorrowHourlyVersion?.outlookId ?? ''}
                    onChange={(event) => setSelectedTomorrowHourlyOutlookId(Number(event.target.value))}
                    className="h-7 max-w-[300px] rounded border border-sky-200 bg-white px-2 text-xs font-semibold text-slate-700 outline-none focus:border-sky-400"
                    title="选择由不同 METAR 触发的 Tomorrow Hourly 历史快照"
                  >
                    {tomorrowHourlyVersions.map((version) => (
                      <option key={version.outlookId} value={version.outlookId}>
                        {`${version.metarObservedAtLocal.slice(11, 16)} METAR ${formatTemp(version.metarTempC)} · 请求 ${version.requestedAtLocal.slice(11, 16)}${version.apiKeySlot ? ` · ${version.apiKeySlot}` : ''}`}
                      </option>
                    ))}
                  </select>
                ) : null}
                <button
                  type="button"
                  onClick={() => void loadTomorrowHourlyVersions()}
                  disabled={tomorrowHourlyLoading}
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-sky-200 bg-white text-sky-700 hover:bg-sky-50 disabled:opacity-50"
                  title="刷新已落表的 Tomorrow Hourly 历史，不请求 Tomorrow.io"
                >
                  <RefreshCw size={13} className={tomorrowHourlyLoading ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>
            {tomorrowHourlyError ? <div className="mt-2 rounded border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs text-rose-700">{tomorrowHourlyError}</div> : null}
            {tomorrowData ? (
              <div className="mt-3 grid gap-2 sm:grid-cols-[150px_150px_180px_minmax(0,1fr)]">
                <div className="rounded border border-white bg-white px-3 py-2">
                  <div className="text-[11px] font-bold text-slate-400">基准 METAR</div>
                  <div className="mt-1 font-mono text-sm font-bold text-slate-950">{selectedTomorrowHourlyVersion?.metarObservedAtLocal.slice(11, 16) || '--'} · {formatTemp(selectedTomorrowHourlyVersion?.metarTempC)}</div>
                </div>
                <div className="rounded border border-white bg-white px-3 py-2">
                  <div className="text-[11px] font-bold text-slate-400">今日高温</div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-950">{formatTemp(tomorrowData.todayHighTempC)}</div>
                </div>
                <div className="rounded border border-white bg-white px-3 py-2">
                  <div className="text-[11px] font-bold text-slate-400">峰值时间</div>
                  <div className="mt-1 font-mono text-lg font-bold text-sky-700">{tomorrowData.peakTimeLocal || '--'}</div>
                </div>
                <div className="rounded border border-white bg-white px-3 py-2">
                  <div className="text-[11px] font-bold text-slate-400">PEAK HOURS</div>
                  <div className="mt-1 grid gap-1">
                    {tomorrowData.peakHours.slice(0, 3).map((point) => (
                      <div key={point.time} className="flex items-center justify-between gap-3 text-xs">
                        <span className="font-mono text-slate-600">{point.localTime || formatModelTime(point.time)}</span>
                        <span className="font-mono font-bold text-slate-900">{formatTemp(point.temperature)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-3 rounded border border-dashed border-sky-200 bg-white/70 px-3 py-3 text-xs text-slate-500">
                {tomorrowHourlyLoading ? '正在加载已落表的 Tomorrow.io Hourly 历史...' : '暂无由下一报走势自动生成的 Tomorrow.io Hourly 版本。'}
              </div>
            )}
          </div>

        </div>
      </div>
    </div>
  )
}
