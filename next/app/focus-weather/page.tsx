'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Database, EyeOff, History, LineChart, Pin, RefreshCw, Thermometer, X } from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'
import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { WeatherEvidenceDialog } from '@/app/weather-market/components/WeatherEvidenceDialog'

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

type MarketRank = {
  id: string
  label: string
  question: string
  slug: string
  yesPrice: number | null
  noPrice: number | null
  volume: number | null
  liquidity: number | null
  acceptingOrders: boolean
  updatedAt: string | null
}

type MarketCard = {
  city: City
  slug: string
  href: string
  success: boolean
  data?: {
    eventTitle: string
    eventUpdatedAt: string | null
    marketCount: number
    topMarkets: MarketRank[]
  }
  error?: string
}

type MarketResponse = {
  success: boolean
  dateSlug: string
  cards?: MarketCard[]
  error?: string
  detail?: string
}

type FocusCityState = {
  city: City
  loading: boolean
  error: string | null
  metarRows: MetarRow[]
  marketCard: MarketCard | null
  updatedAt: string | null
}

type GeovisObservation = {
  id: number
  cityKey: string
  source: string
  tempC: number | null
  rhPct: number | null
  pressureHpa: number | null
  weatherCode: string | null
  weatherText: string | null
  windDesc: string | null
  windSpeedDesc: string | null
  observedAtLocal: string | null
  observedAtMs: number | null
  createdAt: string
  createdAtMs: number | null
}

type QWeatherHourlyForecast = {
  id: number
  cityKey: string
  requestTimeUtc: string
  updateTimeRaw: string | null
  updateTimeUtc: string | null
  fxTimeRaw: string
  fxTimeUtc: string
  fxTimeLocal: string
  fxTimeMs: number | null
  tempC: number | null
  dewpointC: number | null
  rhPct: number | null
  pressureHpa: number | null
  precipMm: number | null
  popPct: number | null
  cloudPct: number | null
  weatherCode: string | null
  weatherText: string | null
  windDirDeg: number | null
  windDir: string | null
  windScale: string | null
  windSpeedKmh: number | null
  windSpeedMps: number | null
  createdAt: string
}

type QWeatherHourlyForecastPayload = {
  requestTimeUtc: string
  updateTimeRaw: string | null
  updateTimeUtc: string | null
  rows: QWeatherHourlyForecast[]
} | null

type QWeatherHourlyForecastBatch = {
  requestTimeUtc: string
  requestTimeMs: number | null
  updateTimeRaw: string | null
  updateTimeUtc: string | null
  rows: QWeatherHourlyForecast[]
}

type QWeatherForecastOverlay = {
  key: string
  label: string
  color: string
  rows: QWeatherHourlyForecast[]
}

type GeovisRange = '2h' | '8h' | 'day'

const FOCUS_CITY_IDS = [4, 5, 6, 7, 8, 48, 10, 49, 2, 39]
const PIN_STORAGE_KEY = 'poly-lite:focus-weather:pinned-city-ids'
const HIDDEN_STORAGE_KEY = 'poly-lite:focus-weather:hidden-city-ids'
const REFRESH_INTERVAL_MS = 60_000

const focusCities = FOCUS_CITY_IDS.map((id) => cities.find((city) => city.id === id)).filter((city): city is City => Boolean(city))

