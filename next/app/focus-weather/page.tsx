'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Brain,
  Calendar,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  EyeOff,
  FileText,
  LineChart,
  Pin,
  Power,
  RefreshCw,
  Search,
  Sun,
  Thermometer,
  Wind,
  X,
  type LucideIcon,
} from 'lucide-react'

import { PCLayout } from '@/components/layout/PCLayout'
import { cities } from '@/app/weatherlist/cities'
import type { City } from '@/app/weatherlist/types'
import { MetarReportsDialog } from '@/app/focus-weather/components/MetarReportsDialog'
import { TafTranslationPopover } from '@/app/focus-weather/components/TafTranslationPopover'
import { WeatherEvidenceDialog } from '@/app/focus-weather/components/WeatherEvidenceDialog'
import { WuForecastHistoryDialog } from '@/app/focus-weather/components/WuForecastHistoryDialog'
import type { WeatherMarketLine } from '@/services/weather-analysis/weather-market-decision-types'
import { REPORT_WINDOW_BY_ICAO } from '@/services/market-data/report-window-config'
import { readJsonResponse } from '@/utils/read-json-response'
import { hasTrainedWeatherModel } from '@/services/weather-model/trained-stations'

// Temporarily hide only the Remark entry UI. Keep its state, save handler, and API live.
const SHOW_DAILY_REMARK_UI = false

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
  yesAssetId?: string | null
  noAssetId?: string | null
  lastTradePrice?: number | null
  bestAsk?: number | null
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
    allMarkets?: MarketRank[]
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

type DailyRemark = {
  id: number
  cityId: number | null
  cityKey: string
  date: string
  remark: string
  source: string
  createdAt: string
  updatedAt: string
}

type DailyRemarkResponse = {
  success: boolean
  dailyRemark?: DailyRemark | null
  error?: string
  detail?: string
}

type WuForecastResponse = {
  success: boolean
  forecast?: {
    highF: number | null
    targetLocalDate: string | null
    collectedAtUtc: string | null
  } | null
}

type TafForecastResponse = {
  success: boolean
  forecast?: {
    highC: number | null
    highAtUtc: string | null
    issueTimeUtc: string | null
    validFromUtc: string | null
    validToUtc: string | null
  } | null
}

type TafForecastBatchResponse = {
  success: boolean
  forecasts?: Record<string, TafForecastResponse['forecast']>
  error?: string
}

type WeatherModelInferenceResponse = {
  success: boolean
  configured?: boolean
  rows?: Array<{
    predictedTmaxC: number | null
    fusionPredictionC: number | null
    metarPredictionC: number | null
    triggerAtUtc: string
    predictionRoute: 'taf_metar_fusion' | 'metar' | null
    status: 'pending' | 'succeeded' | 'failed' | 'skipped'
  }>
}

type WeatherModelLatestBatchResponse = {
  success: boolean
  latestByCityId?: Record<string, NonNullable<WeatherModelInferenceResponse['rows']>[number] | null>
}

type FocusCityState = {
  city: City
  loading: boolean
  error: string | null
  dailyRemark: DailyRemark | null
  metarRows: MetarRow[]
  amscRunwayRows: AmscRunwayRow[]
  amscRunwaySeries: AmscRunwaySeries[]
  amscRunwayPositionSeries: AmscRunwaySeries[]
  amscRunwaySummaries: AmscRunwaySummary[]
  amscSnapshot: AmscRunwaySnapshot | null
  marketCard: MarketCard | null
  wuForecastHighF: number | null
  wuForecastTargetLocalDate: string | null
  wuForecastUpdatedAtUtc: string | null
  tafForecastHighC: number | null
  tafForecastHighAtUtc: string | null
  tafForecastIssueTimeUtc: string | null
  tafForecastValidFromUtc?: string | null
  tafForecastValidToUtc: string | null
  modelForecastTmaxC?: number | null
  modelFusionTmaxC?: number | null
  modelMetarTmaxC?: number | null
  modelForecastTriggeredAtUtc?: string | null
  modelForecastRoute?: 'taf_metar_fusion' | 'metar' | null
  updatedAt: string | null
}

type AmscSettlement = {
  runwayNo: string
  position: string
  label: string
}

type AmscRunwayRow = {
  id: number
  observationId: string
  cityKey: string
  observedAtUtc: string
  observedAtLocal: string | null
  observedAtMs: number | null
  observationObservedAtUtc?: string | null
  runwayObservedAtUtc?: string | null
  collectedAtLocal: string | null
  metarReport: string | null
  runwayNo: string
  position: string
  runwayEnd: string
  mor: string | null
  rvr: string | null
  wind2MinRaw: string | null
  wind2MinSpeedMps: number | null
  wind10MinRaw: string | null
  wind10MinSpeedMps: number | null
  gustRaw: string | null
  gustSpeedMps: number | null
  temperatureC: number | null
  dewpointC: number | null
  humidityPct: number | null
  qnhHpa: number | null
  qfeHpa: number | null
  crosswindRaw: string | null
  runwayComponent: number | null
  lowCloud: string | null
  wind2MinDirDeg?: number | null
  wind10MinDirDeg?: number | null
  gustDirDeg?: number | null
  remark?: string | null
}

type AmscRunwaySnapshotPoint = {
  id: number
  observedAtUtc: string
  observedAtLocal: string | null
  observedAtMs: number | null
  observationObservedAtUtc?: string | null
  runwayObservedAtUtc?: string | null
  temperatureC: number | null
}

type AmscRunwaySnapshot = {
  settlement: AmscSettlement | null
  latest: AmscRunwaySnapshotPoint | null
  high: AmscRunwaySnapshotPoint | null
  count: number
  sparkline: AmscRunwaySnapshotPoint[]
}

type AmscRunwaySnapshotAllItem = AmscRunwaySnapshot & {
  rows?: AmscRunwayRow[]
  series?: AmscRunwaySeries[]
  runwayPositionSeries?: AmscRunwaySeries[]
  runwaySummaries?: AmscRunwaySummary[]
}

type AmscRunwaySeries = {
  key: string
  runwayNo: string
  position: string
  settlement: boolean
  rows: AmscRunwayRow[]
}

type AmscRunwaySummary = {
  runwayNo: string
  settlement: boolean
  tdz: AmscRunwayRow | null
  end: AmscRunwayRow | null
}

type AmscRunwaySnapshotAllResponse = {
  success: boolean
  localDate?: string
  items?: Record<string, AmscRunwaySnapshotAllItem>
  error?: string
  detail?: string
}

type GeovisObservation = {
  id: number
  cityKey: string
  source: string
  tempC: number | null
  dewpointC: number | null
  spreadC: number | null
  realTempC: number | null
  rhPct: number | null
  pressureHpa: number | null
  windDirDeg: number | null
  windSpeedMps: number | null
  cloudCoverPct: number | null
  precip1hMm: number | null
  visibilityM: number | null
  weatherCode: string | null
  weatherText: string | null
  windDesc: string | null
  windSpeedDesc: string | null
  observedAtLocal: string | null
  observedAtMs: number | null
  createdAt: string
  createdAtMs: number | null
  payloadJson?: string | null
}

type GeovisTaskState = {
  enabled: boolean
  task: {
    collector_key: string
    interval_minutes: number
    last_collected_at?: string | null
    last_status?: string | null
    last_error?: string | null
  } | null
}

type QWeatherHourlyForecast = {
  id: number
  source?: string
  cityKey: string
  requestTimeUtc: string
  updateTimeRaw: string | null
  updateTimeUtc: string | null
  payloadHash?: string | null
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

type QWeatherHourlyForecastBatch = {
  requestTimeUtc: string
  requestTimeMs: number | null
  updateTimeRaw: string | null
  updateTimeUtc: string | null
  payloadHash?: string | null
  rows: QWeatherHourlyForecast[]
}

type QWeatherForecastOverlay = {
  key: string
  label: string
  color: string
  rows: QWeatherHourlyForecast[]
}

type GeovisRange = '2h' | '8h' | 'day'
type AmscRunwayRange = 'day' | '4h' | '2h'
type FocusRegionKey = 'asia' | 'europe' | 'america'

const PIN_STORAGE_KEY = 'poly-lite:focus-weather:pinned-city-ids'
const HIDDEN_STORAGE_KEY = 'poly-lite:focus-weather:hidden-city-ids'
const HIDDEN_REGION_STORAGE_KEY = 'poly-lite:focus-weather:hidden-region-keys'
const AMSC_RUNWAY_VISIBLE_STORAGE_KEY = 'poly-lite:focus-weather:amsc-runway-visible'
const DEFAULT_HIDDEN_GEOVIS_SERIES_KEYS = ['qweather-8', 'qweather-9', 'qweather-10', 'seniverse-8']
const FOCUS_REGION_OPTIONS: Array<{ key: FocusRegionKey; label: string }> = [
  { key: 'asia', label: '亚' },
  { key: 'europe', label: '欧' },
  { key: 'america', label: '美' },
]
const EUROPE_LIKE_CITY_IDS = new Set([13, 14, 15, 16, 17, 42, 44])

const focusCities = cities
const CN_FOCUS_CITY_ORDER = [4, 52, 49, 53, 7, 10, 48, 5, 6, 8, 11, 9]
const CN_FOCUS_CITY_IDS = new Set(CN_FOCUS_CITY_ORDER)
const orderedFocusCities = focusCities.flatMap((city) => {
  if (city.id === CN_FOCUS_CITY_ORDER[0]) {
    return CN_FOCUS_CITY_ORDER.flatMap((cityId) => {
      const orderedCity = focusCities.find((candidate) => candidate.id === cityId)
      return orderedCity ? [orderedCity] : []
    })
  }
  return CN_FOCUS_CITY_IDS.has(city.id) ? [] : [city]
})
const FOCUS_CITY_ORDER = new Map(orderedFocusCities.map((city, index) => [city.id, index]))

function getFocusRegion(city: City): FocusRegionKey {
  if (EUROPE_LIKE_CITY_IDS.has(city.id) || city.timezone.startsWith('Europe/')) return 'europe'
  if (city.timezone.startsWith('America/')) return 'america'
  if (city.timezone.startsWith('Asia/')) return 'asia'
  return 'asia'
}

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

function getFormattedDateForCityUrl(city: City, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: city.timezone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  const month = Number(get('month'))
  const day = Number(get('day'))
  const year = Number(get('year'))
  const months = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',
  ]
  return Number.isInteger(month) && month >= 1 && month <= 12 && Number.isInteger(day) && Number.isInteger(year)
    ? `${months[month - 1]}-${day}-${year}`
    : getFormattedDateForUrl(date)
}

