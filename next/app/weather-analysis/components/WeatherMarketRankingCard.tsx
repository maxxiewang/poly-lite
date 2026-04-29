'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Bell, BellOff, CloudSun, ExternalLink, MapPin, RefreshCw } from 'lucide-react'

import { WeatherCardShell } from '@/app/weatherlist/components/WeatherCardShell'
import type { City } from '@/app/weatherlist/types'
import type { NwpPanelData } from './NwpAnalysisPanel'

type RankedMarket = {
  id: string
  label: string
  question: string
  slug: string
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
  onLoadGeovis?: () => void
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
  geovisLoading?: boolean
  geovisError?: string | null
  geovisData?: {
    cityId: number
    cityName: string
    airportCode: string | null
    timezone: string
    generatedAt: string
    requestTime: string | null
    rangeLabel: string
    coords: {
      lat: number | null
      lon: number | null
    }
    rows: Array<{
      time: string | null
      localTime: string
      wp: string | null
      tem: number | null
      ws: number | null
      ws_desc: string | null
      wd: number | null
      wd_desc: string | null
    }>
  } | null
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
  topMarkets?: RankedMarket[]
}

function formatPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`
}

function formatTemp(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(1)}°C`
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

function formatTomorrowSnapshotLine(label: string, snapshot: TomorrowData['rawMinutelyFirst'] | TomorrowData['rawHourlyFirst']) {
  if (!snapshot) return `${label}: --`
  const temperature = snapshot.values?.temperature
  return `${snapshot.time}\n${typeof temperature === 'number' ? `${temperature.toFixed(2)}°C` : '--'}`
}

function isShanghaiTimeZone(city: City) {
  return city.timezone === 'Asia/Shanghai'
}

function formatTomorrowSnapshotTemperatureCompact(snapshot: TomorrowData['rawMinutelyFirst'] | TomorrowData['rawHourlyFirst']) {
  const temperature = snapshot?.values?.temperature
  if (typeof temperature !== 'number' || !Number.isFinite(temperature)) return '--'
  return `${temperature.toFixed(2)}°C`
}

function getGeovisChart(points: Array<{ localTime: string; tem: number | null }>, width: number, height: number) {
  const valid = points
    .map((point, index) => ({ ...point, index }))
    .filter((point): point is { localTime: string; tem: number; index: number } => typeof point.tem === 'number' && Number.isFinite(point.tem))

  if (!valid.length) {
    return {
      linePath: '',
      areaPath: '',
      positions: [] as Array<{ x: number; y: number; time: string; tem: number; index: number }>,
    }
  }

  const values = valid.map((point) => point.tem)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = Math.max(max - min, 1)
  const innerWidth = width - 28
  const innerHeight = height - 28

  const positions = valid.map((point, order) => {
    const x = 14 + (valid.length === 1 ? innerWidth / 2 : (order / (valid.length - 1)) * innerWidth)
    const y = 14 + innerHeight - ((point.tem - min) / range) * innerHeight
    return {
      x,
      y,
      time: point.localTime,
      tem: point.tem,
      index: point.index,
    }
  })

  const linePath = positions
    .map((position, index) => `${index === 0 ? 'M' : 'L'} ${position.x.toFixed(2)} ${position.y.toFixed(2)}`)
    .join(' ')
  const areaPath = `${linePath} L ${positions[positions.length - 1].x.toFixed(2)} ${(height - 14).toFixed(2)} L ${positions[0].x.toFixed(2)} ${(height - 14).toFixed(2)} Z`

  return { linePath, areaPath, positions }
}