function getFormattedDateForUrl(date = new Date()) {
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

function formatTemp(value: number | null | undefined, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(digits)}°C`
}

function formatPoints(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return String(Math.round(value * 100))
}

function formatTime(value: string | null | undefined) {
  if (!value) return '--'
  const normalized = value.includes('T') ? value : value.replace(' ', 'T')
  const date = new Date(normalized)
  if (!Number.isNaN(date.getTime())) {
    return date.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
  }
  const match = value.match(/(?:T|\s|^)(\d{2}):(\d{2})/)
  return match ? `${match[1]}:${match[2]}` : '--'
}

function formatObservationTime(timestampMs: number | null, fallback: string) {
  if (!timestampMs) return fallback || '-'
  return new Date(timestampMs).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function parseSqliteDateMs(value: string | null) {
  if (!value) return null
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

function formatRelativeTime(now: Date, timestampMs: number | null) {
  if (!timestampMs) return '-'
  const diffSeconds = Math.max(0, Math.floor((now.getTime() - timestampMs) / 1000))
  if (diffSeconds < 60) return `${diffSeconds}秒前`
  const diffMinutes = Math.floor(diffSeconds / 60)
  if (diffMinutes < 60) return `${diffMinutes}分钟前`
  const diffHours = Math.floor(diffMinutes / 60)
  if (diffHours < 24) return `${diffHours}小时前`
  return `${Math.floor(diffHours / 24)}天前`
}

function getLocalDateForCity(city: City) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: city.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function compactMarketLabel(label: string) {
  return label
    .replace(/^Will the highest temperature in .*? be /i, '')
    .replace(/\?$/, '')
    .replace(/\s+on\s+[A-Za-z]+\s+\d{1,2}(?:,\s*\d{4})?$/i, '')
}

function summarizeMetar(rows: MetarRow[]) {
  const latest = rows[0] ?? null
  const highRow = rows.reduce<MetarRow | null>((best, row) => {
    if (typeof row.temp_c !== 'number' || !Number.isFinite(row.temp_c)) return best
    if (!best || typeof best.temp_c !== 'number' || row.temp_c > best.temp_c) return row
    return best
  }, null)
  const previous = rows[1] ?? null
  const delta =
    latest?.temp_c != null && previous?.temp_c != null && Number.isFinite(latest.temp_c - previous.temp_c)
      ? latest.temp_c - previous.temp_c
      : null

  return {
    count: rows.length,
    latest,
    high: highRow?.temp_c ?? null,
    highTime: highRow?.observed_at_local ?? null,
    delta,
  }
}

function getObservationTimestamp(row: GeovisObservation) {
  return row.observedAtMs ?? row.createdAtMs ?? 0
}

function getLocalHourFromValue(value: string | null | undefined) {
  if (!value) return null
  const match = value.replace(' ', 'T').match(/T(\d{2}):/)
  if (!match) return null
  const hour = Number(match[1])
  return Number.isFinite(hour) ? hour : null
}

function filterGeovisRowsByDateWindow(rows: GeovisObservation[], localDate: string | null) {
  return rows.filter((row) => {
    if (localDate) {
      const normalized = (row.observedAtLocal || '').replace(' ', 'T')
      if (!normalized.startsWith(localDate)) return false
    }
    const hour = getLocalHourFromValue(row.observedAtLocal)
    return hour !== null && hour >= 7 && hour <= 20
  })
}

function filterHourlyForecastRowsByDate(rows: QWeatherHourlyForecast[], localDate: string | null) {
  if (!localDate) return rows
  return rows.filter((row) => {
    const normalized = row.fxTimeLocal.replace(' ', 'T')
    if (!normalized.startsWith(localDate)) return false
    const hour = Number(normalized.slice(11, 13))
    return Number.isFinite(hour) && hour >= 7 && hour <= 20
  })
}

function filterMetarRowsByDateWindow(rows: MetarRow[], localDate: string | null) {
  return rows.filter((row) => {
    if (localDate) {
      const normalized = row.observed_at_local.replace(' ', 'T')
      if (!normalized.startsWith(localDate)) return false
    }
    const hour = getLocalHourFromValue(row.observed_at_local)
    return hour !== null && hour >= 7 && hour <= 20
  })
}

function getBatchVersionTimeMs(batch: QWeatherHourlyForecastBatch) {
  return parseSqliteDateMs(batch.updateTimeUtc) ?? parseSqliteDateMs(batch.requestTimeUtc) ?? 0
}

function getChinaLocalMinutesFromMs(timestampMs: number) {
  if (!timestampMs) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestampMs))
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? NaN)
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? NaN)
  return Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : null
}

function pickFirstForecastBatchAtOrAfterHour(batches: QWeatherHourlyForecastBatch[], hour: number) {
  const targetMinutes = hour * 60
  return [...batches]
    .sort((left, right) => getBatchVersionTimeMs(left) - getBatchVersionTimeMs(right))
    .find((batch) => {
      const minutes = getChinaLocalMinutesFromMs(getBatchVersionTimeMs(batch))
      return minutes !== null && minutes >= targetMinutes
    })
}

function buildReferenceForecastOverlays(batches: QWeatherHourlyForecastBatch[], localDate: string | null) {
  if (!localDate) return []
  const specs = [
    { hour: 8, label: '08点版', color: '#f59e0b' },
    { hour: 9, label: '09点版', color: '#0ea5e9' },
    { hour: 10, label: '10点版', color: '#8b5cf6' },
  ]
  const used = new Set<string>()
  return specs.flatMap((spec) => {
    const batch = pickFirstForecastBatchAtOrAfterHour(batches, spec.hour)
    const versionKey = batch ? batch.updateTimeUtc || batch.requestTimeUtc : null
    if (!batch || !versionKey || used.has(versionKey)) return []
    used.add(versionKey)
    return [
      {
        key: `qweather-${spec.hour}`,
        label: spec.label,
        color: spec.color,
        rows: filterHourlyForecastRowsByDate(batch.rows, localDate),
      },
    ]
  })
}

function getObservationTimeLabel(row: GeovisObservation) {
  const timestamp = getObservationTimestamp(row)
  if (timestamp) return formatTimestampLabel(timestamp)

  const raw = row.observedAtLocal || row.createdAt
  const match = raw.match(/(?:T|\s|^)(\d{2}):(\d{2})(?::(\d{2}))?/)
  return match ? `${match[1]}:${match[2]}` : '--'
}

function getForecastTimestamp(row: QWeatherHourlyForecast) {
  return row.fxTimeMs ?? parseSqliteDateMs(row.fxTimeUtc) ?? 0
}

function getMetarTimestamp(row: MetarRow) {
  return parseSqliteDateMs(row.observed_at_utc) ?? parseSqliteDateMs(row.observed_at_local) ?? 0
}

function formatRequestTime(value: string) {
  const ms = parseSqliteDateMs(value)
  if (!ms) return value
  return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
}

function getGeovisTickIntervalMs(range: GeovisRange) {
  if (range === '2h') return 15 * 60 * 1000
  if (range === '8h') return 60 * 60 * 1000
  return 2 * 60 * 60 * 1000
}

function alignGeovisTickStart(timestamp: number, range: GeovisRange) {
  const date = new Date(timestamp)
  date.setSeconds(0, 0)

  if (range === '2h') {
    const minute = date.getMinutes()
    date.setMinutes(Math.ceil(minute / 15) * 15, 0, 0)
    return date.getTime()
  }

  date.setMinutes(0, 0, 0)
  if (range === '8h') {
    if (date.getTime() < timestamp) date.setHours(date.getHours() + 1)
    return date.getTime()
  }

  if (date.getHours() % 2 !== 0) {
    date.setHours(date.getHours() + 1)
  }
  if (date.getTime() < timestamp) date.setHours(date.getHours() + 2)
  return date.getTime()
}

function formatTimestampLabel(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  })
}

function getNearestObservation(rows: GeovisObservation[], timestamp: number) {
  return rows.reduce<GeovisObservation | null>((best, row) => {
    const rowTimestamp = getObservationTimestamp(row)
    if (!rowTimestamp) return best
    if (!best) return row
    return Math.abs(rowTimestamp - timestamp) < Math.abs(getObservationTimestamp(best) - timestamp) ? row : best
  }, null)
}

function buildTimeTicksFromTimestamps(timestampsInput: number[], range: GeovisRange) {
  const timestamps = timestampsInput.filter((timestamp) => timestamp > 0)
  if (!timestamps.length) return []
  const minTimestamp = Math.min(...timestamps)
  const maxTimestamp = Math.max(...timestamps)
  const interval = getGeovisTickIntervalMs(range)
  const firstTick = alignGeovisTickStart(minTimestamp, range)

  const ticks: number[] = []
  for (let timestamp = firstTick; timestamp <= maxTimestamp; timestamp += interval) {
    ticks.push(timestamp)
  }

  if (ticks.length) return ticks
  return [minTimestamp]
}

function getQWeatherChartDomain(localDate: string | null) {
  if (!localDate) return null
  const start = Date.parse(`${localDate}T07:00:00+08:00`)
  const end = Date.parse(`${localDate}T20:59:59+08:00`)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  return { start, end }
}

function buildFixedTwoHourTicks(domain: { start: number; end: number } | null) {
  if (!domain) return null
  const ticks: number[] = []
  for (let timestamp = domain.start; timestamp <= domain.end; timestamp += 2 * 60 * 60 * 1000) {
    ticks.push(timestamp)
  }
  return ticks
}

function GeovisTemperatureChart({
  rows,
  forecastRows,
  forecastOverlays,
  metarRows,
  range,
  localDate,
}: {
  rows: GeovisObservation[]
  forecastRows?: QWeatherHourlyForecast[]
  forecastOverlays?: QWeatherForecastOverlay[]
  metarRows?: MetarRow[]
  range: GeovisRange
  localDate?: string | null
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const [hoveredForecastIndex, setHoveredForecastIndex] = useState<number | null>(null)
  const width = 980
  const height = 310
  const padding = { left: 18, right: 54, top: 18, bottom: 86 }
  const ordered = [...rows]
    .sort((left, right) => getObservationTimestamp(left) - getObservationTimestamp(right))
    .filter((row) => typeof row.tempC === 'number' && Number.isFinite(row.tempC))
  const orderedForecast = (forecastRows ?? [])
    .sort((left, right) => getForecastTimestamp(left) - getForecastTimestamp(right))
    .filter((row) => typeof row.tempC === 'number' && Number.isFinite(row.tempC) && getForecastTimestamp(row) > 0)
  const orderedForecastOverlays = (forecastOverlays ?? [])
    .map((overlay) => ({
      ...overlay,
      points: overlay.rows
        .sort((left, right) => getForecastTimestamp(left) - getForecastTimestamp(right))
        .filter((row) => typeof row.tempC === 'number' && Number.isFinite(row.tempC) && getForecastTimestamp(row) > 0),
    }))
    .filter((overlay) => overlay.points.length >= 2)
  const orderedMetar = (metarRows ?? [])
    .sort((left, right) => getMetarTimestamp(left) - getMetarTimestamp(right))
    .filter((row) => typeof row.temp_c === 'number' && Number.isFinite(row.temp_c) && getMetarTimestamp(row) > 0)

  if (ordered.length < 2 && orderedForecast.length < 2 && orderedForecastOverlays.length === 0 && orderedMetar.length < 2) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
        温度可绘制点不足。
      </div>
    )
  }

  const values = [
    ...ordered.map((row) => row.tempC as number),
    ...orderedForecast.map((row) => row.tempC as number),
    ...orderedForecastOverlays.flatMap((overlay) => overlay.points.map((row) => row.tempC as number)),
    ...orderedMetar.map((row) => row.temp_c as number),
  ]
  const minRaw = Math.min(...values)
  const maxRaw = Math.max(...values)
  const minValue = Math.floor((minRaw - 0.4) * 2) / 2
  const maxValue = Math.ceil((maxRaw + 0.4) * 2) / 2
  const tempRange = Math.max(maxValue - minValue, 1)
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom
  const timestamps = [
    ...ordered.map(getObservationTimestamp),
    ...orderedForecast.map(getForecastTimestamp),
    ...orderedForecastOverlays.flatMap((overlay) => overlay.points.map(getForecastTimestamp)),
    ...orderedMetar.map(getMetarTimestamp),
  ]
  const fixedDomain = range === 'day' ? getQWeatherChartDomain(localDate ?? null) : null
  const minTimestamp = fixedDomain?.start ?? Math.min(...timestamps)
  const maxTimestamp = fixedDomain?.end ?? Math.max(...timestamps)
  const timeRange = Math.max(maxTimestamp - minTimestamp, 1)
  const xForTimestamp = (timestamp: number) => padding.left + ((timestamp - minTimestamp) / timeRange) * plotWidth
  const yFor = (value: number) => padding.top + plotHeight - ((value - minValue) / tempRange) * plotHeight
  const positions = ordered.map((row, index) => ({
    row,
    x: xForTimestamp(getObservationTimestamp(row)),
    y: yFor(row.tempC as number),
    value: row.tempC as number,
  }))
  const forecastPositions = orderedForecast.map((row) => ({
    row,
    x: xForTimestamp(getForecastTimestamp(row)),
    y: yFor(row.tempC as number),
    value: row.tempC as number,
  }))
  const forecastOverlayPositions = orderedForecastOverlays.map((overlay) => ({
    ...overlay,
    positions: overlay.points.map((row) => ({
      row,
      x: xForTimestamp(getForecastTimestamp(row)),
      y: yFor(row.tempC as number),
      value: row.tempC as number,
    })),
  }))
  const metarPositions = orderedMetar.map((row) => ({
    row,
    x: xForTimestamp(getMetarTimestamp(row)),
    y: yFor(row.temp_c as number),
    value: row.temp_c as number,
  }))
  const path = positions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const forecastPath = forecastPositions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const metarPath = metarPositions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const minValueIndex = positions.findIndex((point) => point.value === minRaw)
  const maxValueIndex = positions.findIndex((point) => point.value === maxRaw)
  const axisTicks = Array.from({ length: 6 }, (_, index) => minValue + (tempRange / 5) * index)
  const xTickValues = buildFixedTwoHourTicks(fixedDomain) ?? buildTimeTicksFromTimestamps(timestamps, range)
  const xTicks = xTickValues.map((timestamp) => ({
    timestamp,
    x: xForTimestamp(timestamp),
    row: getNearestObservation(ordered, timestamp),
  }))
  const hoveredPoint = hoveredIndex === null ? null : positions[hoveredIndex] ?? null
  const hoveredForecastPoint = hoveredForecastIndex === null ? null : forecastPositions[hoveredForecastIndex] ?? null
  const activeTooltipPoint = hoveredForecastPoint ?? hoveredPoint
  const tooltipWidth = 196
  const tooltipHeight = 104
  const tooltipX = activeTooltipPoint ? Math.min(Math.max(activeTooltipPoint.x + 14, 8), width - tooltipWidth - 8) : 0
  const tooltipY = activeTooltipPoint ? Math.min(Math.max(activeTooltipPoint.y - tooltipHeight / 2, 8), height - padding.bottom - tooltipHeight - 6) : 0

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between text-xs">
        <div className="flex items-center gap-3 font-semibold text-slate-700">
          <span><span className="text-teal-600">●</span> 和风实况</span>
          {metarPositions.length ? <span><span className="text-orange-500">●</span> METAR</span> : null}
          {orderedForecast.length ? <span><span className="text-rose-600">●</span> 最新24h</span> : null}
          {forecastOverlayPositions.map((overlay) => (
            <span key={overlay.key}><span style={{ color: overlay.color }}>●</span> {overlay.label}</span>
          ))}
        </div>
        <div className="font-mono text-slate-500">
          {minValue.toFixed(1)}°C - {maxValue.toFixed(1)}°C
        </div>
      </div>
      <div className="overflow-x-auto">
        <div style={{ width: `${width}px` }}>
          <svg viewBox={`0 0 ${width} ${height}`} className="h-[310px] w-full">
            <rect x={padding.left} y={padding.top} width={plotWidth} height={plotHeight} fill="#ffffff" />
            {axisTicks.map((tick) => {
              const y = yFor(tick)
              return (
                <g key={`y-${tick}`}>
                  <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="rgba(125,176,218,0.34)" strokeDasharray="3 4" />
                  <text x={width - padding.right + 12} y={y + 4} className="fill-slate-500 text-[10px]">
                    {tick.toFixed(1)}°C
                  </text>
                </g>
              )
            })}
            {xTicks.map((tick) => (
              <line
                key={`x-grid-${tick.timestamp}`}
                x1={tick.x}
                x2={tick.x}
                y1={padding.top}
                y2={height - padding.bottom}
                stroke="rgba(125,176,218,0.30)"
                strokeDasharray="3 4"
              />
            ))}
            <line x1={padding.left} x2={width - padding.right} y1={height - padding.bottom} y2={height - padding.bottom} stroke="rgba(100,116,139,0.35)" />
            <line x1={width - padding.right} x2={width - padding.right} y1={padding.top} y2={height - padding.bottom} stroke="rgba(100,116,139,0.35)" />
            {forecastOverlayPositions.map((overlay) => {
              const overlayPath = overlay.positions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
              return <path key={overlay.key} d={overlayPath} fill="none" stroke={overlay.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="4 5" opacity="0.82" />
            })}
            {forecastPath ? <path d={forecastPath} fill="none" stroke="#e11d48" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="6 5" /> : null}
            {metarPath ? <path d={metarPath} fill="none" stroke="#f97316" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.95" /> : null}
            {path ? <path d={path} fill="none" stroke="#0f9488" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /> : null}
            {metarPositions.map((point, index) => (
              <circle key={`metar-${point.row.observed_at_utc}-${index}`} cx={point.x} cy={point.y} r={3} fill="#f97316" />
            ))}
            {forecastPositions.map((point, index) => (
              <g key={`forecast-${point.row.id}`}>
                <rect
                  x={point.x - Math.max(8, plotWidth / Math.max(forecastPositions.length, 1) / 2)}
                  y={padding.top}
                  width={Math.max(16, plotWidth / Math.max(forecastPositions.length, 1))}
                  height={plotHeight}
                  fill="transparent"
                  onMouseEnter={() => {
                    setHoveredForecastIndex(index)
                    setHoveredIndex(null)
                  }}
                  onMouseLeave={() => setHoveredForecastIndex(null)}
                />
                <circle cx={point.x} cy={point.y} r={hoveredForecastIndex === index ? 5 : 3.5} fill="#e11d48" />
              </g>
            ))}
            {positions.map((point, index) => (
              <g key={point.row.id}>
                <rect
                  x={point.x - Math.max(8, plotWidth / Math.max(positions.length, 1) / 2)}
                  y={padding.top}
                  width={Math.max(16, plotWidth / Math.max(positions.length, 1))}
                  height={plotHeight}
                  fill="transparent"
                  onMouseEnter={() => setHoveredIndex(index)}
                  onMouseLeave={() => setHoveredIndex(null)}
                />
                <circle cx={point.x} cy={point.y} r={hoveredIndex === index ? 5 : 3.5} fill="#0f9488" />
                {index === 0 || index === positions.length - 1 || index === minValueIndex || index === maxValueIndex ? (
                  <text x={point.x} y={Math.max(12, point.y - 9)} textAnchor="middle" className="fill-slate-700 text-[10px] font-semibold">
                    {point.value.toFixed(1)}
                  </text>
                ) : null}
              </g>
            ))}
            {xTicks.map((tick) => {
              const weather = [tick.row?.weatherText, tick.row?.weatherCode ? `code ${tick.row.weatherCode}` : null].filter(Boolean).join(' ')
              const wind = [tick.row?.windDesc, tick.row?.windSpeedDesc].filter(Boolean).join(' ')
              return (
                <g key={`x-${tick.timestamp}`}>
                  <line x1={tick.x} x2={tick.x} y1={height - padding.bottom + 8} y2={height - padding.bottom + 14} stroke="rgba(148,163,184,0.55)" />
                  <text x={tick.x} y={height - 66} textAnchor="middle" className="fill-slate-500 text-[10px]">
                    {formatTimestampLabel(tick.timestamp)}
                  </text>
                  <text x={tick.x} y={height - 46} textAnchor="middle" className="fill-slate-700 text-[10px] font-semibold">
                    {weather || '-'}
                  </text>
                  <text x={tick.x} y={height - 30} textAnchor="middle" className="fill-slate-500 text-[10px]">
                    {wind || '-'}
                  </text>
                </g>
              )
            })}
            {activeTooltipPoint ? (
              <g pointerEvents="none">
                <line x1={activeTooltipPoint.x} x2={activeTooltipPoint.x} y1={padding.top} y2={height - padding.bottom} stroke="rgba(71,85,105,0.45)" />
                <line x1={padding.left} x2={width - padding.right} y1={activeTooltipPoint.y} y2={activeTooltipPoint.y} stroke="rgba(71,85,105,0.28)" strokeDasharray="4 4" />
                <rect x={tooltipX} y={tooltipY} width={tooltipWidth} height={tooltipHeight} rx="7" fill="white" stroke="rgba(148,163,184,0.55)" />
                <text x={tooltipX + 12} y={tooltipY + 22} className="fill-slate-500 text-[12px] font-mono">
                  {hoveredForecastPoint ? formatTimestampLabel(getForecastTimestamp(hoveredForecastPoint.row)) : hoveredPoint ? getObservationTimeLabel(hoveredPoint.row) : '--'}
                </text>
                <text x={tooltipX + 12} y={tooltipY + 44} className="fill-slate-950 text-[12px] font-semibold">
                  {hoveredForecastPoint ? '● 和风24h预报' : '● 和风实况'}
                </text>
                <text x={tooltipX + 132} y={tooltipY + 44} className="fill-slate-950 text-[12px] font-bold">
                  {activeTooltipPoint.value.toFixed(1)}°C
                </text>
                <text x={tooltipX + 12} y={tooltipY + 64} className="fill-slate-600 text-[11px]">
                  {hoveredForecastPoint
                    ? [hoveredForecastPoint.row.weatherText, hoveredForecastPoint.row.weatherCode ? `code ${hoveredForecastPoint.row.weatherCode}` : null].filter(Boolean).join(' ') || '天气 -'
                    : hoveredPoint
                      ? [hoveredPoint.row.weatherText, hoveredPoint.row.weatherCode ? `code ${hoveredPoint.row.weatherCode}` : null].filter(Boolean).join(' ') || '天气 -'
                      : '天气 -'}
                </text>
                <text x={tooltipX + 12} y={tooltipY + 82} className="fill-slate-600 text-[11px]">
                  {hoveredForecastPoint
                    ? [hoveredForecastPoint.row.windDir, hoveredForecastPoint.row.windScale].filter(Boolean).join(' ') || '风 -'
                    : hoveredPoint
                      ? [hoveredPoint.row.windDesc, hoveredPoint.row.windSpeedDesc].filter(Boolean).join(' ') || '风 -'
                      : '风 -'}
                </text>
              </g>
            ) : null}
          </svg>
        </div>
      </div>
    </div>
  )
}

function GeovisObservationChart({
  rows,
  forecastRows,
  forecastOverlays,
  metarRows,
  range,
  localDate,
}: {
  rows: GeovisObservation[]
  forecastRows?: QWeatherHourlyForecast[]
  forecastOverlays?: QWeatherForecastOverlay[]
  metarRows?: MetarRow[]
  range: GeovisRange
  localDate?: string | null
}) {
  const latest = rows[0] ?? null

  return (
    <div className="mb-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <span className="font-semibold text-slate-800">和风实况 + METAR + 最新24h</span>
        <span className="rounded bg-white px-2 py-1">最新 {latest?.tempC == null ? '--' : `${latest.tempC}°C`}</span>
        <span className="rounded bg-white px-2 py-1">气压 {latest?.pressureHpa == null ? '--' : `${latest.pressureHpa} hPa`}</span>
        <span className="rounded bg-white px-2 py-1">{latest?.weatherText || '天气 --'}</span>
        <span className="rounded bg-white px-2 py-1">{[latest?.windDesc, latest?.windSpeedDesc].filter(Boolean).join(' ') || '风 --'}</span>
      </div>

      <GeovisTemperatureChart
        rows={rows}
        forecastRows={range === 'day' ? forecastRows : []}
        forecastOverlays={forecastOverlays}
        metarRows={metarRows}
        range={range}
        localDate={localDate}
      />
    </div>
  )
}

function QWeatherHourlyVersionsChart({ batches, localDate }: { batches: QWeatherHourlyForecastBatch[]; localDate: string | null }) {
  const width = 1120
  const height = 340
  const padding = { left: 24, right: 62, top: 18, bottom: 58 }
  const orderedBatches = [...batches].sort((left, right) => left.requestTimeUtc.localeCompare(right.requestTimeUtc))
  const latestRequestTime = orderedBatches.at(-1)?.requestTimeUtc ?? null
  const fixedDomain = getQWeatherChartDomain(localDate)
  const normalized = orderedBatches
    .map((batch) => ({
      ...batch,
      isLatest: batch.requestTimeUtc === latestRequestTime,
      points: batch.rows
        .map((row) => ({
          row,
          timestamp: getForecastTimestamp(row),
          value: row.tempC,
        }))
        .filter((point): point is { row: QWeatherHourlyForecast; timestamp: number; value: number } =>
          point.timestamp > 0 &&
          (!fixedDomain || (point.timestamp >= fixedDomain.start && point.timestamp <= fixedDomain.end)) &&
          typeof point.value === 'number' &&
          Number.isFinite(point.value),
        ),
    }))
    .filter((batch) => batch.points.length >= 2)

  const allPoints = normalized.flatMap((batch) => batch.points)
  if (!allPoints.length) {
    return <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">暂无可绘制的和风24h版本数据。</div>
  }

  const values = allPoints.map((point) => point.value)
  const minRaw = Math.min(...values)
  const maxRaw = Math.max(...values)
  const minValue = Math.floor((minRaw - 0.4) * 2) / 2
  const maxValue = Math.ceil((maxRaw + 0.4) * 2) / 2
  const tempRange = Math.max(maxValue - minValue, 1)
  const timestamps = allPoints.map((point) => point.timestamp)
  const minTimestamp = fixedDomain?.start ?? Math.min(...timestamps)
  const maxTimestamp = fixedDomain?.end ?? Math.max(...timestamps)
  const timeRange = Math.max(maxTimestamp - minTimestamp, 1)
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom
  const xFor = (timestamp: number) => padding.left + ((timestamp - minTimestamp) / timeRange) * plotWidth
  const yFor = (value: number) => padding.top + plotHeight - ((value - minValue) / tempRange) * plotHeight
  const axisTicks = Array.from({ length: 6 }, (_, index) => minValue + (tempRange / 5) * index)
  const xTicks = (buildFixedTwoHourTicks(fixedDomain) ?? buildTimeTicksFromTimestamps(timestamps, 'day')).map((timestamp) => ({ timestamp, x: xFor(timestamp) }))
  const historyCount = Math.max(orderedBatches.length - 1, 0)

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5 rounded bg-white px-2 py-1 font-semibold">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-600" />
            最新 {latestRequestTime ? formatRequestTime(latestRequestTime) : '--'}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded bg-white px-2 py-1">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-400" />
            历史批次 {historyCount}
          </span>
          <span className="rounded bg-white px-2 py-1 font-mono text-slate-500">
            07:00-20:59 · 2H
          </span>
        </div>
        <div className="rounded bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white">全部 {orderedBatches.length}</div>
      </div>
      <div className="overflow-x-auto">
        <div style={{ width: `${width}px` }}>
          <svg viewBox={`0 0 ${width} ${height}`} className="h-[340px] w-full">
            <rect x={padding.left} y={padding.top} width={plotWidth} height={plotHeight} fill="#ffffff" />
            {axisTicks.map((tick) => {
              const y = yFor(tick)
              return (
                <g key={`y-${tick}`}>
                  <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="rgba(148,163,184,0.26)" strokeDasharray="3 4" />
                  <text x={width - padding.right + 12} y={y + 4} className="fill-slate-500 text-[10px]">
                    {tick.toFixed(1)}°C
                  </text>
                </g>
              )
            })}
            {xTicks.map((tick) => (
              <g key={tick.timestamp}>
                <line x1={tick.x} x2={tick.x} y1={padding.top} y2={height - padding.bottom} stroke="rgba(148,163,184,0.20)" strokeDasharray="3 5" />
                <text x={tick.x} y={height - 34} textAnchor="middle" className="fill-slate-500 text-[10px]">
                  {formatTimestampLabel(tick.timestamp)}
                </text>
              </g>
            ))}
            <line x1={padding.left} x2={width - padding.right} y1={height - padding.bottom} y2={height - padding.bottom} stroke="rgba(100,116,139,0.35)" />
            {normalized.map((batch) => {
              const positions = batch.points.map((point) => ({
                x: xFor(point.timestamp),
                y: yFor(point.value),
                value: point.value,
              }))
              const path = positions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
              const color = batch.isLatest ? '#e11d48' : '#64748b'
              const opacity = batch.isLatest ? 1 : 0.16
              return (
                <g key={batch.requestTimeUtc}>
                  <path d={path} fill="none" stroke={color} strokeWidth={batch.isLatest ? 3.5 : 1.7} strokeLinecap="round" strokeLinejoin="round" opacity={opacity} />
                  {positions.map((point, index) =>
                    batch.isLatest && (index === 0 || index === positions.length - 1) ? (
                      <circle key={`${batch.requestTimeUtc}-${index}`} cx={point.x} cy={point.y} r={4} fill={color} />
                    ) : null,
                  )}
                </g>
              )
            })}
          </svg>
        </div>
      </div>
    </div>
  )
}

async function loadCityState(city: City, dateSlug: string): Promise<FocusCityState> {
  const [metarResponse, marketResponse] = await Promise.all([
    fetch(`/api/weather-analysis/metar?cityId=${city.id}`, { cache: 'no-store' }),
    fetch(`/api/weather-analysis/market-rankings?date=${dateSlug}&cityId=${city.id}`, { cache: 'no-store' }),
  ])

  const metarPayload = (await metarResponse.json()) as MetarResponse
  const marketPayload = (await marketResponse.json()) as MarketResponse

  const errors: string[] = []
  if (!metarResponse.ok || !metarPayload.success) {
    errors.push(metarPayload.detail || metarPayload.error || 'METAR 加载失败')
  }
  if (!marketResponse.ok || !marketPayload.success) {
    errors.push(marketPayload.detail || marketPayload.error || '盘口加载失败')
  }

  const marketCard = marketPayload.cards?.[0] ?? null
  if (marketCard && !marketCard.success) {
    errors.push(marketCard.error || '暂无 Polymarket 事件')
  }

  return {
    city,
    loading: false,
    error: errors.length ? errors.join(' / ') : null,
    metarRows: metarPayload.rows ?? [],
    marketCard,
    updatedAt: new Date().toISOString(),
  }
}

function MarketRow({ market }: { market: MarketRank }) {
  return (
    <div className="grid grid-cols-[minmax(96px,1fr)_58px_58px] items-center gap-3 px-3 py-2 sm:px-4">
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold text-slate-950">{compactMarketLabel(market.label)}</div>
      </div>
      <div className="text-right">
        <div className="text-sm font-bold tabular-nums text-emerald-700">{formatPoints(market.yesPrice)}</div>
      </div>
      <div className="text-right">
        <div className="text-sm font-bold tabular-nums text-rose-600">{formatPoints(market.noPrice)}</div>
      </div>
    </div>
  )
}

function FocusWeatherCard({
  state,
  pinned,
  onTogglePin,
  onHide,
  onOpenEvidence,
  onOpenGeovis,
  onOpenHourlyVersions,
  onRefresh,
}: {
  state: FocusCityState
  pinned: boolean
  onTogglePin: () => void
  onHide: () => void
  onOpenEvidence: () => void
  onOpenGeovis: () => void
  onOpenHourlyVersions: () => void
  onRefresh: () => void
}) {
  const city = state.city
  const metar = summarizeMetar(state.metarRows)
  const markets = state.marketCard?.data?.topMarkets ?? []
  const eventHref = state.marketCard?.href ?? '#'

  return (
    <article className="overflow-hidden rounded-md border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex min-w-[112px] items-baseline gap-2">
            <a
              href={eventHref}
              target="_blank"
              rel="noreferrer"
              className="truncate text-base font-bold text-slate-950 hover:text-rose-600"
              title="打开 Polymarket"
            >
              {city.nameCn}
            </a>
            <div className="font-mono text-xs font-bold text-slate-500">{city.airportCode || '--'}</div>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
            <div className="inline-flex items-baseline gap-1 rounded bg-slate-50 px-1.5 py-1">
              <span className="font-medium text-slate-400">新</span>
              <span className="font-bold text-slate-950">{formatTemp(metar.latest?.temp_c)}</span>
              <span className="font-medium text-slate-500">{formatTime(metar.latest?.observed_at_local)}</span>
            </div>
            <div className="inline-flex items-baseline gap-1 rounded bg-slate-50 px-1.5 py-1">
              <span className="font-medium text-slate-400">高</span>
              <span className="font-bold text-slate-950">{formatTemp(metar.high)}</span>
              <span className="font-medium text-slate-500">{formatTime(metar.highTime)}</span>
              <span className={metar.delta != null && metar.delta > 0 ? 'font-bold text-rose-600' : 'font-semibold text-slate-400'}>
                {metar.delta == null ? '--' : `${metar.delta >= 0 ? '+' : ''}${metar.delta.toFixed(0)}°`}
              </span>
            </div>
            <div className="inline-flex items-baseline gap-1 rounded bg-slate-50 px-1.5 py-1">
              <span className="font-medium text-slate-400">M</span>
              <span className="font-bold tabular-nums text-slate-950">{metar.count}</span>
            </div>
          </div>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onTogglePin}
            title={pinned ? '取消置顶' : '置顶'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded border ${
              pinned ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
            }`}
          >
            <Pin size={14} />
          </button>
          <button
            type="button"
            onClick={onOpenEvidence}
            title="机场实况与模型温度曲线"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          >
            <LineChart size={14} />
          </button>
          {city.country === '中国' ? (
            <>
              <button
                type="button"
                onClick={onOpenGeovis}
                title="查看和风入库观测"
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              >
                <Database size={14} />
              </button>
              <button
                type="button"
                onClick={onOpenHourlyVersions}
                title="查看和风24h预报版本"
                className="inline-flex h-7 items-center justify-center gap-1 rounded border border-rose-200 bg-rose-50 px-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 hover:text-rose-800"
              >
                <History size={13} />
                24h
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={onHide}
            title="隐藏这张卡片"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          >
            <EyeOff size={14} />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={state.loading}
            title="刷新这座城市"
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw size={14} className={state.loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {state.error ? (
        <div className="flex items-center gap-2 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
          <AlertTriangle size={14} />
          <span className="truncate">{state.error}</span>
        </div>
      ) : null}

      <div>
        <div className="divide-y divide-slate-100">
          {state.loading && !markets.length ? (
            <div className="flex h-20 items-center justify-center text-sm text-slate-500">正在加载...</div>
          ) : null}
          {!state.loading && !markets.length ? (
            <div className="flex h-20 items-center justify-center text-sm text-slate-500">暂无可展示盘口</div>
          ) : null}
          {markets.map((market) => (
            <MarketRow key={market.id} market={market} />
          ))}
        </div>
      </div>
    </article>
  )
}

export default function FocusWeatherPage() {
  const [cityStates, setCityStates] = useState<Record<number, FocusCityState>>(() =>
    Object.fromEntries(
      focusCities.map((city) => [
        city.id,
        {
          city,
          loading: true,
          error: null,
          metarRows: [],
          marketCard: null,
          updatedAt: null,
        } satisfies FocusCityState,
      ]),
    ),
  )
  const [pinnedCityIds, setPinnedCityIds] = useState<number[]>([])
  const [hiddenCityIds, setHiddenCityIds] = useState<number[]>([])
  const [evidenceCity, setEvidenceCity] = useState<City | null>(null)
  const [geovisCity, setGeovisCity] = useState<City | null>(null)
  const [geovisRows, setGeovisRows] = useState<GeovisObservation[]>([])
  const [geovisMetarRows, setGeovisMetarRows] = useState<MetarRow[]>([])
  const [geovisHourlyBatches, setGeovisHourlyBatches] = useState<QWeatherHourlyForecastBatch[]>([])
  const [qweatherHourlyForecast, setQweatherHourlyForecast] = useState<QWeatherHourlyForecastPayload>(null)
  const [hourlyVersionsCity, setHourlyVersionsCity] = useState<City | null>(null)
  const [hourlyVersionsBatches, setHourlyVersionsBatches] = useState<QWeatherHourlyForecastBatch[]>([])
  const [hourlyVersionsLoading, setHourlyVersionsLoading] = useState(false)
  const [hourlyVersionsError, setHourlyVersionsError] = useState<string | null>(null)
  const [hourlyVersionsDate, setHourlyVersionsDate] = useState<string | null>(null)
  const [geovisLoading, setGeovisLoading] = useState(false)
  const [geovisError, setGeovisError] = useState<string | null>(null)
  const [geovisDate, setGeovisDate] = useState<string | null>(null)
  const [geovisRange, setGeovisRange] = useState<GeovisRange>('day')
  const [clockNow, setClockNow] = useState(() => new Date())
  const [loadingAll, setLoadingAll] = useState(false)
  const [dateSlug, setDateSlug] = useState(() => getFormattedDateForUrl())

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PIN_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        setPinnedCityIds(parsed.filter((item): item is number => typeof item === 'number' && focusCities.some((city) => city.id === item)))
      }
    } catch {
      setPinnedCityIds([])
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(pinnedCityIds))
  }, [pinnedCityIds])

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(HIDDEN_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        setHiddenCityIds(parsed.filter((item): item is number => typeof item === 'number' && focusCities.some((city) => city.id === item)))
      }
    } catch {
      setHiddenCityIds([])
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem(HIDDEN_STORAGE_KEY, JSON.stringify(hiddenCityIds))
  }, [hiddenCityIds])

  useEffect(() => {
    const interval = setInterval(() => setClockNow(new Date()), 1000)
    return () => clearInterval(interval)
  }, [])

  const refreshCity = useCallback(
    async (city: City) => {
      setCityStates((current) => ({
        ...current,
        [city.id]: {
          ...(current[city.id] ?? { city, error: null, metarRows: [], marketCard: null, updatedAt: null }),
          loading: true,
        },
      }))

      try {
        const next = await loadCityState(city, dateSlug)
        setCityStates((current) => ({ ...current, [city.id]: next }))
      } catch (error) {
        setCityStates((current) => ({
          ...current,
          [city.id]: {
            ...(current[city.id] ?? { city, metarRows: [], marketCard: null, updatedAt: null }),
            city,
            loading: false,
            error: error instanceof Error ? error.message : '加载失败',
          },
        }))
      }
    },
    [dateSlug],
  )

  const refreshAll = useCallback(async () => {
    setLoadingAll(true)
    const nextDateSlug = getFormattedDateForUrl()
    setDateSlug(nextDateSlug)
    setCityStates((current) =>
      Object.fromEntries(
        focusCities.map((city) => [
          city.id,
          {
            ...(current[city.id] ?? { city, error: null, metarRows: [], marketCard: null, updatedAt: null }),
            city,
            loading: true,
          } satisfies FocusCityState,
        ]),
      ),
    )

    const results = await Promise.all(
      focusCities.map(async (city) => {
        try {
          return await loadCityState(city, nextDateSlug)
        } catch (error) {
          return {
            city,
            loading: false,
            error: error instanceof Error ? error.message : '加载失败',
            metarRows: [],
            marketCard: null,
            updatedAt: new Date().toISOString(),
          } satisfies FocusCityState
        }
      }),
    )

    setCityStates(Object.fromEntries(results.map((state) => [state.city.id, state])))
    setLoadingAll(false)
  }, [])

  useEffect(() => {
    void refreshAll()
    const interval = setInterval(() => void refreshAll(), REFRESH_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [refreshAll])

  function togglePin(cityId: number) {
    setPinnedCityIds((current) => {
      if (current.includes(cityId)) return current.filter((id) => id !== cityId)
      return [cityId, ...current]
    })
  }

  function hideCity(cityId: number) {
    setHiddenCityIds((current) => (current.includes(cityId) ? current : [...current, cityId]))
  }

  async function openGeovis(city: City) {
    if (!city.airportCode) return
    const localDate = getLocalDateForCity(city)
    setGeovisCity(city)
    setGeovisRows([])
    setGeovisMetarRows(cityStates[city.id]?.metarRows ?? [])
    setGeovisHourlyBatches([])
    setQweatherHourlyForecast(null)
    setGeovisError(null)
    setGeovisDate(localDate)
    setGeovisRange('day')
    setGeovisLoading(true)

    try {
      const params = new URLSearchParams({
        cityKey: city.airportCode,
        date: localDate,
        source: 'qweather',
        limit: '500',
        includeHourlyForecast: '1',
      })
      const hourlyParams = new URLSearchParams({
        cityKey: city.airportCode,
        date: localDate,
      })
      const [response, hourlyResponse] = await Promise.all([
        fetch(`/api/weather/observations?${params.toString()}`, { cache: 'no-store' }),
        fetch(`/api/weather/hourly-forecasts?${hourlyParams.toString()}`, { cache: 'no-store' }),
      ])
      const result = await response.json()
      const hourlyResult = await hourlyResponse.json()
      if (!response.ok || !result.success) {
        throw new Error(result.detail || result.error || '获取和风观测失败')
      }
      if (!hourlyResponse.ok || !hourlyResult.success) {
        throw new Error(hourlyResult.detail || hourlyResult.error || '获取和风24h版本失败')
      }
      setGeovisRows(result.data as GeovisObservation[])
      setQweatherHourlyForecast((result.hourlyForecast ?? null) as QWeatherHourlyForecastPayload)
      setGeovisHourlyBatches((hourlyResult.batches ?? []) as QWeatherHourlyForecastBatch[])
    } catch (error) {
      setGeovisError(error instanceof Error ? error.message : '获取和风观测失败')
    } finally {
      setGeovisLoading(false)
    }
  }

  async function openHourlyForecastVersions(city: City) {
    if (!city.airportCode) return
    const localDate = getLocalDateForCity(city)
    setHourlyVersionsCity(city)
    setHourlyVersionsBatches([])
    setHourlyVersionsError(null)
    setHourlyVersionsDate(localDate)
    setHourlyVersionsLoading(true)

    try {
      const params = new URLSearchParams({
        cityKey: city.airportCode,
        date: localDate,
      })
      const response = await fetch(`/api/weather/hourly-forecasts?${params.toString()}`, { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.detail || result.error || '获取和风24h预报版本失败')
      }
      setHourlyVersionsBatches((result.batches ?? []) as QWeatherHourlyForecastBatch[])
    } catch (error) {
      setHourlyVersionsError(error instanceof Error ? error.message : '获取和风24h预报版本失败')
    } finally {
      setHourlyVersionsLoading(false)
    }
  }

  const orderedStates = useMemo(() => {
    const pinRank = new Map(pinnedCityIds.map((cityId, index) => [cityId, index]))
    return focusCities
      .map((city) => cityStates[city.id])
      .filter((state): state is FocusCityState => Boolean(state))
      .filter((state) => !hiddenCityIds.includes(state.city.id))
      .sort((left, right) => {
        const leftPinned = pinRank.has(left.city.id)
        const rightPinned = pinRank.has(right.city.id)
        if (leftPinned && rightPinned) return (pinRank.get(left.city.id) ?? 0) - (pinRank.get(right.city.id) ?? 0)
        if (leftPinned) return -1
        if (rightPinned) return 1
        return FOCUS_CITY_IDS.indexOf(left.city.id) - FOCUS_CITY_IDS.indexOf(right.city.id)
      })
  }, [cityStates, hiddenCityIds, pinnedCityIds])

  const visibleGeovisRows = useMemo(() => filterGeovisRowsByDateWindow(geovisRows, geovisDate), [geovisDate, geovisRows])
  const visibleGeovisMetarRows = useMemo(() => filterMetarRowsByDateWindow(geovisMetarRows, geovisDate), [geovisDate, geovisMetarRows])
  const visibleHourlyForecastRows = filterHourlyForecastRowsByDate(qweatherHourlyForecast?.rows ?? [], geovisDate)
  const geovisForecastOverlays = useMemo(() => buildReferenceForecastOverlays(geovisHourlyBatches, geovisDate), [geovisDate, geovisHourlyBatches])

  return (
    <PCLayout>
      <div className="min-h-[calc(100vh-64px)] bg-slate-100">
        <div className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6 lg:px-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Thermometer className="text-rose-600" size={22} />
                <h1 className="text-xl font-semibold text-slate-950">focus-weather</h1>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {hiddenCityIds.length ? (
                <button
                  type="button"
                  onClick={() => setHiddenCityIds([])}
                  className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
                >
                  全部展示
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void refreshAll()}
                disabled={loadingAll}
                className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RefreshCw size={16} className={loadingAll ? 'animate-spin' : ''} />
                刷新全部
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {orderedStates.map((state) => (
              <FocusWeatherCard
                key={state.city.id}
                state={state}
                pinned={pinnedCityIds.includes(state.city.id)}
                onTogglePin={() => togglePin(state.city.id)}
                onHide={() => hideCity(state.city.id)}
                onOpenEvidence={() => setEvidenceCity(state.city)}
                onOpenGeovis={() => void openGeovis(state.city)}
                onOpenHourlyVersions={() => void openHourlyForecastVersions(state.city)}
                onRefresh={() => void refreshCity(state.city)}
              />
            ))}
          </div>
        </div>
      </div>

      <WeatherEvidenceDialog city={evidenceCity} onClose={() => setEvidenceCity(null)} />
      {hourlyVersionsCity ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/40 px-4 py-6 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-6xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                  <History size={15} />
                  <span className="text-base font-bold text-slate-950">和风24h预报版本</span>
                  <span className="font-mono text-xs font-semibold text-slate-500">
                    {hourlyVersionsCity.nameCn} · {hourlyVersionsCity.airportCode || '--'} · {hourlyVersionsDate || '-'}
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  07:00-20:59 · 全部批次 {hourlyVersionsBatches.length} · 原始行数 {hourlyVersionsBatches.reduce((sum, batch) => sum + batch.rows.length, 0)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHourlyVersionsCity(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                title="关闭"
              >
                <X size={17} />
              </button>
            </div>

            <div className="max-h-[calc(92vh-73px)] overflow-auto p-3">
              {hourlyVersionsLoading ? (
                <div className="flex items-center justify-center py-12 text-sm text-slate-600">
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin text-rose-600" />
                  加载和风24h预报版本...
                </div>
              ) : hourlyVersionsError ? (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{hourlyVersionsError}</span>
                </div>
              ) : hourlyVersionsBatches.length ? (
                <>
                  <QWeatherHourlyVersionsChart batches={hourlyVersionsBatches} localDate={hourlyVersionsDate} />
                  <div className="mt-3 rounded-lg border border-slate-200 bg-white">
                    <div className="border-b border-slate-200 px-3 py-2 text-sm font-semibold text-slate-900">预报批次</div>
                    <div className="grid max-h-56 grid-cols-1 gap-0 divide-y divide-slate-100 overflow-auto">
                      {hourlyVersionsBatches.map((batch) => (
                        <div key={batch.requestTimeUtc} className="grid grid-cols-[86px_1fr_60px] items-center gap-3 px-3 py-1.5 text-sm">
                          <div className="font-mono font-semibold text-slate-900">{formatRequestTime(batch.requestTimeUtc)}</div>
                          <div className="truncate text-xs text-slate-500">
                            update {batch.updateTimeRaw || batch.updateTimeUtc || '--'}
                          </div>
                          <div className="text-right font-mono text-xs text-slate-500">{batch.rows.length} 行</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : (
                <div className="py-12 text-center text-sm text-slate-500">当天暂无和风24h预报版本数据。</div>
              )}
            </div>
          </div>
        </div>
      ) : null}
      {geovisCity ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/40 px-4 py-6 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-6xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                  <Database size={15} />
                  <span className="text-base font-bold text-slate-950">和风入库观测</span>
                  <span className="font-mono text-xs font-semibold text-slate-500">
                    {geovisCity.nameCn} · {geovisCity.airportCode || '--'} · {geovisDate || '-'}
                  </span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  07:00-20:59 · 和风 {visibleGeovisRows.length}/{geovisRows.length} · METAR {visibleGeovisMetarRows.length} · 24h版本 {geovisForecastOverlays.length + (visibleHourlyForecastRows.length ? 1 : 0)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setGeovisCity(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                  title="关闭"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            <div className="max-h-[calc(92vh-73px)] overflow-auto p-3">
              {geovisLoading ? (
                <div className="flex items-center justify-center py-12 text-sm text-slate-600">
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin text-rose-600" />
                  加载观测数据...
                </div>
              ) : geovisError ? (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{geovisError}</span>
                </div>
              ) : visibleGeovisRows.length || visibleGeovisMetarRows.length || visibleHourlyForecastRows.length || geovisForecastOverlays.length ? (
                <>
                  <GeovisObservationChart
                    rows={visibleGeovisRows}
                    forecastRows={visibleHourlyForecastRows}
                    forecastOverlays={geovisForecastOverlays}
                    metarRows={visibleGeovisMetarRows}
                    range={geovisRange}
                    localDate={geovisDate}
                  />
                  {visibleGeovisRows.length ? (
                    <table className="w-full border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-500">
                          <th className="px-3 py-2">相对时间</th>
                          <th className="px-3 py-2">观测时间</th>
                          <th className="px-3 py-2 text-right">温度</th>
                          <th className="px-3 py-2 text-right">湿度</th>
                          <th className="px-3 py-2 text-right">气压</th>
                          <th className="px-3 py-2">天气</th>
                          <th className="px-3 py-2">风</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleGeovisRows.map((row) => (
                          <tr key={row.id} className="border-b border-slate-100 text-slate-700 last:border-0">
                            <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-950">
                              {formatRelativeTime(clockNow, row.observedAtMs ?? row.createdAtMs)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">
                              {row.observedAtLocal || formatObservationTime(row.createdAtMs, row.createdAt)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-orange-600">
                              {row.tempC == null ? '-' : `${row.tempC}°C`}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right">
                              {row.rhPct == null ? '-' : `${row.rhPct}%`}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right">
                              {row.pressureHpa == null ? '-' : `${row.pressureHpa} hPa`}
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex flex-col">
                                <span>{row.weatherText || '-'}</span>
                                {row.weatherCode ? <span className="text-xs text-slate-400">code {row.weatherCode}</span> : null}
                              </div>
                            </td>
                            <td className="px-3 py-2">{[row.windDesc, row.windSpeedDesc].filter(Boolean).join(' ') || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : null}
                </>
              ) : (
                <div className="py-12 text-center text-sm text-slate-500">当前范围暂无和风入库观测数据</div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </PCLayout>
  )
}