function formatTemp(value: number | null | undefined, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${value.toFixed(digits)}°C`
}

function formatWuForecastHigh(city: City, highF: number | null) {
  if (typeof highF !== 'number' || !Number.isFinite(highF)) return '--'
  if (city.country === '美国') return `${Math.round(highF)}°F`
  return `${((highF - 32) * 5 / 9).toFixed(1)}°C`
}

function formatTafForecastHigh(city: City, highC: number | null) {
  if (typeof highC !== 'number' || !Number.isFinite(highC)) return '--'
  if (city.country === '美国') return `${Math.round(highC * 9 / 5 + 32)}°F`
  return `${highC.toFixed(0)}°C`
}

function parseTimestampMs(value: string | number | null | undefined) {
  if (value == null) return null
  const ms = typeof value === 'number' ? value * 1000 : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function formatRelativeAge(value: string | number | null | undefined, now = Date.now()) {
  const timestamp = parseTimestampMs(value)
  if (timestamp == null) return '时间未知'
  const ageMinutes = Math.max(0, Math.floor((now - timestamp) / 60_000))
  if (ageMinutes < 1) return '刚刚'
  if (ageMinutes < 60) return `${ageMinutes}分钟前`
  const ageHours = Math.floor(ageMinutes / 60)
  if (ageHours < 24) return `${ageHours}小时前`
  return `${Math.floor(ageHours / 24)}天前`
}

function formatUtcTimestamp(value: string | number | null | undefined) {
  const timestamp = parseTimestampMs(value)
  if (timestamp == null) return '未知'
  return new Date(timestamp).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')
}

function getForecastFreshness(
  source: 'wu' | 'taf',
  sourceTime: string | number | null,
  validToUtc?: string | null,
) {
  const now = Date.now()
  const sourceTimestamp = parseTimestampMs(sourceTime)
  const validToTimestamp = parseTimestampMs(validToUtc)
  if (validToTimestamp != null && validToTimestamp < now) {
    return { label: '已过期', className: 'text-rose-600' }
  }
  if (sourceTimestamp == null) {
    return { label: '时间未知', className: 'text-slate-400' }
  }

  const ageHours = Math.max(0, now - sourceTimestamp) / 3_600_000
  const isWarning = source === 'wu' ? ageHours > 1 : ageHours > 3
  const isStale = source === 'wu' ? ageHours > 3 : ageHours > 12
  return {
    label: formatRelativeAge(sourceTime, now),
    className: isStale ? 'text-rose-600' : isWarning ? 'text-amber-600' : 'text-slate-400',
  }
}

function formatPoints(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return String(Math.round(value * 100))
}

function formatPercent(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return `${Math.round(value)}%`
}

function formatNullableNumber(value: number | null | undefined, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '--'
  return value.toFixed(digits)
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

function parseSqliteDateMs(value: string | null) {
  if (!value) return null
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

function getLocalDateForCity(city: City) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: city.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function getLocalTimeForCity(city: City) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: city.timezone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date())
}

function formatReportWindowMinutes(airportCode: string | null | undefined) {
  const normalizedCode = airportCode?.toUpperCase()
  const rule = normalizedCode ? REPORT_WINDOW_BY_ICAO[normalizedCode] : undefined
  if (!rule) return '--'
  return rule.reportMinutes.map((minute) => `HH:${String(minute).padStart(2, '0')}`).join('/')
}

/* Removed Tomorrow.io next-report display mapping.
  if (direction === 'up') return { label: '上涨', Icon: ArrowUp, className: 'border-rose-200 bg-rose-50 text-rose-700' }
  if (direction === 'down') return { label: '下降', Icon: ArrowDown, className: 'border-sky-200 bg-sky-50 text-sky-700' }
  return { label: '持平', Icon: Minus, className: 'border-slate-200 bg-slate-100 text-slate-700' }
*/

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

type MetarWeatherPresentation = {
  label: string
  Icon: LucideIcon
  className: string
}

/**
 * Choose one primary condition from a METAR. Significant weather always wins
 * over cloud cover, so TSRA is rendered as a thunderstorm rather than BKN.
 */
function getMetarWeatherPresentation(rawText: string | null | undefined): MetarWeatherPresentation {
  const raw = String(rawText ?? '').toUpperCase()

  if (/(?:^|\s)(?:[+-]?|VC)TS(?:RA|SN|GR|GS|PL)?(?:\s|=|$)/.test(raw)) {
    return { label: '雷暴', Icon: CloudLightning, className: 'text-violet-600' }
  }
  if (/(?:^|\s)(?:[+-]?)(?:FZRA|GR|GS|PL|IC)(?:\s|=|$)/.test(raw)) {
    return { label: '冰雹/冻雨', Icon: CloudSnow, className: 'text-sky-600' }
  }
  if (/(?:^|\s)(?:[+-]?)(?:SN|SG)(?:\s|=|$)/.test(raw)) {
    return { label: '降雪', Icon: CloudSnow, className: 'text-sky-600' }
  }
  if (/(?:^|\s)(?:[+-]?)(?:SH)?(?:RA|DZ)(?:\s|=|$)/.test(raw)) {
    return { label: /(?:^|\s)\+/.test(raw) ? '强降雨' : '降雨', Icon: CloudRain, className: 'text-blue-600' }
  }
  if (/(?:^|\s)(?:MI|BC|PR|VC)?FG(?:\s|=|$)/.test(raw)) {
    return { label: '雾', Icon: CloudFog, className: 'text-slate-500' }
  }
  if (/(?:^|\s)(?:BR|HZ|FU|VA|DU|SA|SS|DS)(?:\s|=|$)/.test(raw)) {
    return { label: '能见度受限', Icon: Wind, className: 'text-amber-600' }
  }
  if (/(?:^|\s)(?:OVC|VV)\d{3}|(?:^|\s)(?:OVC|VV)(?:\s|=|$)/.test(raw)) {
    return { label: '阴天', Icon: Cloud, className: 'text-slate-600' }
  }
  if (/(?:^|\s)BKN\d{3}(?:\s|=|$)/.test(raw)) {
    return { label: '多云', Icon: Cloud, className: 'text-slate-500' }
  }
  if (/(?:^|\s)SCT\d{3}(?:\s|=|$)/.test(raw)) {
    return { label: '晴间多云', Icon: CloudSun, className: 'text-amber-500' }
  }
  if (/(?:^|\s)FEW\d{3}(?:\s|=|$)/.test(raw)) {
    return { label: '少云', Icon: CloudSun, className: 'text-amber-500' }
  }
  if (/(?:^|\s)(?:CAVOK|SKC|NSC|NCD)(?:\s|=|$)/.test(raw)) {
    return { label: '晴朗', Icon: Sun, className: 'text-amber-500' }
  }

  return { label: '天气未解析', Icon: Cloud, className: 'text-slate-400' }
}

function getZonedDateTimeMs(localDateTime: string, timeZone: string) {
  const match = localDateTime.replace(' ', 'T').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
  if (!match) return null

  const [, year, month, day, hour, minute] = match
  const expectedUtcMs = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute))
  let timestamp = expectedUtcMs

  // Intl has no direct "parse in this IANA time zone" API.  Convert the
  // formatted local parts back to UTC and iteratively correct the offset;
  // 07:00 and 19:00 avoid DST's ambiguous hour.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(timestamp))
    const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    const actualLocalAsUtcMs = Date.UTC(
      Number(value.year),
      Number(value.month) - 1,
      Number(value.day),
      Number(value.hour),
      Number(value.minute),
    )
    const corrected = timestamp + expectedUtcMs - actualLocalAsUtcMs
    if (corrected === timestamp) return timestamp
    timestamp = corrected
  }

  return timestamp
}

function getObservationTimestamp(row: GeovisObservation, timeZone = 'Asia/Shanghai') {
  if (row.observedAtMs) return row.observedAtMs
  if (row.observedAtLocal) {
    const localMs = getZonedDateTimeMs(row.observedAtLocal, timeZone)
    if (localMs !== null) return localMs
  }
  return row.createdAtMs ?? 0
}

function getLocalHourFromValue(value: string | null | undefined) {
  if (!value) return null
  const match = value.replace(' ', 'T').match(/T(\d{2}):/)
  if (!match) return null
  const hour = Number(match[1])
  return Number.isFinite(hour) ? hour : null
}

function filterGeovisRowsByDateWindow(rows: GeovisObservation[], localDate: string | null, timeZone: string) {
  const domain = getQWeatherChartDomain(localDate, timeZone)
  return rows.filter((row) => {
    if (localDate) {
      const normalized = (row.observedAtLocal || '').replace(' ', 'T')
      if (normalized) {
        if (!normalized.startsWith(localDate)) return false
        const hour = Number(normalized.slice(11, 13))
        return Number.isFinite(hour) && hour >= 7 && hour <= 19
      }
    }

    const timestamp = getObservationTimestamp(row, timeZone)
    if (timestamp && domain) {
      return isWithinDomain(timestamp, domain)
    }

    const hour = getLocalHourFromValue(row.observedAtLocal)
    return hour !== null && hour >= 7 && hour <= 19
  })
}

function filterHourlyForecastRowsByDate(rows: QWeatherHourlyForecast[], localDate: string | null) {
  if (!localDate) return rows
  return rows.filter((row) => {
    const normalized = row.fxTimeLocal.replace(' ', 'T')
    if (!normalized.startsWith(localDate)) return false
    const hour = Number(normalized.slice(11, 13))
    return Number.isFinite(hour) && hour >= 7 && hour <= 19
  })
}

function filterMetarRowsByDateWindow(rows: MetarRow[], localDate: string | null) {
  return rows.filter((row) => {
    if (localDate) {
      const normalized = row.observed_at_local.replace(' ', 'T')
      if (!normalized.startsWith(localDate)) return false
    }
    const hour = getLocalHourFromValue(row.observed_at_local)
    return hour !== null && hour >= 7 && hour <= 19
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
  const latestBatch = [...batches]
    .sort((left, right) => getBatchVersionTimeMs(left) - getBatchVersionTimeMs(right))
    .reverse()
    .find((batch) => filterHourlyForecastRowsByDate(batch.rows, localDate).length >= 2)
  const specs = [
    { key: 'latest', batch: latestBatch, label: '和风24H', color: '#e11d48' },
    { hour: 8, label: '08点版', color: '#eab308' },
    { hour: 9, label: '09点版', color: '#0ea5e9' },
    { hour: 10, label: '10点版', color: '#8b5cf6' },
  ]
  return specs.flatMap((spec) => {
    const batch = 'batch' in spec ? spec.batch : pickFirstForecastBatchAtOrAfterHour(batches, spec.hour)
    const versionKey = batch ? batch.updateTimeUtc || batch.requestTimeUtc : null
    if (!batch || !versionKey) return []
    const rows = filterHourlyForecastRowsByDate(batch.rows, localDate)
    if (rows.length < 2) return []
    return [
      {
        key: 'key' in spec ? `qweather-${spec.key}` : `qweather-${spec.hour}`,
        label: spec.label,
        color: spec.color,
        rows,
      },
    ]
  })
}

function buildSeniverseForecastOverlays(batches: QWeatherHourlyForecastBatch[], localDate: string | null) {
  if (!localDate) return []
  const latestBatch = [...batches]
    .sort((left, right) => getBatchVersionTimeMs(left) - getBatchVersionTimeMs(right))
    .reverse()
    .find((batch) => filterHourlyForecastRowsByDate(batch.rows, localDate).length >= 2)
  const specs = [
    { key: 'latest', batch: latestBatch, label: '心知24H', color: '#7c3aed' },
    { hour: 8, label: '心知08版', color: '#06b6d4' },
  ]
  return specs.flatMap((spec) => {
    const batch = 'batch' in spec ? spec.batch : pickFirstForecastBatchAtOrAfterHour(batches, spec.hour)
    const versionKey = batch ? batch.payloadHash || batch.updateTimeUtc || batch.requestTimeUtc : null
    if (!batch || !versionKey) return []
    const rows = filterHourlyForecastRowsByDate(batch.rows, localDate)
    if (rows.length < 2) return []
    return [
      {
        key: 'key' in spec ? `seniverse-${spec.key}` : `seniverse-${spec.hour}`,
        label: spec.label,
        color: spec.color,
        rows,
      },
    ]
  })
}

function getObservationTimeLabel(row: GeovisObservation, timeZone: string) {
  const timestamp = getObservationTimestamp(row, timeZone)
  if (timestamp) return formatTimestampLabel(timestamp, timeZone)

  const raw = row.observedAtLocal || row.createdAt
  const match = raw.match(/(?:T|\s|^)(\d{2}):(\d{2})(?::(\d{2}))?/)
  return match ? `${match[1]}:${match[2]}` : '--'
}

function getWeatherMarkerLabel(row: GeovisObservation) {
  return row.weatherText || (row.weatherCode ? `code ${row.weatherCode}` : '天气')
}

function getWeatherMarkerSignature(row: GeovisObservation) {
  return [row.weatherText || '', row.weatherCode || '', row.windDesc || '', row.windSpeedDesc || ''].join('|')
}

function getForecastTimestamp(row: QWeatherHourlyForecast) {
  return row.fxTimeMs ?? parseSqliteDateMs(row.fxTimeUtc) ?? 0
}

function getMetarTimestamp(row: MetarRow) {
  return parseSqliteDateMs(row.observed_at_utc) ?? parseSqliteDateMs(row.observed_at_local) ?? 0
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

function formatTimestampLabel(timestamp: number, timeZone = 'Asia/Shanghai') {
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    timeZone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatOptionalNumber(value: number | null | undefined, suffix: string, digits = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-'
  return `${value.toFixed(digits)}${suffix}`
}

function formatPayloadJson(value: string | null | undefined) {
  if (!value) return '-'
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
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

function getQWeatherChartDomain(localDate: string | null, timeZone: string) {
  if (!localDate) return null
  const start = getZonedDateTimeMs(`${localDate}T07:00`, timeZone)
  const end = getZonedDateTimeMs(`${localDate}T19:00`, timeZone)
  if (start === null || end === null) return null
  return { start, end }
}

function buildFixedHourlyTicks(domain: { start: number; end: number } | null) {
  if (!domain) return null
  const ticks: number[] = []
  for (let timestamp = domain.start; timestamp <= domain.end; timestamp += 60 * 60 * 1000) {
    ticks.push(timestamp)
  }
  return ticks
}

function isWithinDomain(timestamp: number, domain: { start: number; end: number } | null) {
  if (!domain) return true
  return timestamp >= domain.start && timestamp <= domain.end
}

function GeovisTemperatureChart({
  rows,
  gNowRows,
  forecastRows,
  forecastOverlays,
  metarRows,
  range,
  localDate,
  timeZone,
}: {
  rows: GeovisObservation[]
  gNowRows?: GeovisObservation[]
  forecastRows?: QWeatherHourlyForecast[]
  forecastOverlays?: QWeatherForecastOverlay[]
  metarRows?: MetarRow[]
  range: GeovisRange
  localDate?: string | null
  timeZone: string
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const [hoveredForecastIndex, setHoveredForecastIndex] = useState<number | null>(null)
  const [hiddenSeriesKeys, setHiddenSeriesKeys] = useState<string[]>(DEFAULT_HIDDEN_GEOVIS_SERIES_KEYS)
  const width = 1200
  const height = 340
  const padding = { left: 24, right: 58, top: 22, bottom: 58 }
  const isSeriesVisible = (key: string) => !hiddenSeriesKeys.includes(key)
  const toggleSeries = (key: string) => {
    setHiddenSeriesKeys((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]))
  }
  const ordered = [...rows]
    .sort((left, right) => getObservationTimestamp(left, timeZone) - getObservationTimestamp(right, timeZone))
    .filter((row) => typeof row.tempC === 'number' && Number.isFinite(row.tempC))
  const orderedGNow = [...(gNowRows ?? [])]
    .sort((left, right) => getObservationTimestamp(left, timeZone) - getObservationTimestamp(right, timeZone))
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
  const fixedDomain = range === 'day' ? getQWeatherChartDomain(localDate ?? null, timeZone) : null
  const visibleOrdered = isSeriesVisible('qweather-now') ? ordered.filter((row) => isWithinDomain(getObservationTimestamp(row, timeZone), fixedDomain)) : []
  const visibleOrderedGNow = isSeriesVisible('geovis-now') ? orderedGNow.filter((row) => isWithinDomain(getObservationTimestamp(row, timeZone), fixedDomain)) : []
  const visibleOrderedForecast = isSeriesVisible('qweather-latest') ? orderedForecast.filter((row) => isWithinDomain(getForecastTimestamp(row), fixedDomain)) : []
  const visibleOrderedForecastOverlays = orderedForecastOverlays
    .filter((overlay) => isSeriesVisible(overlay.key))
    .map((overlay) => ({
      ...overlay,
      points: overlay.points.filter((row) => isWithinDomain(getForecastTimestamp(row), fixedDomain)),
    }))
    .filter((overlay) => overlay.points.length >= 2)
  const visibleOrderedMetar = isSeriesVisible('metar') ? orderedMetar.filter((row) => isWithinDomain(getMetarTimestamp(row), fixedDomain)) : []

  const hasAvailableSeries = ordered.length >= 2 || orderedGNow.length >= 2 || orderedForecast.length >= 2 || orderedForecastOverlays.length > 0 || orderedMetar.length >= 2
  const hasVisibleSeries = visibleOrdered.length >= 2 || visibleOrderedGNow.length >= 2 || visibleOrderedForecast.length >= 2 || visibleOrderedForecastOverlays.length > 0 || visibleOrderedMetar.length >= 2

  if (!hasAvailableSeries) {
    return (
      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
        温度可绘制点不足。
      </div>
    )
  }

  const legendItems = [
    { key: 'qweather-now', label: '和风实况', color: '#0f9488', available: ordered.length >= 2 },
    { key: 'geovis-now', label: 'G-NOW', color: '#334155', available: orderedGNow.length >= 2 },
    { key: 'metar', label: 'METAR', color: '#f97316', available: orderedMetar.length >= 2 },
    { key: 'qweather-latest', label: '和风24H', color: '#e11d48', available: orderedForecast.length >= 2 },
    ...orderedForecastOverlays.map((overlay) => ({
      key: overlay.key,
      label: overlay.label,
      color: overlay.color,
      available: overlay.points.length >= 2,
    })),
  ].filter((item) => item.available)

  if (!hasVisibleSeries) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-700">
          {legendItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => toggleSeries(item.key)}
              className="inline-flex items-center gap-1 rounded border border-slate-100 bg-slate-50 px-2 py-1 text-xs text-slate-400 line-through"
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
              {item.label}
            </button>
          ))}
        </div>
        <div className="mt-3 rounded border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
          已隐藏全部曲线。
        </div>
      </div>
    )
  }

  const values = [
    ...visibleOrdered.map((row) => row.tempC as number),
    ...visibleOrderedGNow.map((row) => row.tempC as number),
    ...visibleOrderedForecast.map((row) => row.tempC as number),
    ...visibleOrderedForecastOverlays.flatMap((overlay) => overlay.points.map((row) => row.tempC as number)),
    ...visibleOrderedMetar.map((row) => row.temp_c as number),
  ]
  const minRaw = Math.min(...values)
  const maxRaw = Math.max(...values)
  const minValue = Math.floor((minRaw - 0.4) * 2) / 2
  const maxValue = Math.ceil((maxRaw + 0.4) * 2) / 2
  const tempRange = Math.max(maxValue - minValue, 1)
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom
  const timestamps = [
      ...visibleOrdered.map((row) => getObservationTimestamp(row, timeZone)),
      ...visibleOrderedGNow.map((row) => getObservationTimestamp(row, timeZone)),
    ...visibleOrderedForecast.map(getForecastTimestamp),
    ...visibleOrderedForecastOverlays.flatMap((overlay) => overlay.points.map(getForecastTimestamp)),
    ...visibleOrderedMetar.map(getMetarTimestamp),
  ]
  const minTimestamp = fixedDomain?.start ?? Math.min(...timestamps)
  const maxTimestamp = fixedDomain?.end ?? Math.max(...timestamps)
  const timeRange = Math.max(maxTimestamp - minTimestamp, 1)
  const xForTimestamp = (timestamp: number) => padding.left + ((timestamp - minTimestamp) / timeRange) * plotWidth
  const yFor = (value: number) => padding.top + plotHeight - ((value - minValue) / tempRange) * plotHeight
  const positions = visibleOrdered.map((row, index) => ({
    row,
    x: xForTimestamp(getObservationTimestamp(row, timeZone)),
    y: yFor(row.tempC as number),
    value: row.tempC as number,
  }))
  const gNowPositions = visibleOrderedGNow.map((row) => ({
    row,
    x: xForTimestamp(getObservationTimestamp(row, timeZone)),
    y: yFor(row.tempC as number),
    value: row.tempC as number,
  }))
  const forecastPositions = visibleOrderedForecast.map((row) => ({
    row,
    x: xForTimestamp(getForecastTimestamp(row)),
    y: yFor(row.tempC as number),
    value: row.tempC as number,
  }))
  const forecastOverlayPositions = visibleOrderedForecastOverlays.map((overlay) => ({
    ...overlay,
    positions: overlay.points.map((row) => ({
      row,
      x: xForTimestamp(getForecastTimestamp(row)),
      y: yFor(row.tempC as number),
      value: row.tempC as number,
    })),
  })).filter((overlay) => overlay.positions.length >= 2)
  const forecastOverlayValueLabels = forecastOverlayPositions.flatMap((overlay, overlayIndex) => {
    const firstPoint = overlay.positions[0]
    const peakValue = Math.max(...overlay.positions.map((point) => point.value))
    const peakPoint = overlay.positions.find((point) => point.value === peakValue)
    const labels = peakPoint
      ? [
          {
            key: `${overlay.key}-peak`,
            color: overlay.color,
            x: peakPoint.x,
            y: Math.max(12, peakPoint.y - 9 - (overlayIndex % 3) * 13),
            value: peakPoint.value,
          },
        ]
      : []
    if ((overlay.key === 'qweather-latest' || overlay.key === 'seniverse-latest') && firstPoint && firstPoint !== peakPoint) {
      labels.push({
        key: `${overlay.key}-first`,
        color: overlay.color,
        x: firstPoint.x,
        y: Math.max(12, firstPoint.y - 9 - ((overlayIndex + 1) % 3) * 13),
        value: firstPoint.value,
      })
    }
    return labels
  })
  const metarPositions = visibleOrderedMetar.map((row) => ({
    row,
    x: xForTimestamp(getMetarTimestamp(row)),
    y: yFor(row.temp_c as number),
    value: row.temp_c as number,
  }))
  const path = positions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const gNowPath = gNowPositions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const forecastPath = forecastPositions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const metarPath = metarPositions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
  const forecastPeakValue = forecastPositions.length ? Math.max(...forecastPositions.map((point) => point.value)) : null
  const forecastPeakIndex = forecastPeakValue === null ? -1 : forecastPositions.findIndex((point) => point.value === forecastPeakValue)
  const forecastPeakPoint = forecastPeakIndex >= 0 ? forecastPositions[forecastPeakIndex] : null
  const forecastFirstPoint = forecastPositions[0] ?? null
  const minValueIndex = positions.findIndex((point) => point.value === minRaw)
  const maxValueIndex = positions.findIndex((point) => point.value === maxRaw)
  const axisTicks = Array.from({ length: 6 }, (_, index) => minValue + (tempRange / 5) * index)
  const xTickValues = buildFixedHourlyTicks(fixedDomain) ?? buildTimeTicksFromTimestamps(timestamps, range)
  const xTicks = xTickValues.map((timestamp) => ({
    timestamp,
    x: xForTimestamp(timestamp),
  }))
  const weatherMarkers = visibleOrdered.reduce<Array<{ row: GeovisObservation; timestamp: number; x: number; label: string }>>((markers, row) => {
    const signature = getWeatherMarkerSignature(row)
    const previous = markers.at(-1)?.row
    if (previous && getWeatherMarkerSignature(previous) === signature) return markers
    const timestamp = getObservationTimestamp(row, timeZone)
    if (!timestamp || timestamp < minTimestamp || timestamp > maxTimestamp) return markers
    markers.push({
      row,
      timestamp,
      x: xForTimestamp(timestamp),
      label: getWeatherMarkerLabel(row),
    })
    return markers
  }, [])
  const weatherMarkerLayout = weatherMarkers.reduce<Array<{ marker: (typeof weatherMarkers)[number]; x: number; labelWidth: number }>>((items, marker) => {
    const labelWidth = Math.max(28, marker.label.length * 12 + 12)
    const previous = items.at(-1)
    let x = marker.x
    if (previous) {
      const minGap = previous.labelWidth / 2 + labelWidth / 2 + 6
      if (x - previous.x < minGap) {
        x = previous.x + minGap
      }
    }
    x = Math.min(Math.max(x, padding.left + labelWidth / 2), width - padding.right - labelWidth / 2)
    items.push({ marker, x, labelWidth })
    return items
  }, [])
  const hoveredPoint = hoveredIndex === null ? null : positions[hoveredIndex] ?? null
  const hoveredForecastPoint = hoveredForecastIndex === null ? null : forecastPositions[hoveredForecastIndex] ?? null
  const activeTooltipPoint = hoveredForecastPoint ?? hoveredPoint
  const tooltipWidth = 260
  const tooltipHeight = hoveredPoint ? 164 : 118
  const tooltipX = activeTooltipPoint ? Math.min(Math.max(activeTooltipPoint.x + 14, 8), width - tooltipWidth - 8) : 0
  const tooltipY = activeTooltipPoint ? Math.min(Math.max(activeTooltipPoint.y - tooltipHeight / 2, 8), height - padding.bottom - tooltipHeight - 6) : 0

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="mb-2 flex items-center justify-between text-xs">
        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-700">
          {legendItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => toggleSeries(item.key)}
              className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs ${
                isSeriesVisible(item.key)
                  ? 'border-slate-200 bg-white text-slate-800 shadow-sm'
                  : 'border-slate-100 bg-slate-50 text-slate-400 line-through'
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
              {item.label}
            </button>
          ))}
        </div>
        <div className="font-mono text-slate-500">
          {minValue.toFixed(1)}°C - {maxValue.toFixed(1)}°C
        </div>
      </div>
      <div>
        <div className="w-full">
          <svg viewBox={`0 0 ${width} ${height}`} className="h-[340px] w-full overflow-visible">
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
            {forecastOverlayPositions.map((overlay) => {
              const overlayPath = overlay.positions.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ')
              return <path key={overlay.key} d={overlayPath} fill="none" stroke={overlay.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="4 5" opacity="0.82" />
            })}
            {forecastOverlayValueLabels.map((peak) => (
              <g key={peak.key}>
                <text
                  x={peak.x}
                  y={peak.y}
                  textAnchor="middle"
                  className="text-[10px] font-semibold"
                  fill="white"
                  stroke="white"
                  strokeWidth="3"
                  paintOrder="stroke"
                >
                  {peak.value.toFixed(1)}
                </text>
                <text
                  x={peak.x}
                  y={peak.y}
                  textAnchor="middle"
                  className="text-[10px] font-semibold"
                  fill={peak.color}
                >
                  {peak.value.toFixed(1)}
                </text>
              </g>
            ))}
            {forecastPath ? <path d={forecastPath} fill="none" stroke="#e11d48" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="6 5" /> : null}
            {forecastFirstPoint && forecastFirstPoint !== forecastPeakPoint ? (
              <text
                x={forecastFirstPoint.x}
                y={Math.max(12, forecastFirstPoint.y - 9)}
                textAnchor="middle"
                className="fill-rose-600 text-[10px] font-semibold"
              >
                {forecastFirstPoint.value.toFixed(1)}
              </text>
            ) : null}
            {forecastPeakPoint ? (
              <text
                x={forecastPeakPoint.x}
                y={Math.max(12, forecastPeakPoint.y - 9)}
                textAnchor="middle"
                className="fill-slate-700 text-[10px] font-semibold"
              >
                {forecastPeakPoint.value.toFixed(1)}
              </text>
            ) : null}
            {metarPath ? <path d={metarPath} fill="none" stroke="#f97316" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.95" /> : null}
            {gNowPath ? <path d={gNowPath} fill="none" stroke="#334155" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="3 4" /> : null}
            {path ? <path d={path} fill="none" stroke="#0f9488" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /> : null}
            {gNowPositions.map((point, index) => (
              <circle key={`gnow-${point.row.id}-${index}`} cx={point.x} cy={point.y} r={3} fill="#334155" />
            ))}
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
              return (
                <g key={`x-${tick.timestamp}`}>
                  <line x1={tick.x} x2={tick.x} y1={height - padding.bottom + 6} y2={height - padding.bottom + 11} stroke="rgba(148,163,184,0.55)" />
                  <text x={tick.x} y={height - 12} textAnchor="middle" className="fill-slate-500 text-[10px]">
                    {formatTimestampLabel(tick.timestamp, timeZone)}
                  </text>
                </g>
              )
            })}
            {isSeriesVisible('qweather-now')
              ? weatherMarkerLayout.map(({ marker, x, labelWidth }) => {
                  const y = height - 42
                  return (
                    <g key={`weather-marker-${marker.timestamp}`}>
                      <line x1={marker.x} x2={marker.x} y1={height - padding.bottom} y2={y - 13} stroke="rgba(15,148,136,0.28)" strokeDasharray="2 3" />
                      <rect
                        x={x - labelWidth / 2}
                        y={y - 14}
                        width={labelWidth}
                        height={18}
                        rx={5}
                        fill="rgba(240,253,250,0.95)"
                        stroke="rgba(20,184,166,0.36)"
                      />
                      <text x={x} y={y - 1} textAnchor="middle" className="fill-slate-700 text-[10px] font-semibold">
                        {marker.label}
                      </text>
                    </g>
                  )
                })
              : null}
            {activeTooltipPoint ? (
              <g pointerEvents="none">
                <line x1={activeTooltipPoint.x} x2={activeTooltipPoint.x} y1={padding.top} y2={height - padding.bottom} stroke="rgba(71,85,105,0.45)" />
                <line x1={padding.left} x2={width - padding.right} y1={activeTooltipPoint.y} y2={activeTooltipPoint.y} stroke="rgba(71,85,105,0.28)" strokeDasharray="4 4" />
                <rect x={tooltipX} y={tooltipY} width={tooltipWidth} height={tooltipHeight} rx="7" fill="white" stroke="rgba(148,163,184,0.55)" />
                <text x={tooltipX + 12} y={tooltipY + 22} className="fill-slate-500 text-[12px] font-mono">
                  {hoveredForecastPoint ? formatTimestampLabel(getForecastTimestamp(hoveredForecastPoint.row), timeZone) : hoveredPoint ? getObservationTimeLabel(hoveredPoint.row, timeZone) : '--'}
                </text>
                <text x={tooltipX + 12} y={tooltipY + 44} className="fill-slate-950 text-[12px] font-semibold">
                  {hoveredForecastPoint ? '● 和风24H' : '● 和风实况'}
                </text>
                <text x={tooltipX + tooltipWidth - 54} y={tooltipY + 44} className="fill-slate-950 text-[12px] font-bold">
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
                {hoveredPoint ? (
                  <>
                    <text x={tooltipX + 12} y={tooltipY + 104} className="fill-slate-600 text-[11px]">
                      体感 {formatOptionalNumber(hoveredPoint.row.realTempC, '°C')} · 湿度 {formatOptionalNumber(hoveredPoint.row.rhPct, '%')}
                    </text>
                    <text x={tooltipX + 12} y={tooltipY + 122} className="fill-slate-600 text-[11px]">
                      露点 {formatOptionalNumber(hoveredPoint.row.dewpointC, '°C')} · 温差 {formatOptionalNumber(hoveredPoint.row.spreadC, '°C', 1)}
                    </text>
                    <text x={tooltipX + 12} y={tooltipY + 140} className="fill-slate-600 text-[11px]">
                      降水 {formatOptionalNumber(hoveredPoint.row.precip1hMm, 'mm', 1)} · 云量 {formatOptionalNumber(hoveredPoint.row.cloudCoverPct, '%')}
                    </text>
                    <text x={tooltipX + 12} y={tooltipY + 158} className="fill-slate-600 text-[11px]">
                      能见 {formatOptionalNumber(hoveredPoint.row.visibilityM == null ? null : hoveredPoint.row.visibilityM / 1000, 'km', 1)} · 气压 {formatOptionalNumber(hoveredPoint.row.pressureHpa, 'hPa')}
                    </text>
                  </>
                ) : null}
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
  gNowRows,
  forecastRows,
  forecastOverlays,
  metarRows,
  range,
  localDate,
  timeZone,
}: {
  rows: GeovisObservation[]
  gNowRows?: GeovisObservation[]
  forecastRows?: QWeatherHourlyForecast[]
  forecastOverlays?: QWeatherForecastOverlay[]
  metarRows?: MetarRow[]
  range: GeovisRange
  localDate?: string | null
  timeZone: string
}) {
  return (
    <GeovisTemperatureChart
      rows={rows}
      gNowRows={gNowRows}
      forecastRows={range === 'day' ? forecastRows : []}
      forecastOverlays={forecastOverlays}
      metarRows={metarRows}
      range={range}
      localDate={localDate}
      timeZone={timeZone}
    />
  )
}

async function loadCityState(city: City, dateSlug: string): Promise<FocusCityState> {
  const localDate = getLocalDateForCity(city)
  const marketDateSlug = getFormattedDateForCityUrl(city)
  const cityKey = city.airportCode?.trim().toUpperCase() ?? ''
  const [metarResponse, marketResponse, remarkResponse, wuForecastResponse, tafForecastResponse, modelInferenceResponse] = await Promise.all([
    fetch(`/api/weather-analysis/metar?cityId=${city.id}`, { cache: 'no-store' }),
    fetch(`/api/weather-analysis/market-rankings?date=${marketDateSlug}&cityId=${city.id}`, { cache: 'no-store' }),
    cityKey
      ? fetch(`/api/weather-cities/daily-remark?${new URLSearchParams({ cityKey, date: localDate }).toString()}`, { cache: 'no-store' })
      : Promise.resolve(null),
    fetch(`/api/focus-weather/wu-forecast?cityId=${city.id}`, { cache: 'no-store' }),
    fetch(`/api/focus-weather/taf-forecast?cityId=${city.id}`, { cache: 'no-store' }),
    hasTrainedWeatherModel(city.airportCode)
      ? fetch(`/api/weather-analysis/model-inferences?cityId=${city.id}`, { cache: 'no-store' })
      : Promise.resolve(null),
  ])

  const [metarResult, marketResult, remarkResult, wuForecastResult, tafForecastResult, modelInferenceResult] = await Promise.all([
    readJsonResponse<MetarResponse>(metarResponse, 'METAR', { success: false, rows: [] }),
    readJsonResponse<MarketResponse>(marketResponse, 'Polymarket', { success: false, dateSlug, cards: [] }),
    remarkResponse
      ? readJsonResponse<DailyRemarkResponse>(remarkResponse, 'Remark', { success: false, dailyRemark: null })
      : Promise.resolve({ payload: { success: true, dailyRemark: null } as DailyRemarkResponse, error: null }),
    readJsonResponse<WuForecastResponse>(wuForecastResponse, 'WU预报', { success: false, forecast: null }),
    readJsonResponse<TafForecastResponse>(tafForecastResponse, 'TAF预报', { success: false, forecast: null }),
    modelInferenceResponse?.ok
      ? readJsonResponse<WeatherModelInferenceResponse>(modelInferenceResponse, '模型推理', { success: false, rows: [] })
      : Promise.resolve({ payload: null, error: null }),
  ])
  const metarPayload = metarResult.payload
  const marketPayload = marketResult.payload
  const remarkPayload = remarkResult.payload
  const wuForecastPayload = wuForecastResult.payload
  const tafForecastPayload = tafForecastResult.payload
  const modelInferencePayload = modelInferenceResult.payload
  const latestModelInference = modelInferencePayload?.configured
    ? (modelInferencePayload.rows ?? []).find((row) => row.status === 'succeeded' && typeof row.predictedTmaxC === 'number' && Number.isFinite(row.predictedTmaxC)) ?? null
    : null

  const errors: string[] = []
  errors.push(...[
    metarResult.error,
    marketResult.error,
    remarkResult.error,
    wuForecastResult.error,
    tafForecastResult.error,
    modelInferenceResult.error,
  ].filter((error): error is string => Boolean(error)))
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
  if (remarkResponse && (!remarkResponse.ok || !remarkPayload.success)) {
    errors.push(remarkPayload.detail || remarkPayload.error || 'Remark 加载失败')
  }

  return {
    city,
    loading: false,
    error: errors.length ? errors.join(' / ') : null,
    dailyRemark: remarkPayload.dailyRemark ?? null,
    metarRows: metarPayload.rows ?? [],
    amscRunwayRows: [],
    amscRunwaySeries: [],
    amscRunwayPositionSeries: [],
    amscRunwaySummaries: [],
    amscSnapshot: null,
    marketCard,
    wuForecastHighF: wuForecastResponse.ok && wuForecastPayload.success ? wuForecastPayload.forecast?.highF ?? null : null,
    wuForecastTargetLocalDate: wuForecastResponse.ok && wuForecastPayload.success ? wuForecastPayload.forecast?.targetLocalDate ?? null : null,
    wuForecastUpdatedAtUtc: wuForecastResponse.ok && wuForecastPayload.success ? wuForecastPayload.forecast?.collectedAtUtc ?? null : null,
    tafForecastHighC: tafForecastResponse.ok && tafForecastPayload.success ? tafForecastPayload.forecast?.highC ?? null : null,
    tafForecastHighAtUtc: tafForecastResponse.ok && tafForecastPayload.success ? tafForecastPayload.forecast?.highAtUtc ?? null : null,
    tafForecastIssueTimeUtc: tafForecastResponse.ok && tafForecastPayload.success ? tafForecastPayload.forecast?.issueTimeUtc ?? null : null,
    tafForecastValidFromUtc: tafForecastResponse.ok && tafForecastPayload.success ? tafForecastPayload.forecast?.validFromUtc ?? null : null,
    tafForecastValidToUtc: tafForecastResponse.ok && tafForecastPayload.success ? tafForecastPayload.forecast?.validToUtc ?? null : null,
    modelForecastTmaxC: latestModelInference?.predictedTmaxC ?? null,
    modelFusionTmaxC: latestModelInference?.fusionPredictionC ?? null,
    modelMetarTmaxC: latestModelInference?.metarPredictionC ?? null,
    modelForecastTriggeredAtUtc: latestModelInference?.triggerAtUtc ?? null,
    modelForecastRoute: latestModelInference?.predictionRoute ?? null,
    updatedAt: new Date().toISOString(),
  }
}

function LatestMetarPanel({ rows }: { rows: MetarRow[] }) {
  const latestRows = Array.from({ length: 3 }, (_, index) => rows[index] ?? null)

  return (
    <aside className="grid h-full grid-rows-3 divide-y divide-slate-100 border-r border-slate-100 bg-slate-50/70">
      {latestRows.map((metar, index) => {
          const weather = getMetarWeatherPresentation(metar?.raw_text)
          const WeatherIcon = weather.Icon
          return (
            <div key={metar ? `${metar.observed_at_utc}:${metar.raw_text}` : `empty-${index}`} className="flex min-w-0 items-center gap-2 px-5 py-1" title={metar?.raw_text || '暂无对应的 METAR 报文'}>
              <WeatherIcon size={19} strokeWidth={2.1} className={`shrink-0 ${weather.className}`} aria-hidden="true" />
              <div className="min-w-0 leading-tight">
                <div className="font-mono text-xs font-bold tabular-nums text-slate-700">{formatTime(metar?.observed_at_local)}</div>
                <div className="truncate text-[11px] font-semibold text-slate-400">{metar ? weather.label : '暂无 METAR'}</div>
              </div>
              <div className="ml-auto shrink-0 font-mono text-sm font-bold tabular-nums text-slate-900">{formatTemp(metar?.temp_c)}</div>
            </div>
          )
        })}
    </aside>
  )
}

function MarketRow({ market }: { market: MarketRank }) {
  return (
    <div className="grid min-h-[48px] grid-cols-[minmax(96px,1fr)_58px_58px] items-center gap-3 px-6 py-1 sm:px-8">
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

function getAmscTimestamp(row: AmscRunwayRow | AmscRunwaySnapshotPoint) {
  return row.observedAtMs ?? parseSqliteDateMs(row.observedAtUtc) ?? 0
}

function getAmscTodayDomain() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const lookup = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const localDate = `${lookup.year}-${lookup.month}-${lookup.day}`
  const start = Date.parse(`${localDate}T07:00:00+08:00`)
  const eveningEnd = Date.parse(`${localDate}T18:00:00+08:00`)
  const now = new Date()
  now.setMinutes(0, 0, 0)
  now.setHours(now.getHours() + 1)
  const end = Math.max(now.getTime(), Number.isFinite(eveningEnd) ? eveningEnd : 0)
  if (!Number.isFinite(start)) return null
  return {
    start,
    end: Math.max(end, start + 60 * 60 * 1000),
  }
}

function alignTimestampUp(timestamp: number, intervalMs: number) {
  return Math.ceil(timestamp / intervalMs) * intervalMs
}

function buildAmscTimeTicks(domain: { start: number; end: number }, range: AmscRunwayRange) {
  const spanMs = Math.max(domain.end - domain.start, 1)
  const intervalMs = range === 'day'
    ? spanMs <= 4 * 60 * 60 * 1000
      ? 15 * 60 * 1000
      : spanMs <= 8 * 60 * 60 * 1000
        ? 30 * 60 * 1000
        : 60 * 60 * 1000
    : range === '4h'
      ? 30 * 60 * 1000
      : 15 * 60 * 1000
  const firstTick = alignTimestampUp(domain.start, intervalMs)
  const ticks: number[] = []
  for (let timestamp = firstTick; timestamp <= domain.end; timestamp += intervalMs) {
    ticks.push(timestamp)
  }
  return ticks.length ? ticks : [domain.start, domain.end]
}

function getAmscChartDomain(range: AmscRunwayRange, latestTimestamp: number, fallbackMin: number, fallbackMax: number) {
  if (range === 'day') {
    return getAmscTodayDomain() ?? { start: fallbackMin, end: fallbackMax }
  }
  const hours = range === '4h' ? 4 : 2
  const reference = Math.max(latestTimestamp > 0 ? latestTimestamp : fallbackMax, Date.now())
  const futurePaddingMs = range === '2h' ? 20 * 60 * 1000 : 60 * 60 * 1000
  const end = reference + futurePaddingMs
  const start = reference - hours * 60 * 60 * 1000
  return {
    start,
    end: Math.max(end, start + 60 * 1000),
  }
}

function buildAmscTemperatureScale(values: number[], compact = false) {
  if (!values.length) {
    return {
      minValue: 25,
      maxValue: 30,
      ticks: [25, 26, 27, 28, 29, 30],
    }
  }

  const rawMin = Math.min(...values)
  const rawMax = Math.max(...values)
  if (compact) {
    const minValue = Math.floor(rawMin * 2) / 2 - 0.5
    const maxValue = Math.max(Math.ceil(rawMax * 2) / 2 + 1, minValue + 2.5)
    const tickCount = Math.round((maxValue - minValue) * 2) + 1
    return {
      minValue,
      maxValue,
      ticks: Array.from({ length: tickCount }, (_, index) => minValue + index * 0.5),
    }
  }

  const minValue = Math.floor(rawMin) - 1
  const maxValue = Math.max(Math.ceil(rawMax) + 6, minValue + 3)

  return {
    minValue,
    maxValue,
    ticks: Array.from({ length: maxValue - minValue + 1 }, (_, index) => minValue + index),
  }
}

function getAmscRateStyle(ratePerMinute: number) {
  if (ratePerMinute >= 0.08) return { stroke: '#dc2626', width: 5.2, opacity: 1 }
  if (ratePerMinute >= 0.04) return { stroke: '#f97316', width: 4.4, opacity: 0.98 }
  if (ratePerMinute >= 0.015) return { stroke: '#0f9488', width: 3.2, opacity: 0.92 }
  if (ratePerMinute > -0.015) return { stroke: '#64748b', width: 2.2, opacity: 0.52 }
  return { stroke: '#2563eb', width: 2.4, opacity: 0.68 }
}

type AmscMiniStatusTagCandidate = {
  key: string
  label: string
  width: number
  fill: string
  stroke: string
  text: string
  pulse: boolean
} | null

function AmscMiniStatusTag({ candidate }: { candidate: AmscMiniStatusTagCandidate }) {
  const lastStatusTagKeyRef = useRef<string | null>(null)
  const [activeStatusTag, setActiveStatusTag] = useState<AmscMiniStatusTagCandidate>(null)
  const candidateKey = candidate?.key ?? null
  const candidateLabel = candidate?.label ?? ''
  const candidateWidth = candidate?.width ?? 0
  const candidateFill = candidate?.fill ?? ''
  const candidateStroke = candidate?.stroke ?? ''
  const candidateText = candidate?.text ?? ''
  const candidatePulse = candidate?.pulse ?? false

  useEffect(() => {
    if (!candidateKey || lastStatusTagKeyRef.current === candidateKey) return
    const nextStatusTag = {
      key: candidateKey,
      label: candidateLabel,
      width: candidateWidth,
      fill: candidateFill,
      stroke: candidateStroke,
      text: candidateText,
      pulse: candidatePulse,
    }
    lastStatusTagKeyRef.current = candidateKey
    setActiveStatusTag(nextStatusTag)
    const timeout = window.setTimeout(() => {
      setActiveStatusTag((current) => (current?.key === candidateKey ? null : current))
    }, 10_000)
    return () => window.clearTimeout(timeout)
  }, [candidateFill, candidateKey, candidateLabel, candidatePulse, candidateStroke, candidateText, candidateWidth])

  if (!activeStatusTag) return null

  return (
    <g className={activeStatusTag.pulse ? 'animate-pulse' : undefined}>
      <rect x={8} y={8} width={activeStatusTag.width} height={18} rx={5} fill={activeStatusTag.fill} stroke={activeStatusTag.stroke} />
      <text x={8 + activeStatusTag.width / 2} y={21} textAnchor="middle" className="text-[10px] font-bold" fill={activeStatusTag.text}>
        {activeStatusTag.label}
      </text>
    </g>
  )
}

function AmscMiniChart({ state }: { state: FocusCityState }) {
  const snapshot = state.amscSnapshot
  const settlement = snapshot?.settlement
  const sparklineSeries: AmscRunwaySeries[] = settlement && snapshot.sparkline.length
    ? [
        {
          key: `${settlement.runwayNo}:${settlement.position}`,
          runwayNo: settlement.runwayNo,
          position: settlement.position,
          settlement: true,
          rows: snapshot.sparkline.map((point) => buildAmscRowFromSnapshot(point, state.city.airportCode ?? '', settlement)),
        },
      ]
    : []
  const stateSettlementSeries = state.amscRunwaySeries.find((series) => series.runwayNo === settlement?.runwayNo && series.position === settlement?.position)
  const settlementSeries = sparklineSeries[0] ?? (stateSettlementSeries && stateSettlementSeries.rows.length >= 2 ? stateSettlementSeries : null)
  const points = settlementSeries?.rows
    .filter((row) => typeof row.temperatureC === 'number' && Number.isFinite(row.temperatureC) && getAmscTimestamp(row) > 0)
    .sort((left, right) => getAmscTimestamp(left) - getAmscTimestamp(right)) ?? []

  if (!settlement || points.length < 2) {
    return <div className="h-28 rounded border border-dashed border-slate-200 bg-slate-50 text-center text-xs leading-[7rem] text-slate-400">暂无跑道曲线</div>
  }

  const width = 420
  const height = 112
  const padding = { left: 5, right: 5, top: 8, bottom: 24 }
  const timestamps = points.map(getAmscTimestamp)
  const minTimestamp = timestamps.length ? Math.min(...timestamps) : 0
  const maxTimestamp = timestamps.length ? Math.max(...timestamps) : 1
  const latestTimestamp = snapshot.latest ? getAmscTimestamp(snapshot.latest) : maxTimestamp
  const domain = getAmscChartDomain('day', latestTimestamp, minTimestamp, maxTimestamp)
  const chartMinTimestamp = domain.start
  const chartMaxTimestamp = domain.end
  const visiblePoints = points.filter((row) => {
    const timestamp = getAmscTimestamp(row)
    return timestamp >= chartMinTimestamp && timestamp <= chartMaxTimestamp
  })
  if (visiblePoints.length < 2) {
    return <div className="h-28 rounded border border-dashed border-slate-200 bg-slate-50 text-center text-xs leading-[7rem] text-slate-400">暂无跑道曲线</div>
  }
  const values = [
    ...visiblePoints.map((row) => row.temperatureC as number),
    snapshot.latest?.temperatureC,
    snapshot.high?.temperatureC,
  ].filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const temperatureScale = buildAmscTemperatureScale(values)
  const minValue = temperatureScale.minValue
  const maxValue = temperatureScale.maxValue
  const tempRange = Math.max(maxValue - minValue, 1)
  const timeRange = Math.max(chartMaxTimestamp - chartMinTimestamp, 1)
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom
  const xFor = (timestamp: number) => padding.left + ((timestamp - chartMinTimestamp) / timeRange) * plotWidth
  const yFor = (value: number) => padding.top + plotHeight - ((value - minValue) / tempRange) * plotHeight
  const positions = visiblePoints.map((row) => ({
    row,
    x: xFor(getAmscTimestamp(row)),
    y: yFor(row.temperatureC as number),
    value: row.temperatureC as number,
  }))
  const settlementValues = positions.map((point) => point.value)
  const settlementMin = settlementValues.length ? Math.min(...settlementValues) : null
  const settlementMax = settlementValues.length ? Math.max(...settlementValues) : null
  const firstMinIndex = settlementMin == null ? -1 : positions.findIndex((point) => point.value === settlementMin)
  const firstMaxIndex = settlementMax == null ? -1 : positions.findIndex((point) => point.value === settlementMax)
  const path = positions
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(' ')
  const keyPointIndexes = Array.from(new Set([firstMinIndex, firstMaxIndex].filter((index) => index >= 0)))
  const miniTimeTicks = buildAmscTimeTicks(domain, 'day').filter((_, index) => index % 2 === 0)
  const latestPosition = positions.at(-1) ?? null
  const pointBefore = (targetTimestamp: number) => {
    let best: (typeof positions)[number] | null = null
    for (const point of positions) {
      const timestamp = getAmscTimestamp(point.row)
      if (timestamp <= targetTimestamp) best = point
      if (timestamp > targetTimestamp) break
    }
    return best
  }
  const latestValue = latestPosition?.value ?? null
  const highValue = settlementMax
  const point15mAgo = latestTimestamp ? pointBefore(latestTimestamp - 15 * 60 * 1000) : null
  const point30mAgo = latestTimestamp ? pointBefore(latestTimestamp - 30 * 60 * 1000) : null
  const delta15m = latestValue != null && point15mAgo ? latestValue - point15mAgo.value : null
  const delta30m = latestValue != null && point30mAgo ? latestValue - point30mAgo.value : null
  const latestMinutes = latestTimestamp ? getChinaLocalMinutesFromMs(latestTimestamp) : null
  const isBreakthrough = latestValue != null && highValue != null && latestValue >= highValue
  const isNearPeak =
    !isBreakthrough &&
    latestValue != null &&
    highValue != null &&
    highValue - latestValue <= 0.4 &&
    latestMinutes != null &&
    latestMinutes >= 10 * 60 + 30 &&
    ((delta15m != null && delta15m <= 0.2) || (delta30m != null && delta30m <= 0.3))
  const statusTagCandidate = isBreakthrough
    ? { key: `breakthrough:${state.city.airportCode}:${highValue}:${latestPosition?.row.id ?? latestTimestamp}`, label: '突破新高', width: 58, fill: '#fff7ed', stroke: '#fb923c', text: '#c2410c', pulse: true }
    : isNearPeak
      ? { key: `near-peak:${state.city.airportCode}:${latestTimestamp}:${latestValue}`, label: '接近峰值', width: 58, fill: '#fffbeb', stroke: '#fbbf24', text: '#a16207', pulse: false }
      : null

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-28 w-full overflow-visible">
      <rect x={0} y={0} width={width} height={height} fill="white" />
      <AmscMiniStatusTag candidate={statusTagCandidate} />
      {temperatureScale.ticks.map((tick) => {
        const y = yFor(tick)
        return <line key={`mini-y-${tick}`} x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="rgba(148,163,184,0.22)" strokeDasharray="2 7" />
      })}
      {miniTimeTicks.map((tick) => {
        const x = xFor(tick)
        return (
          <g key={`mini-x-${tick}`}>
            <line x1={x} x2={x} y1={padding.top} y2={height - padding.bottom} stroke="rgba(148,163,184,0.18)" strokeDasharray="2 8" />
            <text x={x} y={height - 7} textAnchor="middle" className="fill-slate-400 text-[8px] font-medium">
              {formatTimestampLabel(tick)}
            </text>
          </g>
        )
      })}
      <path
        d={path}
        fill="none"
        stroke="#0f9488"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {keyPointIndexes.map((index) => {
        const point = positions[index]
        if (!point) return null
        return (
          <g key={`mini-key-point-${point.row.id}`}>
            <circle cx={point.x} cy={point.y} r="2.7" fill="#0f9488" stroke="white" strokeWidth="1" />
            <text x={point.x} y={Math.max(9, point.y - 6)} textAnchor="middle" className="fill-slate-700 text-[9px] font-semibold">
              {point.value.toFixed(1)}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function AmscRunwayStrip({
  state,
  visible,
  onToggleVisible,
  onOpen,
}: {
  state: FocusCityState
  visible: boolean
  onToggleVisible: () => void
  onOpen: () => void
}) {
  const snapshot = state.amscSnapshot
  if (!snapshot?.settlement) return null
  const latest = snapshot.latest

  return (
    <div className="border-t border-slate-100 bg-slate-50/60 px-3 py-2">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
        <button type="button" onClick={onOpen} className="min-w-0 text-left font-semibold text-slate-700 hover:text-slate-950">
          <span className="text-slate-500">跑道实况</span>
          <span className="mx-1 text-slate-300">·</span>
          <span className="font-mono">{snapshot.settlement.label}</span>
          <span className="mx-1 text-slate-300">·</span>
          <span className="font-mono text-teal-700">{formatTemp(latest?.temperatureC, 1)}</span>
          <span className="ml-2 font-mono text-slate-400">{formatTime(latest?.observedAtLocal)}</span>
          <span className="ml-2 font-mono text-slate-400">n={snapshot.count}</span>
        </button>
        <button
          type="button"
          onClick={onToggleVisible}
          className={`shrink-0 rounded border px-2 py-1 text-[11px] font-semibold ${
            visible ? 'border-teal-200 bg-teal-50 text-teal-700' : 'border-slate-200 bg-white text-slate-400'
          }`}
        >
          {visible ? '显示' : '隐藏'}
        </button>
      </div>
      {visible ? (
        <button type="button" onClick={onOpen} className="block w-full rounded border border-slate-200 bg-white p-1.5 hover:border-teal-200">
          <AmscMiniChart state={state} />
        </button>
      ) : null}
    </div>
  )
}

const AMSC_RUNWAY_SERIES_COLORS = ['#0f9488', '#d97706', '#7c3aed', '#0891b2', '#f97316', '#475569', '#be123c', '#2563eb']

function formatAmscAxisTemp(value: number) {
  return Number.isInteger(value) ? `${value}°C` : `${value.toFixed(1)}°C`
}

function findNearestAmscRow(rows: AmscRunwayRow[], timestamp: number, maxDiffMs = 90_000) {
  let best: AmscRunwayRow | null = null
  let bestDiff = Number.POSITIVE_INFINITY
  for (const row of rows) {
    const rowTimestamp = getAmscTimestamp(row)
    if (!rowTimestamp) continue
    const diff = Math.abs(rowTimestamp - timestamp)
    if (diff < bestDiff) {
      best = row
      bestDiff = diff
    }
  }
  return best && bestDiff <= maxDiffMs ? best : null
}

function formatAmscWindDirection(value: number | null | undefined, raw: string | null | undefined) {
  if (typeof value === 'number' && Number.isFinite(value)) return `${Math.round(value)}°`
  if (raw?.startsWith('VRB')) return 'VRB'
  return '--'
}

function formatAmscWindSpeed(value: number | null | undefined, raw: string | null | undefined) {
  if (typeof value === 'number' && Number.isFinite(value)) return `${value.toFixed(1)}m/s`
  const rawSpeed = raw?.split('/')?.[1]
  return rawSpeed ? `${rawSpeed}m/s` : '--'
}

function formatAmscText(value: string | null | undefined) {
  return value?.trim() || '--'
}

function buildAmscRowFromSnapshot(point: AmscRunwaySnapshotPoint, cityKey: string, settlement: AmscSettlement): AmscRunwayRow {
  return {
    id: point.id,
    observationId: `snapshot-${cityKey}-${point.id}`,
    cityKey,
    observedAtUtc: point.observedAtUtc,
    observedAtLocal: point.observedAtLocal,
    observedAtMs: point.observedAtMs,
    observationObservedAtUtc: point.observationObservedAtUtc,
    runwayObservedAtUtc: point.runwayObservedAtUtc,
    collectedAtLocal: null,
    metarReport: null,
    runwayNo: settlement.runwayNo,
    position: settlement.position,
    runwayEnd: settlement.runwayNo,
    mor: null,
    rvr: null,
    wind2MinRaw: null,
    wind2MinSpeedMps: null,
    wind10MinRaw: null,
    wind10MinSpeedMps: null,
    gustRaw: null,
    gustSpeedMps: null,
    temperatureC: point.temperatureC,
    dewpointC: null,
    humidityPct: null,
    qnhHpa: null,
    qfeHpa: null,
    crosswindRaw: null,
    runwayComponent: null,
    lowCloud: null,
  }
}

function mergeAmscRows(rows: AmscRunwayRow[], nextRow: AmscRunwayRow) {
  const key = `${nextRow.runwayNo}:${nextRow.position}:${nextRow.observedAtUtc}:${nextRow.id}`
  const existing = new Set(rows.map((row) => `${row.runwayNo}:${row.position}:${row.observedAtUtc}:${row.id}`))
  const merged = existing.has(key) ? rows : [...rows, nextRow]
  return merged.sort((left, right) => getAmscTimestamp(left) - getAmscTimestamp(right) || left.id - right.id)
}

function patchAmscStateWithSnapshot(state: FocusCityState, snapshot: AmscRunwaySnapshotAllItem): FocusCityState {
  if (snapshot.rows || snapshot.series || snapshot.runwayPositionSeries || snapshot.runwaySummaries) {
    return {
      ...state,
      amscRunwayRows: snapshot.rows ?? state.amscRunwayRows,
      amscRunwaySeries: snapshot.series ?? state.amscRunwaySeries,
      amscRunwayPositionSeries: snapshot.runwayPositionSeries ?? state.amscRunwayPositionSeries,
      amscRunwaySummaries: snapshot.runwaySummaries ?? state.amscRunwaySummaries,
      amscSnapshot: {
        settlement: snapshot.settlement,
        latest: snapshot.latest,
        high: snapshot.high,
        count: snapshot.count,
        sparkline: snapshot.sparkline,
      },
    }
  }
  const cityKey = state.city.airportCode?.toUpperCase()
  if (!cityKey || !snapshot.settlement || !snapshot.latest) {
    return { ...state, amscSnapshot: snapshot }
  }
  const latestRow = buildAmscRowFromSnapshot(snapshot.latest, cityKey, snapshot.settlement)
  const amscRunwayRows = mergeAmscRows(state.amscRunwayRows, latestRow)
  const amscRunwaySeries = state.amscRunwaySeries.map((series) => {
    if (series.runwayNo !== snapshot.settlement?.runwayNo || series.position !== snapshot.settlement.position) return series
    return {
      ...series,
      rows: mergeAmscRows(series.rows, latestRow),
    }
  })
  const amscRunwayPositionSeries = state.amscRunwayPositionSeries.map((series) => {
    if (series.runwayNo !== snapshot.settlement?.runwayNo || series.position !== snapshot.settlement.position) return series
    return {
      ...series,
      rows: mergeAmscRows(series.rows, latestRow),
    }
  })
  const hasSettlementSeries = amscRunwaySeries.some((series) => series.runwayNo === snapshot.settlement?.runwayNo && series.position === snapshot.settlement.position)
  const nextSeries = hasSettlementSeries
    ? amscRunwaySeries
    : [
        ...amscRunwaySeries,
        {
          key: `${snapshot.settlement.runwayNo}:${snapshot.settlement.position}`,
          runwayNo: snapshot.settlement.runwayNo,
          position: snapshot.settlement.position,
          settlement: true,
          rows: [latestRow],
        },
      ]
  const hasSettlementPositionSeries = amscRunwayPositionSeries.some((series) => series.runwayNo === snapshot.settlement?.runwayNo && series.position === snapshot.settlement.position)
  const nextPositionSeries = hasSettlementPositionSeries
    ? amscRunwayPositionSeries
    : [
        ...amscRunwayPositionSeries,
        {
          key: `${snapshot.settlement.runwayNo}:${snapshot.settlement.position}`,
          runwayNo: snapshot.settlement.runwayNo,
          position: snapshot.settlement.position,
          settlement: true,
          rows: [latestRow],
        },
      ]
  const amscRunwaySummaries = state.amscRunwaySummaries.map((summary) => {
    if (summary.runwayNo !== snapshot.settlement?.runwayNo) return summary
    return {
      ...summary,
      tdz: snapshot.settlement.position === 'TDZ' ? latestRow : summary.tdz,
      end: snapshot.settlement.position === 'END' ? latestRow : summary.end,
    }
  })
  const hasSettlementSummary = amscRunwaySummaries.some((summary) => summary.runwayNo === snapshot.settlement?.runwayNo)
  return {
    ...state,
    amscRunwayRows,
    amscRunwaySeries: nextSeries,
    amscRunwayPositionSeries: nextPositionSeries,
    amscRunwaySummaries: hasSettlementSummary
      ? amscRunwaySummaries
      : [
          {
            runwayNo: snapshot.settlement.runwayNo,
            settlement: true,
            tdz: snapshot.settlement.position === 'TDZ' ? latestRow : null,
            end: snapshot.settlement.position === 'END' ? latestRow : null,
          },
          ...amscRunwaySummaries,
        ],
    amscSnapshot: snapshot,
  }
}

function AmscRunwayHistoryDialog({
  city,
  onClose,
}: {
  city: City
  onClose: () => void
}) {
  const cityKey = city.airportCode?.trim().toUpperCase() ?? ''
  const today = getLocalDateForCity(city)
  const [historyDate, setHistoryDate] = useState(today)
  const [historyItem, setHistoryItem] = useState<AmscRunwaySnapshotAllItem | null>(null)
  const [runwayFilter, setRunwayFilter] = useState('all')
  const [positionFilter, setPositionFilter] = useState<'all' | 'TDZ' | 'END'>('all')
  const [showHistoryMetar, setShowHistoryMetar] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadHistory = useCallback(async () => {
    if (!cityKey) {
      setError('缺少机场四字码，无法回查')
      setHistoryItem(null)
      return
    }
    if (!historyDate) {
      setError('请选择回查日期')
      setHistoryItem(null)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        date: historyDate,
        cityKeys: cityKey,
        limit: '4000',
        includeDetails: '1',
        detailFields: 'full',
        detailMode: 'full',
        _: String(Date.now()),
      })
      const response = await fetch(`/api/weather/amsc-runway/snapshot/all?${params.toString()}`, { cache: 'no-store' })
      const payload = (await response.json()) as AmscRunwaySnapshotAllResponse
      if (!response.ok || !payload.success) {
        throw new Error(payload.detail || payload.error || '历史跑道数据加载失败')
      }
      setHistoryItem(payload.items?.[cityKey] ?? null)
    } catch (loadError) {
      setHistoryItem(null)
      setError(loadError instanceof Error ? loadError.message : '历史跑道数据加载失败')
    } finally {
      setLoading(false)
    }
  }, [cityKey, historyDate])

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  const settlement = historyItem?.settlement ?? null
  const allRows = (historyItem?.rows ?? [])
    .filter((row) => typeof row.temperatureC === 'number' && Number.isFinite(row.temperatureC) && getAmscTimestamp(row) > 0)
    .sort((left, right) => getAmscTimestamp(right) - getAmscTimestamp(left))
  const runwayOptions = Array.from(new Set(allRows.map((row) => row.runwayNo))).sort((left, right) => {
    if (left === settlement?.runwayNo) return -1
    if (right === settlement?.runwayNo) return 1
    return left.localeCompare(right)
  })
  const rows = allRows.filter((row) => {
    if (runwayFilter !== 'all' && row.runwayNo !== runwayFilter) return false
    if (positionFilter !== 'all' && row.position !== positionFilter) return false
    return true
  })
  const summaryRows = (historyItem?.runwaySummaries ?? [])
    .filter((item) => item.tdz || item.end)
    .filter((item) => runwayFilter === 'all' || item.runwayNo === runwayFilter)
    .map((item) => ({
      ...item,
      tdz: positionFilter === 'END' ? null : item.tdz,
      end: positionFilter === 'TDZ' ? null : item.end,
    }))
    .filter((item) => item.tdz || item.end)
    .sort((left, right) => {
      if (left.runwayNo === settlement?.runwayNo) return -1
      if (right.runwayNo === settlement?.runwayNo) return 1
      return left.runwayNo.localeCompare(right.runwayNo)
    })
  const historyMetarRows = Array.from(
    allRows.reduce((items, row) => {
      const rawText = row.metarReport?.trim()
      if (!rawText || items.has(rawText)) return items
      items.set(rawText, row)
      return items
    }, new Map<string, AmscRunwayRow>()),
  ).map(([rawText, row]) => ({
    rawText,
    observedAtLocal: row.observedAtLocal,
    temperatureC: row.temperatureC,
    dewpointC: row.dewpointC,
  }))

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/35 px-6 py-8 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div className="max-h-full w-full max-w-6xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-950">跑道结算源历史回查</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-500">
              {city.nameCn} · {cityKey || '-'} {settlement ? `· ${settlement.label}` : ''}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <label className="inline-flex h-9 items-center gap-2 rounded border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-600">
              <Calendar size={15} className="text-slate-400" />
              <input
                type="date"
                value={historyDate}
                max={today}
                onChange={(event) => {
                  setHistoryDate(event.target.value)
                  setShowHistoryMetar(false)
                }}
                className="h-7 w-[132px] bg-transparent font-mono text-xs font-bold text-slate-800 outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => void loadHistory()}
              disabled={loading}
              className="inline-flex h-9 items-center gap-1.5 rounded border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:cursor-wait disabled:opacity-60"
              title="查询该日已落库的跑道数据"
            >
              {loading ? <RefreshCw size={15} className="animate-spin" /> : <Search size={15} />}
              查询
            </button>
            <button
              type="button"
              onClick={() => setShowHistoryMetar((current) => !current)}
              disabled={loading || !historyItem}
              className="inline-flex h-9 items-center gap-1.5 rounded border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
              title="查看所选日期落库数据中的 METAR 原文"
            >
              <FileText size={15} />
              METAR查询
            </button>
            <select
              value={runwayFilter}
              onChange={(event) => setRunwayFilter(event.target.value)}
              className="h-9 rounded border border-slate-200 bg-white px-2.5 font-mono text-xs font-bold text-slate-700 outline-none hover:bg-slate-50"
              title="筛选跑道"
            >
              <option value="all">全部跑道</option>
              {runwayOptions.map((runwayNo) => (
                <option key={runwayNo} value={runwayNo}>
                  {runwayNo}{runwayNo === settlement?.runwayNo ? ' 结算' : ''}
                </option>
              ))}
            </select>
            <select
              value={positionFilter}
              onChange={(event) => setPositionFilter(event.target.value as 'all' | 'TDZ' | 'END')}
              className="h-9 rounded border border-slate-200 bg-white px-2.5 font-mono text-xs font-bold text-slate-700 outline-none hover:bg-slate-50"
              title="筛选位置"
            >
              <option value="all">TDZ+END</option>
              <option value="TDZ">TDZ</option>
              <option value="END">END</option>
            </select>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 w-9 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              title="关闭历史回查"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="max-h-[76vh] overflow-auto p-4">
          {error ? (
            <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {loading && !historyItem ? (
            <div className="flex items-center justify-center py-20 text-sm text-slate-600">
              <RefreshCw className="mr-2 h-4 w-4 animate-spin text-teal-600" />
              加载历史跑道数据...
            </div>
          ) : historyItem ? (
            <div className="space-y-4">
              {showHistoryMetar ? (
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="text-xs font-bold text-slate-500">当日 METAR 原始数据</div>
                    <div className="font-mono text-xs font-semibold text-slate-500">{historyDate} · {historyMetarRows.length} 条</div>
                  </div>
                  {historyMetarRows.length ? (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr className="border-b border-slate-200">
                          <th className="w-24 px-3 py-2 font-bold">时间</th>
                          <th className="w-24 px-3 py-2 font-bold">温度</th>
                          <th className="w-24 px-3 py-2 font-bold">露点</th>
                          <th className="px-3 py-2 font-bold">METAR</th>
                        </tr>
                      </thead>
                      <tbody>
                        {historyMetarRows.map((row) => (
                          <tr key={`history-metar-${row.rawText}`} className="border-b border-slate-100 align-top hover:bg-slate-50">
                            <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-700">{formatTime(row.observedAtLocal)}</td>
                            <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-900">{formatTemp(row.temperatureC, 1)}</td>
                            <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-700">{formatTemp(row.dewpointC, 1)}</td>
                            <td className="px-3 py-2 font-mono text-[12px] font-semibold leading-relaxed text-slate-800">{row.rawText}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="py-10 text-center text-sm text-slate-500">该日暂无 METAR 原文</div>
                  )}
                </div>
              ) : null}
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-500">
                  当日跑道 TDZ / END 汇总
                </div>
                {summaryRows.length ? (
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr className="border-b border-slate-200">
                        <th className="px-3 py-2 font-bold">跑道</th>
                        <th className="px-3 py-2 font-bold">TDZ</th>
                        <th className="px-3 py-2 font-bold">END</th>
                        <th className="px-3 py-2 font-bold">时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summaryRows.map((item) => {
                        const rowTime = item.tdz?.observedAtLocal ?? item.end?.observedAtLocal ?? null
                        return (
                          <tr key={`history-summary-${item.runwayNo}`} className="border-b border-slate-100 last:border-b-0 hover:bg-slate-50">
                            <td className={item.runwayNo === settlement?.runwayNo ? 'px-3 py-2 font-bold text-amber-700' : 'px-3 py-2 font-bold text-slate-800'}>{item.runwayNo}</td>
                            <td className="px-3 py-2 font-mono font-bold text-slate-900">{formatTemp(item.tdz?.temperatureC, 1)}</td>
                            <td className="px-3 py-2 font-mono font-bold text-slate-900">{formatTemp(item.end?.temperatureC, 1)}</td>
                            <td className="px-3 py-2 font-mono font-semibold text-slate-600">{formatTime(rowTime)}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                ) : (
                  <div className="py-8 text-center text-sm text-slate-500">该日暂无跑道汇总</div>
                )}
              </div>

              <div className="overflow-hidden rounded-lg border border-slate-200">
                <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-500">
                  当日落库点位明细
                </div>
                {rows.length ? (
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-50 text-slate-500">
                      <tr className="border-b border-slate-200">
                        <th className="px-3 py-2 font-bold">时间</th>
                        <th className="px-3 py-2 font-bold">跑道</th>
                        <th className="px-3 py-2 font-bold">位置</th>
                        <th className="px-3 py-2 font-bold">温度</th>
                        <th className="px-3 py-2 font-bold">露点</th>
                        <th className="px-3 py-2 font-bold">湿度</th>
                        <th className="px-3 py-2 font-bold">QNH</th>
                        <th className="px-3 py-2 font-bold">METAR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={`history-row-${row.id}`} className="border-b border-slate-100 align-top hover:bg-slate-50">
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-700">{formatTime(row.observedAtLocal)}</td>
                          <td className={row.runwayNo === settlement?.runwayNo ? 'whitespace-nowrap px-3 py-2 font-bold text-amber-700' : 'whitespace-nowrap px-3 py-2 font-bold text-slate-800'}>{row.runwayNo}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-700">{row.position}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-bold text-slate-950">{formatTemp(row.temperatureC, 1)}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-700">{formatTemp(row.dewpointC, 1)}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-700">{formatPercent(row.humidityPct)}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-700">{formatNullableNumber(row.qnhHpa, 0)}</td>
                          <td className="px-3 py-2 font-mono text-[11px] font-semibold leading-relaxed text-slate-700">{row.metarReport || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="py-12 text-center text-sm text-slate-500">该日暂无已落库点位</div>
                )}
              </div>
            </div>
          ) : (
            <div className="py-20 text-center text-sm text-slate-500">请选择日期后查询历史跑道数据</div>
          )}
        </div>
      </div>
    </div>
  )
}

function AmscRunwayDialog({
  state,
  loading,
  error,
  onClose,
}: {
  state: FocusCityState | null
  loading: boolean
  error: string | null
  onClose: () => void
}) {
  const [hoveredAmscTimeMs, setHoveredAmscTimeMs] = useState<number | null>(null)
  const [showMetarRaw, setShowMetarRaw] = useState(false)
  const [showHistoryLookup, setShowHistoryLookup] = useState(false)
  const [amscRange, setAmscRange] = useState<AmscRunwayRange>('day')
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  if (!state?.amscSnapshot?.settlement) return null
  const settlement = state.amscSnapshot.settlement
  const eventHref = state.marketCard?.href ?? '#'
  const rawMetarRows = [...state.metarRows].sort((left, right) => {
    const leftTime = parseSqliteDateMs(left.observed_at_local) ?? parseSqliteDateMs(left.observed_at_utc) ?? 0
    const rightTime = parseSqliteDateMs(right.observed_at_local) ?? parseSqliteDateMs(right.observed_at_utc) ?? 0
    return rightTime - leftTime
  })
  const rows = state.amscRunwayRows
    .filter((row) => typeof row.temperatureC === 'number' && Number.isFinite(row.temperatureC) && getAmscTimestamp(row) > 0)
    .sort((left, right) => getAmscTimestamp(left) - getAmscTimestamp(right))
  const latest = rows.at(-1) ?? null
  const rawSeries = state.amscRunwaySeries.length
    ? state.amscRunwaySeries
    : [
        {
          key: `${settlement.runwayNo}:${settlement.position}`,
          runwayNo: settlement.runwayNo,
          position: settlement.position,
          settlement: true,
          rows: state.amscRunwayRows,
        },
      ]
  const chartSeries = rawSeries
    .map((series, seriesIndex) => {
      const points = series.rows
        .filter((row) => typeof row.temperatureC === 'number' && Number.isFinite(row.temperatureC) && getAmscTimestamp(row) > 0)
        .sort((left, right) => getAmscTimestamp(left) - getAmscTimestamp(right))
      return {
        ...series,
        settlement: series.settlement || series.runwayNo === settlement.runwayNo,
        color: AMSC_RUNWAY_SERIES_COLORS[seriesIndex % AMSC_RUNWAY_SERIES_COLORS.length],
        points,
      }
    })
    .filter((series) => series.points.length >= 2)
    .sort((left, right) => {
      if (left.settlement) return -1
      if (right.settlement) return 1
      return left.runwayNo.localeCompare(right.runwayNo)
    })
  const displayLatest = state.amscSnapshot.latest ?? latest
  const displayCount = state.amscSnapshot.count || rows.length
  const width = 1920
  const height = 520
  const padding = { left: 34, right: 72, top: 24, bottom: 46 }
  const timestamps = chartSeries.flatMap((series) => series.points.map(getAmscTimestamp))
  const minTimestamp = timestamps.length ? Math.min(...timestamps) : 0
  const maxTimestamp = timestamps.length ? Math.max(...timestamps) : 1
  const latestChartTimestamp = displayLatest ? getAmscTimestamp(displayLatest) : latest ? getAmscTimestamp(latest) : 0
  const fixedDomain = getAmscChartDomain(amscRange, latestChartTimestamp, minTimestamp, maxTimestamp)
  const chartMinTimestamp = fixedDomain.start
  const chartMaxTimestamp = fixedDomain.end
  const visibleChartSeries = chartSeries
    .map((series) => ({
      ...series,
      points: series.points.filter((row) => {
        const timestamp = getAmscTimestamp(row)
        return timestamp >= chartMinTimestamp && timestamp <= chartMaxTimestamp
      }),
    }))
    .filter((series) => series.points.length >= 2)
  const values = visibleChartSeries.flatMap((series) => series.points.map((row) => row.temperatureC as number))
  const high = values.length ? Math.max(...values) : null
  const displayHigh = state.amscSnapshot.high?.temperatureC ?? high
  const scaleValues = [
    ...values,
    state.amscSnapshot.latest?.temperatureC,
    state.amscSnapshot.high?.temperatureC,
  ].filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const temperatureScale = buildAmscTemperatureScale(scaleValues, amscRange === '2h')
  const minValue = temperatureScale.minValue
  const maxValue = temperatureScale.maxValue
  const tempRange = Math.max(maxValue - minValue, 1)
  const plotWidth = width - padding.left - padding.right
  const plotHeight = height - padding.top - padding.bottom
  const yFor = (value: number) => padding.top + plotHeight - ((value - minValue) / tempRange) * plotHeight
  const yTicks = temperatureScale.ticks
  const chartTimeRange = Math.max(chartMaxTimestamp - chartMinTimestamp, 1)
  const chartXFor = (timestamp: number) => padding.left + ((timestamp - chartMinTimestamp) / chartTimeRange) * plotWidth
  const xTicks = buildAmscTimeTicks(fixedDomain, amscRange)
  const chartSeriesPositions = visibleChartSeries.map((series) => ({
    ...series,
    positions: series.points.map((row) => ({
      row,
      timestamp: getAmscTimestamp(row),
      x: chartXFor(getAmscTimestamp(row)),
      y: yFor(row.temperatureC as number),
      value: row.temperatureC as number,
    })),
  }))
  const renderSeriesPositions = [...chartSeriesPositions].sort((left, right) => {
    if (left.settlement) return 1
    if (right.settlement) return -1
    return left.runwayNo.localeCompare(right.runwayNo)
  })
  const settlementSeriesPositions = chartSeriesPositions.find((series) => series.settlement)?.positions ?? []
  const settlementLatestPosition = settlementSeriesPositions.at(-1) ?? null
  const settlementRateSegments = settlementSeriesPositions
    .slice(1)
    .map((point, index) => {
      const previous = settlementSeriesPositions[index]
      const minutes = Math.max((point.timestamp - previous.timestamp) / 60_000, 0)
      const delta = point.value - previous.value
      const ratePerMinute = minutes > 0 && minutes <= 45 ? delta / minutes : 0
      const style = getAmscRateStyle(ratePerMinute)
      return {
        previous,
        point,
        minutes,
        delta,
        ratePerMinute,
        style,
        width: Math.max(point.x - previous.x, 1),
      }
    })
  const hoverTimes = Array.from(new Set(chartSeriesPositions.flatMap((series) => series.positions.map((point) => point.timestamp))))
    .filter((timestamp) => timestamp >= chartMinTimestamp && timestamp <= chartMaxTimestamp)
    .sort((left, right) => left - right)
    .map((timestamp, index, all) => {
      const previous = all[index - 1]
      const next = all[index + 1]
      const x = chartXFor(timestamp)
      const left = previous ? (chartXFor(previous) + x) / 2 : padding.left
      const right = next ? (chartXFor(next) + x) / 2 : width - padding.right
      return { timestamp, x, left, right }
    })
  const activeHover = hoverTimes.find((item) => item.timestamp === hoveredAmscTimeMs) ?? null
  const positionSeries = state.amscRunwayPositionSeries.length ? state.amscRunwayPositionSeries : chartSeries
  const hoverRunwayNos = activeHover
    ? Array.from(
        new Set(
          positionSeries
            .filter((series) => findNearestAmscRow(series.rows, activeHover.timestamp))
            .map((series) => series.runwayNo),
        ),
      ).sort()
    : []
  const hoverSummaryRows = activeHover
    ? hoverRunwayNos
        .map((runwayNo) => {
          const tdzRows = positionSeries.find((series) => series.runwayNo === runwayNo && series.position === 'TDZ')?.rows ?? []
          const endRows = positionSeries.find((series) => series.runwayNo === runwayNo && series.position === 'END')?.rows ?? []
          const tdz = findNearestAmscRow(tdzRows, activeHover.timestamp)
          const end = findNearestAmscRow(endRows, activeHover.timestamp)
          return {
            runwayNo,
            settlement: runwayNo === settlement.runwayNo,
            tdz,
            end,
            time: tdz?.observedAtLocal ?? end?.observedAtLocal ?? null,
          }
        })
        .filter((item) => item.tdz || item.end)
        .sort((left, right) => {
          if (left.runwayNo === settlement.runwayNo) return -1
          if (right.runwayNo === settlement.runwayNo) return 1
          return left.runwayNo.localeCompare(right.runwayNo)
        })
    : []
  const tooltipWidth = 390
  const tooltipRowHeight = 24
  const tooltipDetailHeight = 0
  const tooltipHeight = hoverSummaryRows.length ? 30 + hoverSummaryRows.length * tooltipRowHeight + tooltipDetailHeight : 0
  const tooltipX = activeHover ? Math.min(Math.max(activeHover.x + 18, 10), width - tooltipWidth - 10) : 0
  const tooltipY = activeHover ? Math.min(Math.max(padding.top - 2, 10), height - tooltipHeight - 10) : 0
  const fallbackSettlementSummary = (() => {
    const tdz = chartSeries.find((series) => series.runwayNo === settlement.runwayNo && series.position === 'TDZ')?.points.at(-1) ?? null
    const end = chartSeries.find((series) => series.runwayNo === settlement.runwayNo && series.position === 'END')?.points.at(-1) ?? null
    return tdz || end
      ? ({
          runwayNo: settlement.runwayNo,
          settlement: true,
          tdz,
          end,
        } satisfies AmscRunwaySummary)
      : null
  })()
  const settlementSummaryRow =
    state.amscRunwaySummaries.find((item) => item.runwayNo === settlement.runwayNo && (item.tdz || item.end)) ?? fallbackSettlementSummary

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/45 px-4 py-6 backdrop-blur-sm" onMouseDown={onClose}>
      <div className="relative max-h-[94vh] w-full max-w-[96vw] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <div className="border-b border-slate-200 px-5 py-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-bold text-slate-950">
                <span>跑道结算源实况</span>
                <a
                  href={eventHref}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-slate-500 hover:text-rose-600"
                  title="打开 Polymarket"
                >
                  {state.city.nameCn}{state.city.airportCode || ''}
                </a>
                <span className="rounded bg-slate-50 px-1.5 py-0.5 font-mono text-xs text-slate-700">{settlement.label}</span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <div className="inline-flex h-8 overflow-hidden rounded border border-slate-200 bg-white text-[11px] font-bold">
                {[
                  ['day', '全日'],
                  ['4h', '4h'],
                  ['2h', '2h'],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setAmscRange(value as AmscRunwayRange)
                      setHoveredAmscTimeMs(null)
                    }}
                    className={`px-2.5 ${
                      amscRange === value
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                    title={value === 'day' ? '查看全日跑道曲线' : `只看最近 ${label}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowHistoryLookup(true)}
                className="inline-flex h-8 items-center gap-1 rounded border border-slate-200 px-2.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                title="按日期回查已落库的跑道历史数据"
              >
                <Calendar size={14} />
                历史回查
              </button>
              <button
                type="button"
                onClick={() => setShowMetarRaw(true)}
                className="inline-flex h-8 items-center gap-1 rounded border border-slate-200 px-2.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                title="查看今天 METAR 原始数据"
              >
                <FileText size={14} />
                METAR原文
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                title="关闭"
              >
                <X size={16} />
              </button>
            </div>
          </div>
          {settlementSummaryRow ? (
            <div className="mt-2 max-w-[430px] overflow-hidden rounded-md border border-slate-200 bg-white">
              <div className="grid grid-cols-[96px_86px_86px_64px] border-b border-slate-100 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-500">
                <div>跑道</div>
                <div>TDZ</div>
                <div>END</div>
                <div>时间</div>
              </div>
              <div className="grid grid-cols-[96px_86px_86px_64px] items-center border-b border-slate-100 bg-teal-50/55 px-2.5 py-1 text-[12px] last:border-b-0">
                <div className="font-bold text-amber-700">{settlementSummaryRow.runwayNo}</div>
                <div className={settlement.position === 'TDZ' ? 'w-fit rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-700' : 'px-2 py-0.5 font-semibold text-slate-900'}>
                  {formatTemp(settlementSummaryRow.tdz?.temperatureC, 1)}
                </div>
                <div className={settlement.position === 'END' ? 'w-fit rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-700' : 'px-2 py-0.5 font-semibold text-slate-900'}>
                  {formatTemp(settlementSummaryRow.end?.temperatureC, 1)}
                </div>
                <div className="font-mono text-xs font-semibold text-slate-600">{formatTime(settlementSummaryRow.tdz?.observedAtLocal ?? settlementSummaryRow.end?.observedAtLocal)}</div>
              </div>
            </div>
          ) : null}
        </div>

        <div className="max-h-[calc(94vh-130px)] overflow-auto p-3">
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            {loading ? (
              <div className="flex items-center justify-center py-24 text-sm text-slate-600">
                <RefreshCw className="mr-2 h-4 w-4 animate-spin text-teal-600" />
                加载跑道结算源...
              </div>
            ) : error ? (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : chartSeriesPositions.length ? (
              <div className="relative">
                <div className="pointer-events-none absolute left-2 top-2 z-[9] flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-slate-200 bg-white/92 px-2.5 py-1 text-[12px] font-semibold text-slate-500 shadow-sm backdrop-blur">
                  <span>最新 <span className="font-mono text-teal-700">{formatTemp(displayLatest?.temperatureC, 1)}</span></span>
                  <span>时间 <span className="font-mono text-slate-700">{formatTime(displayLatest?.observedAtLocal)}</span></span>
                  <span>最高 <span className="font-mono text-slate-900">{formatTemp(displayHigh, 1)}</span></span>
                </div>
                {activeHover && hoverSummaryRows.length ? (
                  <div
                    className="pointer-events-none absolute z-10 w-[390px] overflow-hidden rounded-md border border-slate-200 bg-white/95 text-[12px] shadow-sm backdrop-blur"
                    style={{
                      left: `${(tooltipX / width) * 100}%`,
                      top: `${(tooltipY / height) * 100}%`,
                    }}
                  >
                    <div className="grid grid-cols-[88px_82px_82px_64px] border-b border-slate-100 bg-slate-50/95 px-2 py-1 text-[11px] font-bold text-slate-500">
                      <div>跑道</div>
                      <div>TDZ</div>
                      <div>END</div>
                      <div>时间</div>
                    </div>
                    {hoverSummaryRows.map((item) => {
                      const tdzSettlement = item.runwayNo === settlement.runwayNo && settlement.position === 'TDZ'
                      const endSettlement = item.runwayNo === settlement.runwayNo && settlement.position === 'END'
                      return (
                        <div key={`tooltip-${item.runwayNo}`} className="grid grid-cols-[88px_82px_82px_64px] items-center border-b border-slate-100 px-2 py-1 last:border-b-0">
                          <div className={item.settlement ? 'font-bold text-amber-700' : 'font-bold text-slate-800'}>{item.runwayNo}</div>
                          <div className={tdzSettlement ? 'w-fit rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-700' : 'px-1.5 py-0.5 font-semibold text-slate-900'}>
                            {formatTemp(item.tdz?.temperatureC, 1)}
                          </div>
                          <div className={endSettlement ? 'w-fit rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-700' : 'px-1.5 py-0.5 font-semibold text-slate-900'}>
                            {formatTemp(item.end?.temperatureC, 1)}
                          </div>
                          <div className="font-mono text-[11px] font-semibold text-slate-600">{formatTime(item.time)}</div>
                        </div>
                      )
                    })}
                  </div>
                ) : null}
                <svg
                  viewBox={`0 0 ${width} ${height}`}
                  className="h-[520px] max-h-[68vh] w-full overflow-visible"
                  onMouseLeave={() => setHoveredAmscTimeMs(null)}
                >
	                <rect x={padding.left} y={padding.top} width={plotWidth} height={plotHeight} fill="#ffffff" />
	                {yTicks.map((tick) => {
                  const y = yFor(tick)
                  return (
                    <g key={`y-${tick}`}>
                      <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="rgba(148,163,184,0.34)" strokeDasharray="2 7" />
                      <text x={width - padding.right + 14} y={y + 4} className="fill-slate-500 text-[11px]">
                        {formatAmscAxisTemp(tick)}
                      </text>
                    </g>
                  )
                })}
                {xTicks.map((tick) => {
                  const x = chartXFor(tick)
                  return (
                    <g key={`x-${tick}`}>
                      <line x1={x} x2={x} y1={padding.top} y2={height - padding.bottom} stroke="rgba(148,163,184,0.28)" strokeDasharray="2 8" />
                      <text x={x} y={height - 14} textAnchor="middle" className="fill-slate-500 text-[11px]">
                        {formatTimestampLabel(tick)}
                      </text>
                    </g>
                  )
                })}
	                {renderSeriesPositions.map((series) => {
                  const path = series.positions
                    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
                    .join(' ')
                  const seriesValues = series.positions.map((point) => point.value)
                  const seriesMin = Math.min(...seriesValues)
                  const seriesMax = Math.max(...seriesValues)
                  const firstMinIndex = series.positions.findIndex((point) => point.value === seriesMin)
                  const firstMaxIndex = series.positions.findIndex((point) => point.value === seriesMax)
                  const keyPointIndexes = series.settlement ? new Set([firstMinIndex, firstMaxIndex].filter((index) => index >= 0)) : new Set<number>()
                  return (
                    <g key={series.key}>
                      {series.settlement
                        ? settlementRateSegments.map((segment) => (
                            <line
                              key={`${series.key}-rate-${segment.previous.row.id}-${segment.point.row.id}`}
                              x1={segment.previous.x}
                              y1={segment.previous.y}
                              x2={segment.point.x}
                              y2={segment.point.y}
                              stroke={segment.style.stroke}
                              strokeWidth={segment.style.width}
                              strokeLinecap="butt"
                              opacity={segment.style.opacity}
                            />
                          ))
                        : (
                            <path
                              d={path}
                              fill="none"
                              stroke="#94a3b8"
                              strokeWidth={0.85}
                              strokeLinecap="butt"
                              strokeLinejoin="miter"
                              strokeDasharray="4 8"
                              opacity={0.26}
                            />
                          )}
                      {series.settlement
                        ? series.positions.map((point, index) => {
                            const showLabel = keyPointIndexes.has(index)
                            const isLatest = settlementLatestPosition?.row.id === point.row.id
                            return (
                              <g key={`${series.key}-${point.row.id}`}>
                                <circle
                                  cx={point.x}
                                  cy={point.y}
                                  r={isLatest ? 4.2 : showLabel ? 3.2 : 2.1}
                                  fill="#0f9488"
                                  stroke="white"
                                  strokeWidth={showLabel || isLatest ? 1.2 : 0.7}
                                />
                                {showLabel ? (
                                  <text x={point.x} y={Math.max(16, point.y - 10)} textAnchor="middle" className="fill-slate-700 text-[12px] font-semibold">
                                    {point.value.toFixed(1)}
                                  </text>
                                ) : null}
                              </g>
                            )
                          })
                        : null}
                    </g>
	                  )
	                })}
	                {hoverTimes.map((item) => (
                  <rect
                    key={`hover-${item.timestamp}`}
                    x={item.left}
                    y={padding.top}
                    width={Math.max(8, item.right - item.left)}
                    height={plotHeight}
                    fill="transparent"
                    onMouseEnter={() => setHoveredAmscTimeMs(item.timestamp)}
                  />
                ))}
                {activeHover && hoverSummaryRows.length ? (
                  <g pointerEvents="none">
                    <line x1={activeHover.x} x2={activeHover.x} y1={padding.top} y2={height - padding.bottom} stroke="rgba(71,85,105,0.52)" strokeWidth="1.2" />
                  </g>
                ) : null}
                </svg>
              </div>
            ) : (
              <div className="py-24 text-center text-sm text-slate-500">当前结算源点位暂无足够曲线数据</div>
            )}
          </div>
        </div>
        {showMetarRaw ? (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/35 px-6 py-8 backdrop-blur-[2px]" onMouseDown={() => setShowMetarRaw(false)}>
            <div className="max-h-full w-full max-w-5xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-950">今日 METAR 原始数据</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-slate-500">
                    {state.city.nameCn} · {state.city.airportCode} · {rawMetarRows.length} 条
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMetarRaw(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                  title="关闭 METAR 原文"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="max-h-[70vh] overflow-auto">
                {rawMetarRows.length ? (
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-50 text-slate-500">
                      <tr className="border-b border-slate-200">
                        <th className="w-24 px-3 py-2 font-bold">时间</th>
                        <th className="w-24 px-3 py-2 font-bold">温度</th>
                        <th className="w-24 px-3 py-2 font-bold">露点</th>
                        <th className="px-3 py-2 font-bold">METAR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rawMetarRows.map((row, index) => (
                        <tr key={`${row.observed_at_utc}-${index}`} className="border-b border-slate-100 align-top hover:bg-slate-50">
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-700">{formatTime(row.observed_at_local)}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-900">{formatTemp(row.temp_c, 1)}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-700">{formatTemp(row.dewpoint_c, 1)}</td>
                          <td className="px-3 py-2 font-mono text-[12px] font-semibold leading-relaxed text-slate-800">{row.raw_text || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="py-16 text-center text-sm text-slate-500">暂无今日 METAR 原始数据</div>
                )}
              </div>
            </div>
          </div>
        ) : null}
        {showHistoryLookup ? (
          <AmscRunwayHistoryDialog
            city={state.city}
            onClose={() => setShowHistoryLookup(false)}
          />
        ) : null}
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
  onOpenMetarReports,
  onOpenWuHistory,
  onOpenGeovis,
  onOpenAmscRunway,
  onRefresh,
  onSaveDailyRemark,
  showAmscRunway,
  onToggleAmscRunway,
}: {
  state: FocusCityState
  pinned: boolean
  onTogglePin: () => void
  onHide: () => void
  onOpenEvidence: () => void
  onOpenMetarReports: () => void
  onOpenWuHistory: () => void
  onOpenGeovis: () => void
  onOpenAmscRunway: () => void
  onRefresh: () => void
  onSaveDailyRemark: (remark: string) => Promise<void>
  showAmscRunway: boolean
  onToggleAmscRunway: () => void
}) {
  const city = state.city
  const metar = summarizeMetar(state.metarRows)
  const markets = state.marketCard?.data?.topMarkets ?? []
  const eventHref = state.marketCard?.href ?? '#'
  const [remarkEditing, setRemarkEditing] = useState(false)
  const [remarkDraft, setRemarkDraft] = useState(state.dailyRemark?.remark ?? '')
  const [remarkSaving, setRemarkSaving] = useState(false)
  const [remarkError, setRemarkError] = useState<string | null>(null)
  const [localTime, setLocalTime] = useState(() => getLocalTimeForCity(city))
  const dailyRemarkText = state.dailyRemark?.remark.trim() ?? ''
  const wuForecastHigh = formatWuForecastHigh(city, state.wuForecastHighF)
  const tafForecastHigh = formatTafForecastHigh(city, state.tafForecastHighC)
  const modelForecastHigh = formatTemp(state.modelForecastTmaxC, 1)
  const modelFusionHigh = formatTemp(
    state.modelFusionTmaxC ?? (state.modelForecastRoute === 'taf_metar_fusion' ? state.modelForecastTmaxC : null),
    1,
  )
  const modelMetarHigh = formatTemp(
    state.modelMetarTmaxC ?? (state.modelForecastRoute === 'metar' ? state.modelForecastTmaxC : null),
    1,
  )
  const wuFreshness = getForecastFreshness('wu', state.wuForecastUpdatedAtUtc)
  const tafFreshness = getForecastFreshness('taf', state.tafForecastIssueTimeUtc, state.tafForecastValidToUtc)
  const modelRouteLabel = state.modelForecastRoute === 'metar'
    ? 'M'
    : state.modelForecastRoute === 'taf_metar_fusion' ? 'T+M' : '--'
  const wuForecastTitle = [
    `WU 当前预测：${wuForecastHigh}`,
    `当前版本更新：${formatUtcTimestamp(state.wuForecastUpdatedAtUtc)}`,
    `目标日期：${state.wuForecastTargetLocalDate ?? '未知'}`,
    '更新时间为当前预测版本首次被 Worker 采集的时间',
  ].join('\n')

  useEffect(() => {
    setLocalTime(getLocalTimeForCity(city))
    const timer = window.setInterval(() => setLocalTime(getLocalTimeForCity(city)), 30_000)
    return () => window.clearInterval(timer)
  }, [city])

  useEffect(() => {
    if (!remarkEditing) setRemarkDraft(state.dailyRemark?.remark ?? '')
  }, [remarkEditing, state.dailyRemark?.remark])

  async function saveRemark() {
    setRemarkSaving(true)
    setRemarkError(null)
    try {
      await onSaveDailyRemark(remarkDraft)
      setRemarkEditing(false)
    } catch (error) {
      setRemarkError(error instanceof Error ? error.message : 'Remark 保存失败')
    } finally {
      setRemarkSaving(false)
    }
  }

  return (
    <article className="overflow-hidden rounded-md border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex min-w-0 flex-1 items-baseline gap-2 overflow-hidden">
            <a
              href={eventHref}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 truncate text-base font-bold text-slate-950 hover:text-rose-600"
              title="打开 Polymarket"
            >
              {city.nameCn}
            </a>
            <div className="shrink-0 font-mono text-xs font-bold text-slate-500">{city.airportCode || '--'}</div>
            <div className="shrink-0 font-mono text-xs font-bold tabular-nums text-blue-600">{localTime}</div>
            <div className="shrink-0 font-mono text-xs font-bold tabular-nums text-slate-400">{formatReportWindowMinutes(city.airportCode)}</div>
            <div className="inline-flex shrink-0 items-baseline gap-1 rounded bg-slate-50 px-1.5 py-1 text-xs">
              <span className="font-medium text-slate-400">新</span>
              <span className="font-bold text-slate-950">{formatTemp(metar.latest?.temp_c)}</span>
              <span className="font-medium text-slate-500">{formatTime(metar.latest?.observed_at_local)}</span>
            </div>
            <div className="inline-flex shrink-0 items-baseline gap-1 rounded bg-slate-50 px-1.5 py-1 text-xs">
              <span className="font-medium text-slate-400">高</span>
              <span className="font-bold text-slate-950">{formatTemp(metar.high)}</span>
              <span className="font-medium text-slate-500">{formatTime(metar.highTime)}</span>
              <span className={metar.delta != null && metar.delta > 0 ? 'font-bold text-rose-600' : 'font-semibold text-slate-400'}>
                {metar.delta == null ? '--' : `${metar.delta >= 0 ? '+' : ''}${metar.delta.toFixed(0)}°`}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenMetarReports}
              className="inline-flex shrink-0 items-baseline gap-1 rounded bg-slate-50 px-1.5 py-1 text-xs transition hover:bg-blue-50 focus:outline-none focus:ring-2 focus:ring-blue-300"
              title="查看当天 METAR 原报文与中文解读"
              aria-label={`查看${city.nameCn}当天 ${metar.count} 条 METAR`}
            >
              <span className="font-medium text-slate-400">M</span>
              <span className="font-bold tabular-nums text-slate-950">{metar.count}</span>
            </button>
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
                title="查看气象研判面板"
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              >
                <Brain size={14} />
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

        <div className="mt-1.5 flex min-w-0 items-center justify-end gap-2 text-xs">
          <div className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50/80 p-1">
            {state.modelForecastTmaxC != null ? (
              <button
                type="button"
                onClick={onOpenEvidence}
                className="inline-flex h-7 items-center gap-1.5 rounded-md bg-white px-2 shadow-sm ring-1 ring-slate-200 transition hover:bg-violet-50 hover:ring-violet-300 focus:outline-none focus:ring-2 focus:ring-violet-400"
                title={`T+M：${modelFusionHigh}\nM：${modelMetarHigh}\n当前主路：${modelRouteLabel}\n推理触发：${formatUtcTimestamp(state.modelForecastTriggeredAtUtc)}`}
                aria-label={`查看${city.nameCn}自有模型最高温预测`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-violet-500" aria-hidden="true" />
                <span className="text-[11px] font-bold tracking-wide text-slate-700">模型</span>
                {state.modelFusionTmaxC != null || state.modelForecastRoute === 'taf_metar_fusion' ? (
                  <span className={`inline-flex items-baseline gap-1 rounded border-l px-1.5 py-0.5 ${state.modelForecastRoute === 'taf_metar_fusion' ? 'border-violet-300 bg-violet-100 ring-1 ring-violet-300' : 'border-slate-200'}`}>
                    <span className="text-[10px] font-bold text-violet-600">T+M</span>
                    <span className="font-mono text-sm font-bold tabular-nums text-slate-900">{modelFusionHigh}</span>
                  </span>
                ) : (
                  <><span className="font-mono text-sm font-bold tabular-nums text-slate-900">{modelForecastHigh}</span><span className="text-[10px] font-bold text-slate-400">{modelRouteLabel}</span></>
                )}
                {state.modelMetarTmaxC != null || state.modelForecastRoute === 'metar' ? (
                  <span className={`inline-flex items-baseline gap-1 rounded border-l px-1.5 py-0.5 ${state.modelForecastRoute === 'metar' ? 'border-emerald-300 bg-emerald-100 ring-1 ring-emerald-300' : 'border-slate-200'}`}>
                    <span className="text-[10px] font-bold text-emerald-600">M</span>
                    <span className="font-mono text-sm font-bold tabular-nums text-slate-900">{modelMetarHigh}</span>
                  </span>
                ) : null}
              </button>
            ) : null}
            <button
              type="button"
              onClick={onOpenWuHistory}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-white px-2 shadow-sm ring-1 ring-slate-200 transition hover:bg-amber-50 hover:ring-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-400"
              title={wuForecastTitle}
              aria-label={`查看${city.nameCn} WU 当日预测走势`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
              <span className="text-[11px] font-bold tracking-wide text-slate-700">WU</span>
              <span className="font-mono text-sm font-bold tabular-nums text-slate-900">{wuForecastHigh}</span>
              <span className={`border-l border-slate-200 pl-1.5 text-[10px] font-semibold ${wuFreshness.className}`}>
                {wuFreshness.label}
              </span>
            </button>
            {state.tafForecastHighC != null && (
              <TafTranslationPopover
                city={city}
                displayHigh={tafForecastHigh}
                freshnessLabel={tafFreshness.label}
                freshnessClassName={tafFreshness.className}
                issueTimeUtc={state.tafForecastIssueTimeUtc}
                validFromUtc={state.tafForecastValidFromUtc ?? null}
                validToUtc={state.tafForecastValidToUtc}
              />
            )}
          </div>
        </div>
      </div>

      {state.error ? (
        <div className="flex items-center gap-2 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
          <AlertTriangle size={14} />
          <span className="truncate">{state.error}</span>
        </div>
      ) : null}

      {SHOW_DAILY_REMARK_UI ? (
        <div className="border-b border-slate-100 bg-slate-50/70 px-3 py-2">
        {remarkEditing ? (
          <div className="space-y-2">
            <textarea
              value={remarkDraft}
              onChange={(event) => setRemarkDraft(event.target.value)}
              rows={3}
              className="block w-full resize-none rounded border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium leading-relaxed text-slate-800 outline-none focus:border-blue-300 focus:ring-2 focus:ring-blue-100"
              placeholder="记录今天这座城市的交易备注、风险点、观察结论..."
            />
            <div className="flex justify-end gap-2">
              {remarkError ? <div className="mr-auto self-center text-xs font-semibold text-rose-600">{remarkError}</div> : null}
              <button
                type="button"
                onClick={() => {
                  setRemarkDraft(state.dailyRemark?.remark ?? '')
                  setRemarkEditing(false)
                }}
                className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void saveRemark()}
                disabled={remarkSaving}
                className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {remarkSaving ? '保存中' : '保存'}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setRemarkEditing(true)}
            className="flex w-full items-start gap-2 text-left text-xs"
            title="编辑今日 Remark"
          >
            <FileText size={14} className={dailyRemarkText ? 'mt-0.5 shrink-0 text-blue-600' : 'mt-0.5 shrink-0 text-slate-400'} />
            {dailyRemarkText ? (
              <span className="line-clamp-2 font-medium leading-relaxed text-slate-700">{dailyRemarkText}</span>
            ) : (
              <span className="font-semibold text-slate-400">添加今日 Remark</span>
            )}
          </button>
        )}
        </div>
      ) : null}

      <div>
        {state.loading && !markets.length ? (
          <div className="flex h-20 items-center justify-center text-sm text-slate-500">正在加载...</div>
        ) : null}
        {!state.loading && !markets.length ? (
          <div className="flex h-20 items-center justify-center text-sm text-slate-500">暂无可展示盘口</div>
        ) : null}
        {markets.length ? (
          <div className="grid grid-cols-[210px_minmax(0,1fr)] border-t border-slate-100">
            <LatestMetarPanel rows={state.metarRows} />
            <div className="grid grid-rows-3 divide-y divide-slate-100">
              {markets.slice(0, 3).map((market) => (
                <MarketRow key={market.id} market={market} />
              ))}
            </div>
          </div>
        ) : null}
      </div>
      <AmscRunwayStrip
        state={state}
        visible={showAmscRunway}
        onToggleVisible={onToggleAmscRunway}
        onOpen={onOpenAmscRunway}
      />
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
          dailyRemark: null,
          metarRows: [],
          amscRunwayRows: [],
          amscRunwaySeries: [],
          amscRunwayPositionSeries: [],
          amscRunwaySummaries: [],
          amscSnapshot: null,
          marketCard: null,
          wuForecastHighF: null,
          wuForecastTargetLocalDate: null,
          wuForecastUpdatedAtUtc: null,
          tafForecastHighC: null,
          tafForecastHighAtUtc: null,
          tafForecastIssueTimeUtc: null,
          tafForecastValidToUtc: null,
          updatedAt: null,
        } satisfies FocusCityState,
      ]),
    ),
  )
  const [pinnedCityIds, setPinnedCityIds] = useState<number[]>([])
  const [hiddenCityIds, setHiddenCityIds] = useState<number[]>([])
  const [hiddenRegionKeys, setHiddenRegionKeys] = useState<FocusRegionKey[]>([])
  const [modelCitiesOnly, setModelCitiesOnly] = useState(false)
  const [showAmscRunway, setShowAmscRunway] = useState(true)
  const [evidenceCity, setEvidenceCity] = useState<City | null>(null)
  const [metarReports, setMetarReports] = useState<{ city: City; rows: MetarRow[] } | null>(null)
  const [wuHistory, setWuHistory] = useState<{ city: City; targetLocalDate: string | null } | null>(null)
  const [amscRunwayCity, setAmscRunwayCity] = useState<FocusCityState | null>(null)
  const [amscRunwayLoading, setAmscRunwayLoading] = useState(false)
  const [amscRunwayError, setAmscRunwayError] = useState<string | null>(null)
  const [geovisCity, setGeovisCity] = useState<City | null>(null)
  const [geovisRows, setGeovisRows] = useState<GeovisObservation[]>([])
  const [gNowRows, setGNowRows] = useState<GeovisObservation[]>([])
  const [gNowTask, setGNowTask] = useState<GeovisTaskState>({ enabled: false, task: null })
  const [gNowLoading, setGNowLoading] = useState(false)
  const [gNowRawOpen, setGNowRawOpen] = useState(false)
  const [geovisMetarRows, setGeovisMetarRows] = useState<MetarRow[]>([])
  const [geovisHourlyBatches, setGeovisHourlyBatches] = useState<QWeatherHourlyForecastBatch[]>([])
  const [seniverseHourlyBatches, setSeniverseHourlyBatches] = useState<QWeatherHourlyForecastBatch[]>([])
  const [geovisLoading, setGeovisLoading] = useState(false)
  const [geovisError, setGeovisError] = useState<string | null>(null)
  const [geovisDate, setGeovisDate] = useState<string | null>(null)
  const [geovisRange, setGeovisRange] = useState<GeovisRange>('day')
  const [loadingAll, setLoadingAll] = useState(false)
  const [dateSlug, setDateSlug] = useState(() => getFormattedDateForUrl())
  const amscRunwayRefreshInFlightRef = useRef(false)
  const tafRefreshInFlightRef = useRef(false)
  const modelRefreshInFlightRef = useRef(false)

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
    try {
      const raw = window.localStorage.getItem(HIDDEN_REGION_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as unknown
      const validKeys = new Set(FOCUS_REGION_OPTIONS.map((region) => region.key))
      if (Array.isArray(parsed)) {
        setHiddenRegionKeys(parsed.filter((item): item is FocusRegionKey => typeof item === 'string' && validKeys.has(item as FocusRegionKey)))
      }
    } catch {
      setHiddenRegionKeys([])
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem(HIDDEN_REGION_STORAGE_KEY, JSON.stringify(hiddenRegionKeys))
  }, [hiddenRegionKeys])

  useEffect(() => {
    const raw = window.localStorage.getItem(AMSC_RUNWAY_VISIBLE_STORAGE_KEY)
    if (raw === '0') setShowAmscRunway(false)
  }, [])

  useEffect(() => {
    window.localStorage.setItem(AMSC_RUNWAY_VISIBLE_STORAGE_KEY, showAmscRunway ? '1' : '0')
  }, [showAmscRunway])

  const refreshCity = useCallback(
    async (city: City) => {
      setCityStates((current) => ({
        ...current,
        [city.id]: {
          ...(current[city.id] ?? { city, error: null, dailyRemark: null, metarRows: [], amscRunwayRows: [], amscRunwaySeries: [], amscRunwayPositionSeries: [], amscRunwaySummaries: [], amscSnapshot: null, marketCard: null, wuForecastHighF: null, wuForecastTargetLocalDate: null, wuForecastUpdatedAtUtc: null, tafForecastHighC: null, tafForecastHighAtUtc: null, tafForecastIssueTimeUtc: null, tafForecastValidToUtc: null, updatedAt: null }),
          loading: true,
        },
      }))

      try {
        const next = await loadCityState(city, dateSlug)
        setCityStates((current) => {
          const previous = current[city.id]
          return {
            ...current,
            [city.id]: {
              ...next,
              amscRunwayRows: previous?.amscRunwayRows ?? next.amscRunwayRows,
              amscRunwaySeries: previous?.amscRunwaySeries ?? next.amscRunwaySeries,
              amscRunwayPositionSeries: previous?.amscRunwayPositionSeries ?? next.amscRunwayPositionSeries,
              amscRunwaySummaries: previous?.amscRunwaySummaries ?? next.amscRunwaySummaries,
              amscSnapshot: previous?.amscSnapshot ?? next.amscSnapshot,
            },
          }
        })
      } catch (error) {
        setCityStates((current) => ({
          ...current,
          [city.id]: {
          ...(current[city.id] ?? { city, dailyRemark: null, metarRows: [], amscRunwayRows: [], amscRunwaySeries: [], amscRunwayPositionSeries: [], amscRunwaySummaries: [], amscSnapshot: null, marketCard: null, wuForecastHighF: null, wuForecastTargetLocalDate: null, wuForecastUpdatedAtUtc: null, tafForecastHighC: null, tafForecastHighAtUtc: null, tafForecastIssueTimeUtc: null, tafForecastValidToUtc: null, updatedAt: null }),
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
            ...(current[city.id] ?? { city, error: null, dailyRemark: null, metarRows: [], amscRunwayRows: [], amscRunwaySeries: [], amscRunwayPositionSeries: [], amscRunwaySummaries: [], amscSnapshot: null, marketCard: null, wuForecastHighF: null, wuForecastTargetLocalDate: null, wuForecastUpdatedAtUtc: null, tafForecastHighC: null, tafForecastHighAtUtc: null, tafForecastIssueTimeUtc: null, tafForecastValidToUtc: null, updatedAt: null }),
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
            dailyRemark: null,
            metarRows: [],
            amscRunwayRows: [],
            amscRunwaySeries: [],
            amscRunwayPositionSeries: [],
            amscRunwaySummaries: [],
            amscSnapshot: null,
            marketCard: null,
            wuForecastHighF: null,
            wuForecastTargetLocalDate: null,
            wuForecastUpdatedAtUtc: null,
            tafForecastHighC: null,
            tafForecastHighAtUtc: null,
            tafForecastIssueTimeUtc: null,
            tafForecastValidToUtc: null,
            updatedAt: new Date().toISOString(),
          } satisfies FocusCityState
        }
      }),
    )

    setCityStates((current) =>
      Object.fromEntries(
        results.map((state) => {
          const previous = current[state.city.id]
          return [
            state.city.id,
            {
              ...state,
              amscRunwayRows: previous?.amscRunwayRows ?? state.amscRunwayRows,
              amscRunwaySeries: previous?.amscRunwaySeries ?? state.amscRunwaySeries,
              amscRunwayPositionSeries: previous?.amscRunwayPositionSeries ?? state.amscRunwayPositionSeries,
              amscRunwaySummaries: previous?.amscRunwaySummaries ?? state.amscRunwaySummaries,
              amscSnapshot: previous?.amscSnapshot ?? state.amscSnapshot,
            },
          ]
        }),
      ),
    )
    setLoadingAll(false)
  }, [])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  const refreshTafForecasts = useCallback(async () => {
    if (tafRefreshInFlightRef.current) return
    tafRefreshInFlightRef.current = true
    try {
      const cityIds = focusCities.map((city) => city.id).join(',')
      const response = await fetch(
        `/api/focus-weather/taf-forecast?${new URLSearchParams({ cityIds, _: String(Date.now()) }).toString()}`,
        { cache: 'no-store' },
      )
      const payload = (await response.json()) as TafForecastBatchResponse
      if (!response.ok || !payload.success) throw new Error(payload.error || 'TAF 自动刷新失败')
      const forecasts = payload.forecasts ?? {}
      setCityStates((current) => {
        let changed = false
        const next = { ...current }
        for (const city of focusCities) {
          const key = String(city.id)
          if (!Object.prototype.hasOwnProperty.call(forecasts, key) || !current[city.id]) continue
          const forecast = forecasts[key] ?? null
          const state = current[city.id]
          if (
            state.tafForecastIssueTimeUtc === (forecast?.issueTimeUtc ?? null)
            && state.tafForecastHighC === (forecast?.highC ?? null)
            && state.tafForecastValidToUtc === (forecast?.validToUtc ?? null)
          ) continue
          next[city.id] = {
            ...state,
            tafForecastHighC: forecast?.highC ?? null,
            tafForecastHighAtUtc: forecast?.highAtUtc ?? null,
            tafForecastIssueTimeUtc: forecast?.issueTimeUtc ?? null,
            tafForecastValidFromUtc: forecast?.validFromUtc ?? null,
            tafForecastValidToUtc: forecast?.validToUtc ?? null,
          }
          changed = true
        }
        return changed ? next : current
      })
    } catch (error) {
      console.warn('[focus-weather] TAF auto refresh failed', error)
    } finally {
      tafRefreshInFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshTafForecasts()
    }
    const timer = window.setInterval(refreshWhenVisible, 60_000)
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [refreshTafForecasts])

  const refreshModelForecasts = useCallback(async () => {
    if (modelRefreshInFlightRef.current) return
    modelRefreshInFlightRef.current = true
    try {
      const cityIds = focusCities.filter((city) => hasTrainedWeatherModel(city.airportCode)).map((city) => city.id).join(',')
      const response = await fetch(
        `/api/weather-analysis/model-inferences?${new URLSearchParams({ cityIds, _: String(Date.now()) }).toString()}`,
        { cache: 'no-store' },
      )
      const payload = (await response.json()) as WeatherModelLatestBatchResponse
      if (!response.ok || !payload.success) throw new Error('模型结果自动刷新失败')
      const latestByCityId = payload.latestByCityId ?? {}
      setCityStates((current) => {
        let changed = false
        const next = { ...current }
        for (const [cityIdText, latest] of Object.entries(latestByCityId)) {
          const cityId = Number(cityIdText)
          const state = current[cityId]
          if (!state || !latest) continue
          if (
            state.modelForecastTriggeredAtUtc === latest.triggerAtUtc
            && state.modelForecastRoute === latest.predictionRoute
            && state.modelFusionTmaxC === latest.fusionPredictionC
            && state.modelMetarTmaxC === latest.metarPredictionC
          ) continue
          next[cityId] = {
            ...state,
            modelForecastTmaxC: latest.predictedTmaxC,
            modelFusionTmaxC: latest.fusionPredictionC,
            modelMetarTmaxC: latest.metarPredictionC,
            modelForecastTriggeredAtUtc: latest.triggerAtUtc,
            modelForecastRoute: latest.predictionRoute,
          }
          changed = true
        }
        return changed ? next : current
      })
    } catch (error) {
      console.warn('[focus-weather] model inference auto refresh failed', error)
    } finally {
      modelRefreshInFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshModelForecasts()
    }
    const timer = window.setInterval(refreshWhenVisible, 30_000)
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [refreshModelForecasts])

  const refreshAmscRunwaySnapshots = useCallback(async () => {
    if (amscRunwayRefreshInFlightRef.current) return
    const amscCities = focusCities.filter((city) => city.country === '中国' && city.airportCode)
    if (!amscCities.length) return
    amscRunwayRefreshInFlightRef.current = true
    try {
      const localDate = getLocalDateForCity(amscCities[0])
      const cityKeys = amscCities.map((city) => city.airportCode!).join(',')
      const response = await fetch(
        `/api/weather/amsc-runway/temperature?${new URLSearchParams({ date: localDate, cityKeys, mode: 'snapshot', _: String(Date.now()) }).toString()}`,
        { cache: 'no-store' },
      )
      const payload = (await response.json()) as AmscRunwaySnapshotAllResponse
      if (!response.ok || !payload.success) {
        throw new Error(payload.detail || payload.error || 'AMSC 跑道快照加载失败')
      }
      const items = payload.items ?? {}

      setCityStates((current) => {
        let changed = false
        const next = { ...current }
        for (const state of Object.values(current)) {
          const cityKey = state.city.airportCode?.toUpperCase()
          if (!cityKey || !items[cityKey]) continue
          next[state.city.id] = patchAmscStateWithSnapshot(state, items[cityKey])
          changed = true
        }
        return changed ? next : current
      })

      setAmscRunwayCity((current) => {
        const cityKey = current?.city.airportCode?.toUpperCase()
        if (!current || !cityKey || !items[cityKey]) return current
        return patchAmscStateWithSnapshot(current, items[cityKey])
      })
    } finally {
      amscRunwayRefreshInFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    void refreshAmscRunwaySnapshots().catch((error) => {
      console.error('[focus-weather] AMSC runway snapshots refresh failed', error)
    })
  }, [refreshAmscRunwaySnapshots])

  async function loadGNowState(cityKey: string, localDate: string) {
    const params = new URLSearchParams({
      cityKey,
      date: localDate,
    })
    const response = await fetch(`/api/weather/geovis-task?${params.toString()}`, { cache: 'no-store' })
    const result = await response.json()
    if (!response.ok || !result.success) {
      throw new Error(result.detail || result.error || '获取 G-NOW 状态失败')
    }
    setGNowTask({ enabled: Boolean(result.enabled), task: result.task ?? null })
    setGNowRows((result.rows ?? []) as GeovisObservation[])
  }

  async function toggleGNowTask() {
    if (!geovisCity?.airportCode || !geovisDate) return
    setGNowLoading(true)
    try {
      const response = await fetch('/api/weather/geovis-task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityKey: geovisCity.airportCode,
          enabled: !gNowTask.enabled,
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.detail || result.error || '更新 G-NOW 开关失败')
      }
      await loadGNowState(geovisCity.airportCode, geovisDate)
    } catch (error) {
      setGeovisError(error instanceof Error ? error.message : '更新 G-NOW 开关失败')
    } finally {
      setGNowLoading(false)
    }
  }

  function togglePin(cityId: number) {
    setPinnedCityIds((current) => {
      if (current.includes(cityId)) return current.filter((id) => id !== cityId)
      return [cityId, ...current]
    })
  }

  function hideCity(cityId: number) {
    setHiddenCityIds((current) => (current.includes(cityId) ? current : [...current, cityId]))
  }

  async function openAmscRunway(state: FocusCityState) {
    setAmscRunwayError(null)
    setAmscRunwayCity(state)
    const cityKey = state.city.airportCode?.trim().toUpperCase()
    if (!cityKey) return
    setAmscRunwayLoading(true)
    try {
      const localDate = getLocalDateForCity(state.city)
      const params = new URLSearchParams({
        date: localDate,
        cityKeys: cityKey,
        mode: 'chart',
        limit: '4000',
        _: String(Date.now()),
      })
      const response = await fetch(`/api/weather/amsc-runway/temperature?${params.toString()}`, { cache: 'no-store' })
      const payload = (await response.json()) as AmscRunwaySnapshotAllResponse
      if (!response.ok || !payload.success) {
        throw new Error(payload.detail || payload.error || 'AMSC 跑道详情加载失败')
      }
      const item = payload.items?.[cityKey]
      if (!item) return
      setCityStates((current) => {
        const currentState = current[state.city.id] ?? state
        return {
          ...current,
          [state.city.id]: patchAmscStateWithSnapshot(currentState, item),
        }
      })
      setAmscRunwayCity((current) => patchAmscStateWithSnapshot(current ?? state, item))
    } catch (error) {
      setAmscRunwayError(error instanceof Error ? error.message : 'AMSC 跑道详情加载失败')
    } finally {
      setAmscRunwayLoading(false)
    }
  }

  async function saveDailyRemark(city: City, remark: string) {
    const localDate = getLocalDateForCity(city)
    const cityKey = city.airportCode?.trim().toUpperCase()
    if (!cityKey) throw new Error('缺少机场四字码，无法保存 Remark')

    const response = await fetch('/api/weather-cities/daily-remark', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ cityKey, date: localDate, remark }),
    })
    const payload = (await response.json()) as DailyRemarkResponse
    if (!response.ok || !payload.success) {
      throw new Error(payload.detail || payload.error || 'Remark 保存失败')
    }
    setCityStates((current) => {
      const state = current[city.id]
      if (!state) return current
      return {
        ...current,
        [city.id]: {
          ...state,
          dailyRemark: payload.dailyRemark ?? null,
        },
      }
    })
  }

  async function openGeovis(city: City) {
    if (!city.airportCode) return
    const localDate = getLocalDateForCity(city)
    setGeovisCity(city)
    setGeovisRows([])
    setGNowRows([])
    setGNowTask({ enabled: false, task: null })
    setGNowRawOpen(false)
    setGeovisMetarRows(cityStates[city.id]?.metarRows ?? [])
    setGeovisHourlyBatches([])
    setSeniverseHourlyBatches([])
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
      })
      const hourlyParams = new URLSearchParams({
        cityKey: city.airportCode,
        date: localDate,
      })
      const gNowParams = new URLSearchParams({
        cityKey: city.airportCode,
        date: localDate,
      })
      const hourlyPromise = fetch(`/api/weather/hourly-forecasts?${hourlyParams.toString()}`, { cache: 'no-store' })
      const gNowPromise = fetch(`/api/weather/geovis-task?${gNowParams.toString()}`, { cache: 'no-store' })
      const response = await fetch(`/api/weather/observations?${params.toString()}`, { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result.detail || result.error || '获取和风观测失败')
      }
      setGeovisRows(result.data as GeovisObservation[])
      setGeovisLoading(false)

      const [hourlySettled, gNowSettled] = await Promise.allSettled([hourlyPromise, gNowPromise])
      try {
        if (hourlySettled.status === 'fulfilled') {
          const hourlyResponse = hourlySettled.value
          const hourlyResult = await hourlyResponse.json()
          if (hourlyResponse.ok && hourlyResult.success) {
            setGeovisHourlyBatches((hourlyResult.batches ?? []) as QWeatherHourlyForecastBatch[])
            setSeniverseHourlyBatches((hourlyResult.seniverseBatches ?? []) as QWeatherHourlyForecastBatch[])
          } else {
            console.warn('[focus-weather] hourly forecasts load failed', hourlyResult.detail || hourlyResult.error)
          }
        } else {
          console.warn('[focus-weather] hourly forecasts request failed', hourlySettled.reason)
        }
      } catch (secondaryError) {
        console.warn('[focus-weather] hourly forecasts parse failed', secondaryError)
      }
      try {
        if (gNowSettled.status === 'fulfilled') {
          const gNowResponse = gNowSettled.value
          const gNowResult = await gNowResponse.json()
          if (gNowResponse.ok && gNowResult.success) {
            setGNowTask({ enabled: Boolean(gNowResult.enabled), task: gNowResult.task ?? null })
            setGNowRows((gNowResult.rows ?? []) as GeovisObservation[])
          } else {
            console.warn('[focus-weather] G-NOW state load failed', gNowResult.detail || gNowResult.error)
          }
        } else {
          console.warn('[focus-weather] G-NOW state request failed', gNowSettled.reason)
        }
      } catch (secondaryError) {
        console.warn('[focus-weather] G-NOW state parse failed', secondaryError)
      }
    } catch (error) {
      setGeovisError(error instanceof Error ? error.message : '获取和风观测失败')
      setGeovisLoading(false)
    }
  }

  const orderedStates = useMemo(() => {
    const pinRank = new Map(pinnedCityIds.map((cityId, index) => [cityId, index]))
    return focusCities
      .map((city) => cityStates[city.id])
      .filter((state): state is FocusCityState => Boolean(state))
      .filter((state) => !hiddenCityIds.includes(state.city.id))
      .filter((state) => !hiddenRegionKeys.includes(getFocusRegion(state.city)))
      .filter((state) => !modelCitiesOnly || hasTrainedWeatherModel(state.city.airportCode))
      .sort((left, right) => {
        const leftPinned = pinRank.has(left.city.id)
        const rightPinned = pinRank.has(right.city.id)
        if (leftPinned && rightPinned) return (pinRank.get(left.city.id) ?? 0) - (pinRank.get(right.city.id) ?? 0)
        if (leftPinned) return -1
        if (rightPinned) return 1
        return (FOCUS_CITY_ORDER.get(left.city.id) ?? 0) - (FOCUS_CITY_ORDER.get(right.city.id) ?? 0)
      })
  }, [cityStates, hiddenCityIds, hiddenRegionKeys, modelCitiesOnly, pinnedCityIds])

  const evidenceMarketLines = useMemo<WeatherMarketLine[]>(() => {
    if (!evidenceCity) return []
    const marketData = cityStates[evidenceCity.id]?.marketCard?.data
    return (marketData?.allMarkets ?? marketData?.topMarkets ?? []).map((market) => ({
      marketId: market.id,
      eventTitle: marketData?.eventTitle ?? null,
      label: compactMarketLabel(market.label),
      question: market.question,
      yesAssetId: market.yesAssetId,
      noAssetId: market.noAssetId,
      yesPrice: market.yesPrice,
      noPrice: market.noPrice,
      lastTradePrice: market.lastTradePrice,
      yesBestAsk: market.bestAsk,
      volume: market.volume,
      liquidity: market.liquidity,
      acceptingOrders: market.acceptingOrders,
      updatedAt: market.updatedAt,
    }))
  }, [cityStates, evidenceCity])

  const regionCounts = useMemo(() => {
    const counts: Record<FocusRegionKey, number> = { asia: 0, europe: 0, america: 0 }
    for (const city of focusCities) counts[getFocusRegion(city)] += 1
    return counts
  }, [])

  const modelCityCount = useMemo(
    () => focusCities.filter((city) => hasTrainedWeatherModel(city.airportCode)).length,
    [],
  )

  function toggleRegion(regionKey: FocusRegionKey) {
    setHiddenRegionKeys((current) => (
      current.includes(regionKey)
        ? current.filter((key) => key !== regionKey)
        : [...current, regionKey]
    ))
  }

  const geovisTimeZone = geovisCity?.timezone ?? 'Asia/Shanghai'
  const visibleGeovisRows = useMemo(
    () => filterGeovisRowsByDateWindow(geovisRows, geovisDate, geovisTimeZone),
    [geovisDate, geovisRows, geovisTimeZone],
  )
  const visibleGNowRows = useMemo(
    () => filterGeovisRowsByDateWindow(gNowRows, geovisDate, geovisTimeZone),
    [gNowRows, geovisDate, geovisTimeZone],
  )
  const visibleGeovisMetarRows = useMemo(() => filterMetarRowsByDateWindow(geovisMetarRows, geovisDate), [geovisDate, geovisMetarRows])
  const geovisForecastOverlays = useMemo(
    () => [
      ...buildReferenceForecastOverlays(geovisHourlyBatches, geovisDate),
      ...buildSeniverseForecastOverlays(seniverseHourlyBatches, geovisDate),
    ],
    [geovisDate, geovisHourlyBatches, seniverseHourlyBatches],
  )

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
              <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1 shadow-sm">
                {FOCUS_REGION_OPTIONS.map((region) => {
                  const hidden = hiddenRegionKeys.includes(region.key)
                  return (
                    <button
                      key={region.key}
                      type="button"
                      onClick={() => toggleRegion(region.key)}
                      className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-bold transition ${
                        hidden
                          ? 'bg-slate-100 text-slate-400 line-through hover:text-slate-600'
                          : 'bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-950'
                      }`}
                      title={hidden ? `显示${region.label}洲/区域城市` : `隐藏${region.label}洲/区域城市`}
                    >
                      <span>{region.label}</span>
                      <span className="font-mono text-[11px] text-slate-400">{regionCounts[region.key]}</span>
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                onClick={() => setModelCitiesOnly((current) => !current)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium shadow-sm transition ${
                  modelCitiesOnly
                    ? 'border-violet-300 bg-violet-50 text-violet-700 hover:bg-violet-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
                title={modelCitiesOnly ? '恢复展示全部城市' : '仅展示已配置训练模型的城市'}
                aria-pressed={modelCitiesOnly}
              >
                <Brain size={16} />
                模型城市
                <span className={modelCitiesOnly ? 'font-mono text-xs text-violet-500' : 'font-mono text-xs text-slate-400'}>{modelCityCount}</span>
              </button>
              {hiddenCityIds.length || hiddenRegionKeys.length || modelCitiesOnly ? (
                <button
                  type="button"
                  onClick={() => {
                    setHiddenCityIds([])
                    setHiddenRegionKeys([])
                    setModelCitiesOnly(false)
                  }}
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
                onOpenMetarReports={() => setMetarReports({ city: state.city, rows: state.metarRows })}
                onOpenWuHistory={() => setWuHistory({ city: state.city, targetLocalDate: state.wuForecastTargetLocalDate })}
                onOpenGeovis={() => void openGeovis(state.city)}
                onOpenAmscRunway={() => void openAmscRunway(state)}
                onRefresh={() => void refreshCity(state.city)}
                onSaveDailyRemark={(remark) => saveDailyRemark(state.city, remark)}
                showAmscRunway={showAmscRunway}
                onToggleAmscRunway={() => setShowAmscRunway((current) => !current)}
              />
            ))}
          </div>
        </div>
      </div>

      <WeatherEvidenceDialog city={evidenceCity} marketLines={evidenceMarketLines} onClose={() => setEvidenceCity(null)} />
      <MetarReportsDialog
        city={metarReports?.city ?? null}
        rows={metarReports?.rows ?? []}
        onClose={() => setMetarReports(null)}
      />
      <WuForecastHistoryDialog
        key={wuHistory ? `${wuHistory.city.id}:${wuHistory.targetLocalDate ?? 'latest'}` : 'closed'}
        city={wuHistory?.city ?? null}
        targetLocalDate={wuHistory?.targetLocalDate ?? null}
        onClose={() => setWuHistory(null)}
      />
      <AmscRunwayDialog
        state={amscRunwayCity}
        loading={amscRunwayLoading}
        error={amscRunwayError}
        onClose={() => {
          setAmscRunwayCity(null)
          setAmscRunwayError(null)
        }}
      />
      {geovisCity ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/40 px-4 py-6 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-6xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-semibold text-slate-500">
                <Brain size={15} className="shrink-0 text-slate-900" />
                <span className="text-base font-bold text-slate-950">气象研判面板</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5 font-mono">{geovisCity.nameCn} · {geovisCity.airportCode || '--'} · {geovisDate || '-'}</span>
                <span className="text-slate-300">|</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5 font-mono">07:00-19:00</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5">和风 {visibleGeovisRows.length}/{geovisRows.length}</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5">G-NOW {visibleGNowRows.length}/{gNowRows.length}</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5">METAR {visibleGeovisMetarRows.length}</span>
                <span className="rounded bg-slate-50 px-1.5 py-0.5">24h版本 {geovisForecastOverlays.length}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void toggleGNowTask()}
                  disabled={gNowLoading}
                  className={`inline-flex h-8 items-center gap-1.5 rounded border px-2.5 text-xs font-semibold ${
                    gNowTask.enabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  } disabled:cursor-not-allowed disabled:opacity-60`}
                  title={gNowTask.enabled ? '关闭 G-NOW 手动采集' : '开启 G-NOW 手动采集'}
                >
                  <Power size={14} className={gNowLoading ? 'animate-pulse' : ''} />
                  {gNowTask.enabled ? 'G-NOW 开' : 'G-NOW 关'}
                </button>
                <button
                  type="button"
                  onClick={() => setGNowRawOpen(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  title="查看 G-NOW 原报文"
                >
                  <FileText size={14} />
                  原报文
                </button>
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
              ) : visibleGeovisRows.length || visibleGNowRows.length || visibleGeovisMetarRows.length || geovisForecastOverlays.length ? (
                <>
                  <GeovisObservationChart
                    rows={visibleGeovisRows}
                    gNowRows={visibleGNowRows}
                    forecastOverlays={geovisForecastOverlays}
                    metarRows={visibleGeovisMetarRows}
                    range={geovisRange}
                    localDate={geovisDate}
                    timeZone={geovisTimeZone}
                  />
                </>
              ) : (
                <div className="py-12 text-center text-sm text-slate-500">当前范围暂无气象研判数据</div>
              )}
            </div>
            {gNowRawOpen ? (
              <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/30 px-4 py-6">
                <div className="max-h-[86vh] w-full max-w-5xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
                  <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-950">
                        <FileText size={16} />
                        G-NOW 原报文
                      </div>
                      <div className="mt-1 text-xs font-mono text-slate-500">
                        {geovisCity.nameCn} · {geovisCity.airportCode || '--'} · {geovisDate || '-'} · {visibleGNowRows.length} 条
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setGNowRawOpen(false)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                      title="关闭"
                    >
                      <X size={17} />
                    </button>
                  </div>
                  <div className="max-h-[calc(86vh-65px)] overflow-auto p-3">
                    {visibleGNowRows.length ? (
                      <div className="overflow-hidden rounded-lg border border-slate-200">
                        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                          <thead className="bg-slate-50 text-slate-500">
                            <tr>
                              <th className="px-3 py-2 font-semibold">时间</th>
                              <th className="px-3 py-2 font-semibold">温度</th>
                              <th className="px-3 py-2 font-semibold">湿度</th>
                              <th className="px-3 py-2 font-semibold">气压</th>
                              <th className="px-3 py-2 font-semibold">天气</th>
                              <th className="px-3 py-2 font-semibold">风</th>
                              <th className="px-3 py-2 text-right font-semibold">原文</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white">
                            {visibleGNowRows.map((row) => (
                              <Fragment key={row.id}>
                                <tr className="align-top hover:bg-slate-50">
                                  <td className="whitespace-nowrap px-3 py-2 font-mono font-semibold text-slate-950">{formatTime(row.observedAtLocal)}</td>
                                  <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-900">{formatTemp(row.tempC)}</td>
                                  <td className="whitespace-nowrap px-3 py-2 text-slate-700">{formatOptionalNumber(row.rhPct, '%')}</td>
                                  <td className="whitespace-nowrap px-3 py-2 text-slate-700">{formatOptionalNumber(row.pressureHpa, 'hPa')}</td>
                                  <td className="px-3 py-2 text-slate-700">
                                    {[row.weatherText, row.weatherCode ? `code ${row.weatherCode}` : null].filter(Boolean).join(' ') || '-'}
                                  </td>
                                  <td className="px-3 py-2 text-slate-700">
                                    {[row.windDesc, row.windSpeedDesc].filter(Boolean).join(' ') || '-'}
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    <a href={`#gnow-raw-${row.id}`} className="font-semibold text-slate-500 hover:text-slate-900">
                                      查看
                                    </a>
                                  </td>
                                </tr>
                                <tr id={`gnow-raw-${row.id}`} className="bg-slate-50/70">
                                  <td colSpan={7} className="px-3 py-2">
                                    <details>
                                      <summary className="cursor-pointer select-none text-xs font-semibold text-slate-500 hover:text-slate-800">
                                        {formatTime(row.observedAtLocal)} 原始 JSON
                                      </summary>
                                      <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded border border-slate-200 bg-white p-2 text-[11px] leading-relaxed text-slate-700">
                                        {formatPayloadJson(row.payloadJson)}
                                      </pre>
                                    </details>
                                  </td>
                                </tr>
                              </Fragment>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
                        当前日期暂无 G-NOW 原报文。
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </PCLayout>
  )
}