function getGeovisChartWidth(pointCount: number) {
  if (pointCount <= 1) return 500
  return Math.max(500, 24 + (pointCount - 1) * 72)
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
  tomorrowPoints: TomorrowChartPoint[],
  nwpModels: Array<{ modelKey: string; modelLabel: string; hourly: NwpChartPoint[] }>,
  timeZone: string,
) {
  const nwpStyleByKey: Record<string, Pick<TemperatureSeriesInput, 'color' | 'strokeDasharray' | 'strokeWidth'>> = {
    ecmwf_ifs: { color: '#0f766e', strokeWidth: 2.5 },
    dwd_icon: { color: '#7c3aed', strokeWidth: 2.5 },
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
  return seriesKey === 'metar' ? 4.5 : 3.25
}

function getSeriesLabelDigits(seriesKey: string) {
  return seriesKey === 'metar' ? 0 : 1
}

function shouldShowSeriesLabel(seriesKey: string, position: { isPeak: boolean }, index: number, total: number) {
  if (seriesKey === 'metar') return true
  if (!total) return false
  return position.isPeak || index === 0 || index === total - 1
}

const METAR_CHART_HEIGHT = 260

function formatLocalModelTime(value: string | null | undefined) {
  if (!value) return '--'
  const match = value.match(/T(\d{2}):(\d{2})/)
  return match ? `${match[1]}:${match[2]}` : value
}

function getNwpSummaryColor(modelKey: string) {
  if (modelKey === 'ecmwf_ifs') return '#0f766e'
  if (modelKey === 'dwd_icon') return '#7c3aed'
  return '#64748b'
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
  WIHH: 'C',
  VILK: 'C',
  UUWW: 'A',
  LTAC: 'A',
  LTFM: 'B',
  OEJN: 'A',
  LLBG: 'B',
  EFHK: 'A',
  FACT: 'B',
  EPWA: 'A',
  LFPG: 'A',
  LIMC: 'A',
  EDDM: 'A',
  LEMD: 'A',
  EHAM: 'B',
  DNMM: 'C',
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

export function WeatherMarketRankingCard({
  city,
  href,
  expanded,
  onToggle,
  onRefresh,
  onLoadTomorrow,
  onToggleTomorrowTracking,
  onLoadGeovis,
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
  geovisLoading = false,
  geovisError,
  geovisData,
  metarLoading = false,
  metarError,
  metarRows,
  nwpData,
  nwpLoading = false,
  nwpError,
  onRefreshNwp,
  topMarkets,
}: WeatherMarketRankingCardProps) {
  const [metarExpanded, setMetarExpanded] = useState(false)
  const hasMoreMetarRows = (metarRows?.length ?? 0) > 3
  const visibleMetarRows = metarExpanded ? metarRows ?? [] : (metarRows ?? []).slice(0, 3)
  const metarChartRows = [...(metarRows ?? [])].reverse().map((row) => ({
    observed_at_utc: row.observed_at_utc,
    temp_c: row.temp_c,
  }))
  const tomorrowChartRows = (tomorrowData?.hourlyRows ?? []).map((row) => ({
    time: row.time,
    temperature: row.temperature,
  }))
  const nwpChartModels = (nwpData?.models ?? [])
    .filter((model) => model.modelKey === 'ecmwf_ifs' || model.modelKey === 'dwd_icon')
    .map((model) => ({
      modelKey: model.modelKey,
      modelLabel: model.modelLabel,
      hourly: getNwpDaytimePoints(model.hourly, nwpData?.localDate),
    }))
  const nwpPeakSummaries = (nwpData?.models ?? [])
    .filter((model) => model.modelKey === 'ecmwf_ifs' || model.modelKey === 'dwd_icon')
    .map((model) => {
      const peak = getNwpDaytimePeak(model.hourly, nwpData?.localDate)
      return {
        key: model.modelKey,
        label: model.modelLabel,
        color: getNwpSummaryColor(model.modelKey),
        temp: peak.temp,
        time: peak.time,
      }
    })
  const temperatureSeries = buildTemperatureSeries(metarChartRows, tomorrowChartRows, nwpChartModels, city.timezone)
  const blendedPointCount = new Set([
    ...temperatureSeries.flatMap((series) => series.points.map((point) => point.timeKey).filter(Boolean)),
  ]).size
  const metarChartWidth = getMetarChartWidth(blendedPointCount)
  const metarChart = getTemperatureBlendChart(temperatureSeries, metarChartWidth, METAR_CHART_HEIGHT)

  useEffect(() => {
    setMetarExpanded(false)
  }, [city.id, metarRows?.length])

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
          {isShanghaiTimeZone(city) ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onLoadGeovis?.()
              }}
              className="rounded-full border border-slate-200 bg-white/90 p-2 text-slate-500 transition-all hover:border-teal-200 hover:text-teal-600"
              aria-label={`Request GEOVIS data for ${city.nameEn}`}
              title="请求 GEOVIS 全国城市逐小时预报"
            >
              <MapPin className={`h-4 w-4 ${geovisLoading ? 'animate-pulse' : ''}`} />
            </button>
          ) : null}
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
      ) : error ? (
        <div className="rounded-3xl border border-rose-200 bg-rose-50 px-5 py-7 text-sm text-rose-700">
          {error}
        </div>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(220px,1fr)]">
            <div className="grid gap-2.5">
              {(topMarkets ?? []).map((market) => (
                <div
                  key={market.id}
                  className="relative overflow-hidden rounded-[24px] border border-slate-200 bg-[linear-gradient(145deg,#ffffff,#f8fbff)] px-3.5 py-2.5 shadow-[0_8px_20px_rgba(15,23,42,0.04)]"
                >
                  <div className="absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,rgba(13,148,136,0),rgba(13,148,136,0.5),rgba(14,165,233,0))]" />

                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="line-clamp-2 text-base font-semibold tracking-tight text-slate-950">
                        {buildCompactMarketTitle(market)}
                      </div>
                    </div>

                    <a
                      href={market.slug ? `https://polymarket.com/event/${market.slug}` : href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 rounded-2xl border border-slate-200 bg-white/90 p-1.5 text-slate-500 transition-all hover:border-teal-200 hover:text-teal-600"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>

                  <div className="mt-2.5">
                    <div className="font-mono text-[1.65rem] font-semibold leading-none tracking-tight text-slate-950">
                      {formatPercent(market.yesPrice)}
                    </div>

                    <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[linear-gradient(90deg,#14b8a6,#0ea5e9)] transition-all duration-500"
                        style={{ width: probabilityWidth(market.yesPrice) }}
                      />
                    </div>
                  </div>
                </div>
              ))}

              {topMarkets?.length ? null : (
                <div className="rounded-[24px] border border-slate-200 bg-[linear-gradient(145deg,#ffffff,#f8fbff)] px-4 py-4 text-sm text-slate-500">
                  当前没有可展示的活跃盘口。
                </div>
              )}
            </div>

            <div className="relative overflow-hidden rounded-[28px] border border-slate-200 bg-[linear-gradient(180deg,#f8fbff,#f4f7fb)] px-4 py-4 shadow-[0_8px_20px_rgba(15,23,42,0.04)]">
              <div className="absolute right-0 top-0 h-20 w-20 rounded-full bg-sky-100/40 blur-2xl" />
              <div className="relative">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <MapPin className="h-3.5 w-3.5 text-sky-600" />
                  Tomorrow.io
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
                    <div className="rounded-2xl border border-white/70 bg-white/85 px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Tracking</div>
                        <span className={`text-[12px] font-medium ${tomorrowTracked ? 'text-sky-700' : 'text-slate-400'}`}>
                          {tomorrowTracked ? '追踪中' : '未追踪'}
                        </span>
                      </div>
                      {tomorrowTracked ? (
                        <div className="mt-1 grid gap-0.5 text-[12px] text-slate-500">
                          <div>最后 {tomorrowTrackedCity?.last_requested_at_utc || '--'}</div>
                          <div>下次 {tomorrowTrackedCity?.next_requested_at_utc || '--'}</div>
                          {tomorrowTrackedCity?.last_error ? (
                            <div className="text-rose-600">{tomorrowTrackedCity.last_error}</div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    <div className="rounded-2xl border border-white/70 bg-white/85 px-3 py-2.5">
                      <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Today High</div>
                      <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                        {formatTemp(tomorrowData.todayHighTempC)}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-2.5">
                      <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Peak Time</div>
                      <div className="mt-1 text-sm font-medium text-slate-900">
                        峰值时间 {tomorrowData.peakTimeLocal || '--'}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-2">
                      <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">Peak Hours</div>
                      <div className="mt-2 grid gap-1.5">
                        {tomorrowData.peakHours.slice(0, 3).map((entry) => (
                          <div key={entry.time} className="flex items-center justify-between text-[13px] text-slate-600">
                            <span>{entry.localTime}</span>
                            <span className="font-mono text-slate-900">{formatTemp(entry.temperature)}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {tomorrowHistory.length ? (
                      <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/80 px-3 py-2">
                        <div className="text-[11px] uppercase tracking-[0.24em] text-slate-400">History</div>
                        <div className="mt-2 grid gap-1.5">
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
          </div>

          <div className="mt-3 rounded-[24px] border border-slate-200 bg-[linear-gradient(180deg,#fafcff,#f5f8fc)] px-4 py-3 shadow-[0_8px_20px_rgba(15,23,42,0.04)]">
            <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">METAR</div>
                <div className="mt-1 text-sm font-semibold text-slate-900">机场实况与模型温度曲线</div>
              </div>

              <div className="flex flex-wrap items-center gap-2 lg:justify-end">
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
                    <span className="text-slate-400">{formatLocalModelTime(summary.time)}</span>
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

                {hasMoreMetarRows ? (
                  <button
                    type="button"
                    onClick={() => setMetarExpanded((value) => !value)}
                    className="rounded-full border border-slate-200 bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-teal-200 hover:text-teal-700"
                  >
                    {metarExpanded ? '收起' : `展开全部 (${metarRows?.length ?? 0})`}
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

            {metarRows?.length ? (
              <div className="overflow-hidden rounded-2xl border border-white/70 bg-white/90">
                {visibleMetarRows.map((row, index) => (
                  <div
                    key={`${row.observed_at_utc}-${row.raw_text}`}
                    className={`${index === visibleMetarRows.length - 1 ? '' : 'border-b border-slate-100'} px-3 py-2`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[10px] uppercase tracking-[0.18em] text-slate-400">
                        {row.observed_at_local}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2 text-[11px] text-slate-500">
                        <span className="rounded-full bg-slate-50 px-2 py-0.5">Temp {formatMetric(row.temp_c, 0)}°</span>
                      </div>
                    </div>
                    <div className="mt-1 font-mono text-[12px] leading-4 text-slate-800 break-all">
                      {row.raw_text}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {isShanghaiTimeZone(city) ? (
            <div className="mt-3 rounded-[24px] border border-slate-200 bg-[linear-gradient(180deg,#f7fbff,#eef6ff)] px-4 py-3 shadow-[0_8px_20px_rgba(15,23,42,0.04)]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-[0.18em] text-sky-600">GEOVIS China Hourly</div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">
                    当前到 18:00 逐小时预报
                  </div>
                </div>
                <div className="text-right text-[12px] text-slate-500">
                  <div>{geovisData?.rangeLabel || '点击上方 GEOVIS 按钮'}</div>
                  <div className="font-mono">
                    {city.latitude?.toFixed(4) || '--'}, {city.longitude?.toFixed(4) || '--'}
                  </div>
                </div>
              </div>

              {!geovisData && !geovisLoading && !geovisError ? (
                <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white/80 px-3 py-4 text-[13px] text-slate-500">
                  点击上方 `GEOVIS` 按钮后，请求经纬度版逐小时预报，并展示当前到 18:00 的天气、温度和风场。
                </div>
              ) : null}

              {geovisLoading ? (
                <div className="mt-3 rounded-2xl border border-slate-200 bg-white/85 px-3 py-4 text-[13px] text-slate-500">
                  正在请求 GEOVIS 逐小时预报...
                </div>
              ) : null}

              {geovisError ? (
                <div className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-4 text-[13px] text-rose-700">
                  {geovisError}
                </div>
              ) : null}

              {geovisData ? (
                <>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
                    <span className="rounded-full bg-white/85 px-2.5 py-1">范围 {geovisData.rangeLabel}</span>
                    <span className="rounded-full bg-white/85 px-2.5 py-1">更新 {geovisData.requestTime || '--'}</span>
                    <span className="rounded-full bg-white/85 px-2.5 py-1">{geovisData.airportCode || city.airportCode || city.nameEn}</span>
                  </div>

                  {geovisData.rows.length ? (
                    <div className="mt-3">
                      {(() => {
                        const chartWidth = getGeovisChartWidth(geovisData.rows.length)
                        const chartHeight = 180
                        const chart = getGeovisChart(geovisData.rows, chartWidth, chartHeight)
                        const latestRow = geovisData.rows[0] ?? null
                        const peakRow = geovisData.rows.reduce<(typeof geovisData.rows)[number] | null>((best, row) => {
                          if (row.tem === null || row.tem === undefined) return best
                          if (!best || (best.tem ?? -999) < row.tem) return row
                          return best
                        }, null)

                        return (
                          <>
                            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <div className="text-lg font-semibold text-slate-950">GEOVIS 逐小时曲线</div>
                                  <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700">
                                    当前至 18:00
                                  </span>
                                </div>
                                <div className="mt-1 text-sm text-slate-500">经纬度点位温度走势与天气变化</div>
                              </div>

                              <div className="grid grid-cols-3 gap-2">
                                <div className="rounded-2xl bg-white/80 px-3 py-2">
                                  <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Now</div>
                                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                                    {formatTemp(latestRow?.tem)}
                                  </div>
                                </div>
                                <div className="rounded-2xl bg-white/80 px-3 py-2">
                                  <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Max</div>
                                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                                    {formatTemp(peakRow?.tem)}
                                  </div>
                                </div>
                                <div className="rounded-2xl bg-white/80 px-3 py-2">
                                  <div className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Peak</div>
                                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                                    {peakRow?.localTime || '--'}
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="mt-4 rounded-[20px] border border-white/80 bg-white/85 px-3 py-3">
                              <div className="overflow-x-auto pb-2">
                                <div style={{ width: `${chartWidth}px` }}>
                                  <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} className="h-44 w-full">
                                    <defs>
                                      <linearGradient id={`geovis-fill-${city.id}`} x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0%" stopColor="rgba(14,165,233,0.28)" />
                                        <stop offset="100%" stopColor="rgba(14,165,233,0.02)" />
                                      </linearGradient>
                                    </defs>

                                    {chart.areaPath ? <path d={chart.areaPath} fill={`url(#geovis-fill-${city.id})`} /> : null}

                                    {chart.positions.map((position) => (
                                      <line
                                        key={`${city.id}-${position.time}-grid`}
                                        x1={position.x}
                                        y1="16"
                                        x2={position.x}
                                        y2="168"
                                        stroke="rgba(148, 163, 184, 0.14)"
                                        strokeDasharray="4 6"
                                      />
                                    ))}

                                    {chart.linePath ? (
                                      <path
                                        d={chart.linePath}
                                        fill="none"
                                        stroke="#0ea5e9"
                                        strokeWidth="4"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      />
                                    ) : null}

                                    {chart.positions.map((position) => (
                                      <g key={`${city.id}-${position.time}-${position.index}`}>
                                        <circle cx={position.x} cy={position.y} r="5" fill="#0ea5e9" />
                                        <circle cx={position.x} cy={position.y} r="2.5" fill="white" />
                                        <text
                                          x={position.x}
                                          y={Math.max(position.y - 12, 16)}
                                          textAnchor="middle"
                                          fontSize="11"
                                          fill="#0f172a"
                                        >
                                          {formatMetric(position.tem)}
                                        </text>
                                      </g>
                                    ))}
                                  </svg>

                                  <div
                                    className="mt-1 inline-grid gap-y-2 text-[11px] text-slate-500"
                                    style={{
                                      width: `${chartWidth}px`,
                                      gridTemplateColumns: `repeat(${chart.positions.length}, minmax(64px, 1fr))`,
                                    }}
                                  >
                                    {chart.positions.map((position) => (
                                      <div key={`${city.id}-${position.time}-axis`} className="text-center">
                                        {position.time}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="mt-3 grid gap-2">
                              {geovisData.rows.map((row) => (
                                  <div key={`${city.id}-${row.time ?? row.localTime}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                                    <span className="font-mono font-medium text-slate-700">{row.localTime}</span>
                                    <span className="font-medium text-slate-900">{row.wp || '--'}</span>
                                    <span>温度 <span className="font-medium text-slate-700">{formatTemp(row.tem)}</span></span>
                                    <span>风速 <span className="font-medium text-slate-700">{row.ws ?? '--'}{row.ws_desc ? `（${row.ws_desc}）` : ''}</span></span>
                                    <span>风向 <span className="font-medium text-slate-700">{row.wd ?? '--'}{row.wd_desc ? `（${row.wd_desc}）` : ''}</span></span>
                                  </div>
                                ))}
                            </div>
                          </>
                        )
                      })()}
                    </div>
                  ) : (
                    <div className="mt-3 rounded-2xl border border-dashed border-slate-200 bg-white/80 px-3 py-4 text-[13px] text-slate-500">
                      当前本地时间已经超过 18:00，或者今天 18:00 前没有可展示的小时数据。
                    </div>
                  )}
                </>
              ) : null}
            </div>
          ) : null}
        </>
      )}

    </WeatherCardShell>
  )
}
